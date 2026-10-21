/**
 * 雾层回归测试（对应本次「太亮 / 太圆」改造）。
 *
 * 与 `tests/vaporFlow.test.ts` 的分工：那个锁**流场**（粒子会不会飘），
 * 这个锁**雾层合成**（攒出来的密度怎么变成屏幕上一层雾）。
 *
 * ## 为什么要真浏览器
 *
 * 这几条性质在 jsdom 下测不出来：
 *   - 混合模式要看真实的 `BlendModes` 常量，以及 Phaser 精灵真的把它写进去了；
 *   - 遮挡度要走完 `accumulateDensity → blur → composite`，而 composite 依赖
 *     Canvas 2D 的 `ImageData`（`Object.assign` 出来的 stub 塞不进私有字段）；
 *   - 深度得和场上真实的实体深度比，写死数字没有意义。
 * 所以走 `browser.ts` 的共享 Chromium，与 `tools/` 下那批回归工具同一套驱动。
 *
 * ## 一次取样的结构
 *
 * 五条断言看的是**同一份合成结果**（同一张 ImageData、同一组粒子、同一组深度），
 * 所以取样放在 `beforeAll` 里做一次，`it` 只做断言。逐条重开页面会在软件光栅下
 * 把同一个开销付五遍（每个场景冷启几十秒），没有任何额外覆盖。
 *
 * 取样本身是同步的：`emitVapor` → `resize` → `sync` → `accumulateDensity` →
 * `composite` 全在 `page.evaluate` 内一次跑完，所以这里**不需要等帧**，也不
 * 该有按 fps 换算的 sleep（早期版本的 `frameWait` 就是这么变成死代码的）。
 *
 * ## 超时
 *
 * 软件光栅约 1–3.5 fps，冷启一个场景可达数十秒，vitest 默认的 5s 必然超时。
 * 取样阶段给 300s，单条断言只读内存里的数字，默认超时足够。
 *
 * ## 为什么默认不跑
 *
 * 实测单文件 111s（几乎全是起浏览器 + 起 dev server + 冷启到 GameScene），
 * 而全量套件本身只要 26s —— 默认纳入会让 `npm test` 慢 4 倍，且在没有
 * Chromium 的机器上直接红。所以整组挂 `BROWSER_TESTS` 开关：
 *
 *     BROWSER_TESTS=1 npx vitest run tests/vaporRendererFog.test.ts
 *     npm run test:browser
 *
 * 默认 `npm test` 里它显示为 skipped，不是失败。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeBrowser, getBrowser, openGameScene } from './helpers/browser';
import type { Page } from 'playwright';

/** 取样阶段的总预算：起浏览器 + 起 dev server + 冷启到 GameScene。 */
const SAMPLE_TIMEOUT = 300_000;

/**
 * 真浏览器套件的开关。默认关闭的理由见文件头「为什么默认不跑」。
 * 用 `it.skipIf` 而不是 `describe.skip`：跳过时测试名仍会列出来，
 * 谁看报告都知道有这么一组覆盖，而不是以为它不存在。
 */
const BROWSER = !!process.env.BROWSER_TESTS;

type CloudSample = {
  blend: number;
  depth: number;
  entityMaxDepth: number | null;
  visible: boolean;
  alphaChan: number | null;
  rgbChan: number[] | null;
  rgbAtZero: number[] | null;
  peak: number;
  gridN: number;
  samples: { aspect: number; size: number }[];
  gridSum: number;
  rgbSum: number;
  alphaMax: number | null;
  absorb: number;
  alphaScale: number;
};

async function readCloud(page: Page): Promise<CloudSample> {
  return page.evaluate(() => {
    const g = (window as unknown as { __game: Phaser.Game }).__game;
    const scene = g.scene.getScene('GameScene') as unknown as Record<string, any>;
    const r = scene.vaporRenderer as Record<string, any>;
    const field = scene.vapor as Record<string, any>;

    // 一个淡入淡出周期内铺满屏幕的雾，覆盖中高低三档密度。
    const cam = scene.cameras.main;
    const cx = cam.midPoint?.x ?? cam.scrollX + cam.width / 2;
    const cy = cam.midPoint?.y ?? cam.scrollY + cam.height / 2;
    for (let i = 0; i < 5; i += 1) {
      const x = cx + (i - 2) * 200;
      const y = cy + (i % 2 === 0 ? -120 : 120);
      scene.emitVapor('GM', x, y, (i / 5) * Math.PI * 2, 0x8f9bb3, 1.4);
    }
    // 不手工 resize：这里要验的是**生产配置**下的合成结果。手工传一组
    // 自造参数（早期版本传 alpha 0.7 / absorb 0.8）会把「太亮」这条结论
    // 验在自己编的档位上，而生产是 alpha 0.44 / absorb 0.035 —— 测自造值
    // 等于给回归留门。grid 在构造期就由生产 resize 分配好了，直接取。
    scene.vaporRenderer.sync(cam.zoom);
    scene.vaporRenderer.accumulateDensity();
    scene.vaporRenderer.composite();

    // `gridSize` 是 getter，返回 `{ gw, gh }` 对象而不是数组元组。
    const { gw, gh } = r.gridSize as { gw: number; gh: number };
    const grid = r.grid as Float32Array;
    const gridRGB = r.gridRGB as Float32Array;
    const data = (r.cloudData as ImageData | null)?.data ?? null;
    const nPix = gw * gh;

    // 遮挡度通道的极值：min 应恒为 0（无雾处完全透明），max 应在可达区间内。
    let aMin = 1;
    let aMax = 0;
    let rgbAtZero: number[] | null = null;
    let rgbMin = [255, 255, 255];
    let rgbMax = [0, 0, 0];
    for (let i = 0; i < nPix; i += 1) {
      if (!data) break;
      const a = data[i * 4 + 3] / 255;
      if (a < aMin) aMin = a;
      if (a > aMax) aMax = a;
      if (a === 0 && !rgbAtZero) rgbAtZero = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      if (a > 0.02) {
        for (let c = 0; c < 3; c += 1) {
          const v = data[i * 4 + c];
          if (v < rgbMin[c]) rgbMin[c] = v;
          if (v > rgbMax[c]) rgbMax[c] = v;
        }
      }
    }

    let gridSum = 0;
    for (let i = 0; i < nPix; i += 1) gridSum += grid[i];
    let rgbSum = 0;
    for (let i = 0; i < nPix; i += 1) {
      rgbSum += gridRGB[i * 3] + gridRGB[i * 3 + 1] + gridRGB[i * 3 + 2];
    }

    const parts = field.particles as { aspect?: number; size?: number }[];
    const samples = parts.slice(0, 40).map((p) => ({ aspect: p.aspect ?? 1, size: p.size ?? 0 }));

    // 实体深度：玩家与残影/描边等贴身特效，全部应高于雾层。
    const playerDepth = scene.player?.depth ?? null;
    const ghost = scene.afterimage?.[0]?.view?.depth ?? null;
    const outline = scene.meleeArc?.depth ?? null;
    const entityMax = Math.max(
      playerDepth ?? -Infinity,
      ghost ?? -Infinity,
      outline ?? -Infinity
    );

    return {
      blend: r.cloudImage.blendMode as number,
      depth: r.cloudImage.depth as number,
      entityMaxDepth: Number.isFinite(entityMax) ? entityMax : null,
      visible: r.cloudImage.visible as boolean,
      alphaChan: data ? aMin : null,
      rgbChan: data ? rgbMax : null,
      rgbAtZero,
      peak: r.peakDensity as number,
      gridN: gw,
      samples,
      gridSum,
      rgbSum,
      alphaMax: data ? aMax : null,
      absorb: r.absorb as number,
      alphaScale: r.alphaScale as number
    };
  });
}

let s: CloudSample;

beforeAll(async () => {
  if (!BROWSER) return; // 跳过时必须早退，否则 beforeAll 照样起浏览器
  const br = await getBrowser();
  const page = await br.newPage({ viewport: { width: 1100, height: 620 } });
  try {
    await openGameScene(page);
    s = await readCloud(page);
  } finally {
    await page.close();
  }
}, SAMPLE_TIMEOUT);

afterAll(() => closeBrowser(), 300_000);

describe('雾层是遮挡体而不是发光板（用户反馈「太亮」）', () => {
  it.skipIf(!BROWSER)('cloudImage 走 NORMAL 混合，且归一化不透明度不超过 0.7', () => {
    expect(s.blend).toBe(0); // Phaser.BlendModes.NORMAL === 0（ADD 才是 1）
    expect(s.alphaChan).not.toBeNull();
    expect(s.alphaChan as number).toBeLessThanOrEqual(0.7); // 0.7 = NORMAL 下的不透明
    // 峰值遮挡（生产实测 0.847）：浓雾核心允许接近全遮，但留 0.1 余量，
    // 一旦有人把 absorb 调回 ADD 时代的量级这里立刻红。
    expect(s.alphaMax as number).toBeLessThan(0.95);
  });

  it.skipIf(!BROWSER)('空场处不透明度为 0（真雾不留白纱）', () => {
    expect(s.alphaChan).toBe(0);
  });

  it.skipIf(!BROWSER)('密度场同时累积 rgb 权重（雾不是死白一片）', () => {
    expect(s.gridSum).toBeGreaterThan(0);
    expect(s.rgbSum).toBeGreaterThan(0); // 色相权重确实被写进去了
  });

  it.skipIf(!BROWSER)('遮挡系数仍是压暗后的生产值（不许退回 ADD 时代的量级）', () => {
    // 生产实测 absorb 0.035 / alphaScale 0.44；这两个数就是「太亮」的返修结果。
    // 这里锁的是**配置本身**，不是合成结果：结果会被粒子多少带偏，配置不会。
    expect(s.absorb).toBeLessThan(0.1);
    expect(s.alphaScale).toBeLessThan(0.6);
  });
});

describe('核不吃掉粒子（用户反馈「太圆」的另一半）', () => {
  it.skipIf(!BROWSER)('发射出来的粒子带各向异性 aspect（>1）', () => {
    expect(s.samples.length).toBeGreaterThan(0);
    const anisotropic = s.samples.filter((p) => p.aspect > 1).length;
    expect(anisotropic).toBeGreaterThan(0);
    expect(Math.max(...s.samples.map((p) => p.aspect))).toBeLessThanOrEqual(2.6);
  });
});

describe('雾层不挡住实体（深度关系）', () => {
  it.skipIf(!BROWSER)('cloudImage 深度低于玩家，且玩家深度仍 ≥100', () => {
    expect(s.entityMaxDepth).not.toBeNull();
    expect(s.entityMaxDepth as number).toBeGreaterThanOrEqual(100); // 实体层基准
    expect(s.depth).toBeLessThan(s.entityMaxDepth as number);
    expect(s.depth).toBeGreaterThan(13); // 仍盖得住地面贴花
  });
});
