/**
 * 雾色亮度回归测试：雾层合成纹理必须是**亮色**，且亮度与来源色无关。
 *
 * ## 不变量（m03170 之后）
 *
 * 用户 m03170 要求「体积雾/体积光改成亮色」并且「只做预烘焙」——
 * 运行时的全屏 Bloom 链（threshold → 多次模糊 → 加色）整条移除，
 * 所以旧的「luma 必须低于 bloom 阈值 0.4」这条上界**已经作废**。
 * 现在锁的是三件事：
 *
 *   1. **够亮**：雾格 luma ≥ 0.80。低于它就是暗雾，用户明确不要；
 *   2. **亮度恒定**：`mixFogTint` 只借色相不借亮度，因此主角青、Boss 橙、
 *      纯白三种来源色产出的雾格 luma 必须相同（±0.005 的 8bit 抖动）。
 *      这条是「毒雾等特效改成雾气粒子」的正确性基础：绿染的雾是**亮绿**，
 *      不是一块绿光，也不该比青色雾更亮或更暗；
 *   3. **色相仍可辨**：不同来源色要产出不同的 rgb，不是一片死灰。
 *
 * ## 为什么这条测试必须真的跑 composite()
 *
 * `tests/vaporKernel.test.ts` 的「纹路世界速度 = 雾体速度」是在测试里把公式
 * 重算一遍、从不读实现，源码改坏了它照样绿。这里反过来：构造真的
 * `VaporRenderer`，喂真的 `VaporField` 粒子，走完
 * `accumulateDensity() → composite()`，只对**产出的 ImageData** 做断言。
 *
 * ## 为什么不需要浏览器
 *
 * `composite()` 只用 Canvas2D 的 `createImageData / putImageData`，
 * `tests/setup/dom-stub.ts` 已给同形状桩；场景只用到
 * `add.layer / add.image / textures.createCanvas` 三个入口。纯 node、毫秒级。
 *
 * ## 历史
 *
 * 0x9d/0xa8/0xb4（luma 0.653）在 bloom threshold 0.2 + blendAmount 2 下被推成
 * 纯白砖墙；随后压到 0.174 躲阈值，代价是雾与网格对比度只剩 −0.004、肉眼
 * 看不见；再改到 0.30 找平衡。最终 bloom 整条被移除，雾色放开到
 * 0xc9/0xd8/0xe6（luma 0.8423）。
 */

import { describe, expect, it } from 'vitest';
import { VaporField, FlowField } from '../src/game/fx/VaporField';
import { VaporRenderer } from '../src/game/fx/VaporRenderer';

/** 网格背景有效 luma（三层叠加实测 0.183–0.186，取中值）。 */
const GRID_LUMA = 0.185;
/** 亮色光雾的 luma 下界：低于它就是暗雾，用户 m03170 明确不要。 */
const MIN_FOG_LUMA = 0.8;

/** 亮度归一允许的抖动：rgb 落盘是 8bit，单通道 ±1/255 带来约 0.001 的 luma 差。 */
const LUMA_TOLERANCE = 0.005;

/** 亮度权重（Rec.709，与评测脚本 / bloom 阈值同一套口径）。 */
const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

const luma255 = (r: number, g: number, b: number): number =>
  (LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255;

/**
 * 最小假场景：只实现 VaporRenderer 真正会调到的 Phaser 入口。
 *
 * 每个返回对象都带链式方法并回指自身 —— 生产代码用 `setDepth(...)` /
 * `.setVisible(true).setPosition(...)` 这类链式写法，返回 undefined 会当场抛。
 */
function makeFakeScene(): Phaser.Scene {
  const chainable = (props: Record<string, unknown> = {}): Record<string, any> => {
    const o: Record<string, any> = { ...props };
    for (const m of [
      'setDepth', 'setVisible', 'setPosition', 'setDisplaySize', 'setAlpha',
      'setOrigin', 'setBlendMode', 'add', 'destroy', 'setFilter', 'refresh'
    ]) {
      o[m] = () => o;
    }
    o.setDepth = (v: number) => { o.depth = v; return o; };
    o.setVisible = (v: boolean) => { o.visible = v; return o; };
    o.setAlpha = (v: number) => { o.alpha = v; return o; };
    o.setDisplaySize = (w: number, h: number) => { o.width = w; o.height = h; return o; };
    o.setBlendMode = (v: number) => { o.blendMode = v; return o; };
    return o;
  };

  const textures = {
    createCanvas: (key: string, w: number, h: number) => {
      // 与 dom-stub 的 Canvas2D 桩同形状：ImageData 用真的 Uint8ClampedArray，
      // 因此 Uint8 截断语义（composite 写浮点、浏览器按 8bit 存）与生产一致。
      const ctx = {
        createImageData: (iw: number, ih: number) => ({
          data: new Uint8ClampedArray(Math.max(4, iw * ih * 4)),
          width: iw,
          height: ih
        }),
        putImageData: () => undefined
      };
      return Object.assign(chainable({ key }), { getContext: () => ctx });
    }
  };

  const scene = {
    textures,
    add: {
      layer: () => chainable({ children: [] as unknown[] }),
      image: (_x: number, _y: number, key: string) => chainable({ key, blendMode: 0, depth: 0, visible: false })
    }
  };
  return scene as unknown as Phaser.Scene;
}

/**
 * 取样网格：**与生产解耦的固定窗口**，不是生产的拷贝。
 *
 * 生产配置在 `src/game/scenes/GameScene.ts:1088-1112`：`cellSize: 18`、
 * `span = max(worldView.w, worldView.h)/2*1.1`（1920×900 视口下 ≈1056）、
 * 中心跟随玩家（或 `diamondCx/Cy`）、`absorb: 0.035`、`coreScale: 3.4`。
 * 生产 `n = ceil(span*2/cellSize) ≈ 118`，且 `span` 随 zoom 连续变化
 * （punchZoom 会让 `n` 每变一次就重建纹理）。
 *
 * 测试不跟这个数走，是因为**本测试的结论与网格尺寸无关**，钉死一个小窗口
 * 反而让结果可复现（不受视口/zoom 影响）。这里的 `n = ceil(900*2/10) = 180`：
 * 窗口面积比生产小（900 vs 1056 半跨度），格数却略多（180² vs 118²）——
 * 代价是每次 composite 多几毫秒，换来的是**每个像素都覆盖到雾**，`s.n`
 * 的下界断言才有意义。
 *
 * ## 为什么 cellSize / span 不影响被断言的量
 *
 * 断言只看 `composite()` 产出 rgb 的 **luma 上界**，而 rgb 路径是：
 * 每格 `mixFogTint(Σk·tint / Σk)` —— 即该格**来源色的加权平均**，再过
 * `mixFogTint`。这条路径里**没有任何 grid 尺寸项**：
 *   - 分母用未模糊的 `grid[n]`（见 VaporRenderer.composite 的注释），
 *     blur 只影响 alpha，不改变 rgb；
 *   - `mixFogTint` 先把来源色缩放到 `FOG_LUMA` 再按固定比例混回雾色，
 *     输出 luma 恒等于 `FOG_LUMA`（0.299），与「一格平均了多少颗粒子」无关。
 * 所以无论一格覆盖 10 还是 18 世界单位、窗口半跨度是 900 还是 1056，
 * 每格 rgb 的 luma 都是同一个常数上界。cellSize/span 只改变**有多少格**，
 * 不改变**每格多亮** —— 结论对生产参数同样成立。
 */
const GRID = { cellSize: 10, span: 900, centerX: 0, centerY: 0 };

/**
 * 生产发射：GM 档预设 + 生产雾色族 tint（GameScene.ts:284 的 MIST_TINTS），
 * 铺满整个取样窗口，保证核区（有来源色）与溢出区（纯雾色）都被覆盖。
 */
function measure(tints: number[]): { max: number; min: number; n: number } {
  const field = new VaporField(new FlowField(), 0x5eed1e);
  const renderer = new VaporRenderer(makeFakeScene(), field, { ...GRID });
  for (let i = 0; i < 9; i += 1) {
    field.emit(
      {
        count: 30,
        x: (i % 3) * 220 - 220,
        y: Math.floor(i / 3) * 220 - 220,
        angle: (i / 9) * Math.PI * 2,
        spread: Math.PI * 2,
        speedMin: 3,
        speedMax: 18,
        lifeMin: 4.5,
        lifeMax: 7,
        sizeMin: 9,
        sizeMax: 26,
        tint: tints[i % tints.length],
        cosmetic: false,
        aspectMin: 1.5,
        aspectMax: 2.6
      },
      1
    );
  }
  renderer.accumulateDensity();
  renderer.composite();

  const data = (renderer as unknown as { cloudData: ImageData | null }).cloudData;
  expect(data).not.toBeNull();
  const px = (data as ImageData).data;
  const { gw, gh } = renderer.gridSize;

  let max = 0;
  let min = Infinity;
  let n = 0;
  for (let i = 0; i < gw * gh; i += 1) {
    if (px[i * 4 + 3] === 0) continue; // 无雾格不参与（alpha=0 不进画面）
    const l = luma255(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    if (l > max) max = l;
    if (l < min) min = l;
    n += 1;
  }
  return { max, min, n };
}

describe('雾层是亮色光雾，且亮度只由雾色决定', () => {

  it('composite() 产出的雾层是亮色，且明显高于网格背景', () => {
    const s = measure([0x8f9bb3, 0x9aa8b8, 0x7f8ea3, 0x8a97a6]);
    // eslint-disable-next-line no-console
    console.log('[fog-luma:mist]', JSON.stringify(s));
    expect(s.n).toBeGreaterThan(1000);
    expect(s.max).toBeGreaterThan(MIN_FOG_LUMA);
    // 网格 luma 0.185 —— 亮雾必须远高于它，否则读作「地砖换了色」而不是雾。
    expect(s.max - GRID_LUMA).toBeGreaterThan(0.5);
  });

  it('任何来源色（青 / 橙 / 白 / 毒绿）都得到同样亮的雾', () => {
    // 亮度归一若被删掉，来源色会直接把雾的亮度拽走：青 0x67e8f9 的 luma 是
    // 0.83、毒绿 0x22C55E 是 0.60、紫 0x9d8cff 是 0.62 —— 同一层雾会忽亮忽暗。
    // 归一在，则 luma 恒等于 FOG_LUMA，与来源色无关。
    const tints = [0x67e8f9, 0xff8a4c, 0xffffff, 0x22c55e, 0x9d8cff];
    const lums = tints.map((tint) => {
      const s = measure([tint]);
      // eslint-disable-next-line no-console
      console.log(`[fog-luma:${tint.toString(16)}]`, JSON.stringify(s));
      expect(s.n).toBeGreaterThan(1000);
      expect(s.max).toBeGreaterThan(MIN_FOG_LUMA);
      return s.max;
    });
    const lo = Math.min(...lums);
    const hi = Math.max(...lums);
    expect(hi - lo).toBeLessThan(LUMA_TOLERANCE);
  });

  it('色相仍被保留：不同来源色得到不同的 rgb（不是一片死灰）', () => {
    const cyan = measure([0x67e8f9]);
    const orange = measure([0xff8a4c]);
    // 只比 luma 相等不够 —— 全灰也能做到；这里比通道差，证明色偏还在。
    const spread = (t: number): number => {
      const field = new VaporField(new FlowField(), 0x5eed1e);
      const renderer = new VaporRenderer(makeFakeScene(), field, { ...GRID });
      field.emit(
        {
          count: 30, x: 0, y: 0, angle: 0, spread: Math.PI * 2,
          speedMin: 3, speedMax: 18, lifeMin: 4.5, lifeMax: 7,
          sizeMin: 9, sizeMax: 26, tint: t, cosmetic: false,
          aspectMin: 1.5, aspectMax: 2.6
        },
        1
      );
      renderer.accumulateDensity();
      renderer.composite();
      const px = (renderer as unknown as { cloudData: ImageData }).cloudData.data;
      let maxSpread = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        maxSpread = Math.max(maxSpread, Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]));
      }
      return maxSpread;
    };
    // 容差 0.005：rgb 落盘是 8bit 截断，单通道 ±1/255 会带来约 0.001 的 luma 抖动。
    expect(Math.abs(cyan.max - orange.max)).toBeLessThan(LUMA_TOLERANCE); // 亮度被钉住
    // 色偏必须**可辨认**，不能只是「勉强不等」。spread 是 8bit 落盘后的通道
    // 极差（max−min），对 FOG_TINT_MIX 近似线性（实测 0x67e8f9）：
    //   mix 0.30 → 15（当前值） 0.14 → 11  0.12 → 10  0.10 → 10
    //   mix 0.08 → 9            0.05 → 8   0.00 → 0（纯灰）
    // 只比 `> white` 锁不住：white 自身也有 spread 7（8bit 舍入造成），
    // mix 掉到 0.05 时 cyan=8 仍 > 7，测试照样绿 —— 那已经是「看不太出色偏」
    // 的区间。所以再加一条**绝对下界 10**：它对应 FOG_TINT_MIX 不能低于
    // 约 0.12（0.12 恰好等于 10，仍绿；0.08 落到 9 就红）。
    const cyanSpread = spread(0x67e8f9);
    const whiteSpread = spread(0xffffff);
    // eslint-disable-next-line no-console
    console.log('[fog-hue:spread]', JSON.stringify({ cyan: cyanSpread, white: whiteSpread }));
    expect(cyanSpread).toBeGreaterThan(whiteSpread); // 色相还在，不是一片死灰
    expect(cyanSpread).toBeGreaterThanOrEqual(10); // 色偏可辨认：FOG_TINT_MIX ≳ 0.12
  });
});
