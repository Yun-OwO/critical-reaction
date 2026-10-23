/**
 * 雾可见度回归测试：两层雾必须在真机上「读得出来」，而且不能变成白纱。
 *
 * ## 这条测试钉住的是什么
 *
 * 用户报「调试文字显示有 ~100 雾粒，画面上却完全看不到雾粒」。
 * 真机诊断（云层染红 + 颗粒放大）证明：**两层都在渲染**，只是弱到看不见：
 *   - 密度场非零格的典型密度只有 2.26，`absorb 0.035` ⇒ a = 1-exp(-0.035×2.26)
 *     = 0.076，再乘整层 alphaScale 0.44 ⇒ **有效不透明度 0.033**，
 *     相对背景 luma 0.185 只有约 1 个色阶；
 *   - 颗粒不透明度 = 0.26 × vaporGrainAlpha，medium 档上限只有 0.23。
 *
 * 所以「看不见」不是渲染故障，而是**参数配错**。但参数散落在
 * `GameScene.ts`（absorb / coreScale）与 `quality.ts`（alpha / grainAlpha），
 * 历史上两边各自漂走，测试也看不出来 —— 上一轮「雾色压暗」就是在
 * 别的维度上漂了一次。
 *
 * 这里用**行为断言**把两条边界钉住：
 *   1. **下界（看得见）**：跑真实的 `accumulateDensity() → composite()`，
 *      读产出的 alpha 通道，算出有效不透明度必须高于地板值；
 *   2. **上界（不是白纱）**：同一批密度下的峰值有效不透明度必须低于天花板。
 *
 * ## 为什么要引用生产常量
 *
 * `VAPOR_ABSORB` / `VAPOR_CORE_SCALE` 从 `VaporRenderer.ts` 导出，
 * `GameScene.ts` 用的就是同一份。测试若把数字抄一份，两边迟早漂成两套，
 * 届时测试还会绿 —— 那正是本轮踩过的坑。
 *
 * ## 另一条：鬼影精灵
 *
 * 同一个文件里钉住 `sync()` 的「粒子数部分回落时收回多余精灵」：
 * 修复前 sprites[108..173] 保持着 visible=true 和冻结坐标，每帧照常提交
 * （真机实测 454 个可见精灵 / 108 颗粒子），既在画面上留死点，
 * 也把 346 个 quad 白白塞进 WebGL 批处理。
 *
 * ## 不需要浏览器
 *
 * 只用 Canvas2D 的 `createImageData / putImageData`（`tests/setup/dom-stub.ts`
 * 给了同形状的桩），纯 node 单元测试，毫秒级。
 */

import { describe, expect, it } from 'vitest';
import { VaporField, FlowField } from '../src/game/fx/VaporField';
import { VaporRenderer, VAPOR_ABSORB, VAPOR_CORE_SCALE } from '../src/game/fx/VaporRenderer';
import { getVisualProfile } from '../src/game/visual/quality';

interface FakeSprite extends Record<string, any> {
  visible: boolean;
  x: number;
  y: number;
  alpha: number;
}

interface FakeScene {
  scene: Phaser.Scene;
  sprites: FakeSprite[];
  layerChildren: FakeSprite[];
}

/**
 * 最小假场景：只实现 VaporRenderer 真正会调到的 Phaser 入口，
 * 并且**记录它创建出来的每一颗精灵**（鬼影测试要数可见精灵）。
 */
function makeFakeScene(): FakeScene {
  const sprites: FakeSprite[] = [];
  const layerChildren: FakeSprite[] = [];
  const chainable = (props: Record<string, unknown> = {}): Record<string, any> => {
    const o: Record<string, any> = { visible: false, alpha: 1, ...props };
    for (const m of [
      'setDepth', 'setPosition', 'setDisplaySize', 'setOrigin', 'setBlendMode',
      'add', 'destroy', 'setFilter', 'refresh', 'setScale', 'setTint'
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
      layer: () => chainable({
        children: layerChildren,
        add: (s: FakeSprite) => { layerChildren.push(s); return s; }
      }),
      image: (_x: number, _y: number, key: string) => {
        const sp = chainable({ key, blendMode: 0, depth: 0, visible: false }) as FakeSprite;
        sprites.push(sp);
        return sp;
      }
    }
  };
  return { scene: scene as unknown as Phaser.Scene, sprites, layerChildren };
}

/** 生产发射参数（GM 档预设，src/game/fx/VaporField.ts 的 EMIT_PRESETS.gm）。 */
const GM_PRESET = {
  count: 26,
  angle: 0,
  spread: Math.PI * 2,
  speedMin: 3,
  speedMax: 18,
  lifeMin: 4.5,
  lifeMax: 7,
  sizeMin: 9,
  sizeMax: 26,
  aspectMin: 1.5,
  aspectMax: 2.6,
  tint: 0x8f9bb3
};

/**
 * 取样窗口：与生产的几何对齐（真机横屏内部分辨率 1920×864 ⇒
 * span = max(worldView.w,h)/2×1.1 = 1056），cellSize 取生产的 24。
 *
 * 这个窗口下的密度场与真机实测高度一致：
 * 真机（cellSize 18） gsum 2348 / gmax 12.9 / 非零格 1040；
 * 本测试（cellSize 24） gsum 2066 / gmax 13.7 / 非零格 1183。
 * 也就是说这里的断言数字可以直接和真机对读。
 */
const GRID = { cellSize: 24, span: 1056, centerX: 0, centerY: 0 };

/**
 * 铺开 GM 预设的粒子，覆盖整个取样窗口。
 *
 * 9 次发射 × 13 粒 = 117 粒，对齐真机稳态（实测场里 108–126 粒）。
 */
function seedField(field: VaporField, tints: number[]): void {
  for (let i = 0; i < 9; i += 1) {
    field.emit({
      ...GM_PRESET,
      count: 13,
      x: (i % 3) * 900 - 900,
      y: Math.floor(i / 3) * 900 - 900,
      angle: (i / 9) * Math.PI * 2,
      tint: tints[i % tints.length]
    });
  }
}

const MIST_TINTS = [0x8f9bb3, 0x9aa8b8, 0x7f8ea3, 0x8a97a6];

describe('雾可见度：有效不透明度必须既看得见又不是白纱', () => {
  it('真实 composite() 产出的有效不透明度在可读区间内', () => {
    const profile = getVisualProfile();
    const field = new VaporField(new FlowField(), 0x5eed1e);
    const fake = makeFakeScene();
    const renderer = new VaporRenderer(fake.scene, field, {
      ...GRID,
      alpha: profile.vaporCloudAlpha,
      absorb: VAPOR_ABSORB,
      coreScale: VAPOR_CORE_SCALE,
      grainAlpha: profile.vaporGrainAlpha
    });
    seedField(field, MIST_TINTS);
    renderer.sync(1);
    renderer.accumulateDensity();
    renderer.composite();

    const data = (renderer as unknown as { cloudData: { data: Uint8ClampedArray } }).cloudData.data;
    const scale = profile.vaporCloudAlpha;
    const eff: number[] = [];
    for (let i = 3; i < data.length; i += 4) {
      const a = data[i] / 255;
      if (a > 0.02) eff.push(a * scale);
    }
    // 必须真的有雾：非零格不能是零星几格
    expect(eff.length).toBeGreaterThan(600);
    const sorted = [...eff].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const peak = sorted[sorted.length - 1];

    // 下界：典型非零格的合成不透明度必须高于地板。
    // 同一场景下，旧的 absorb 0.035 算出来是 0.045、旧的整层 alpha 0.34
    // 算出来是 0.069 —— 两者都低于 0.08，这条断言会红。
    expect(median).toBeGreaterThan(0.08);
    // 上界：峰值不能糊成白纱（规格 §D2：装饰层必须有可测上限）。
    expect(peak).toBeLessThan(0.85);
  });

  it('颗粒不透明度上限受控（不靠提亮 tint 换取可见度）', () => {
    const profile = getVisualProfile();
    // VaporRenderer 里颗粒 alpha = lifeWeight × 0.26 × grainAlpha，lifeWeight ≤ 1。
    const grainCap = 0.26 * profile.vaporGrainAlpha;
    expect(grainCap).toBeGreaterThan(0.2);   // 得看得见
    expect(grainCap).toBeLessThan(0.6);      // 又不能糊成火星
  });
});

describe('鬼影精灵：粒子数部分回落时多余精灵必须收回', () => {
  it('回落后的旧精灵不再可见', () => {
    const field = new VaporField(new FlowField(), 0x5eed1e);
    const fake = makeFakeScene();
    const renderer = new VaporRenderer(fake.scene, field, { ...GRID });

    field.emit({ ...GM_PRESET, count: 8, x: 0, y: 0 });
    renderer.sync(1);
    expect(fake.sprites.filter((s) => s.visible).length).toBe(8);

    // 部分回落：粒子从 8 掉到 3（真实场景里粒子会自然死亡）
    field.particles.length = 3;
    renderer.sync(1);
    const visible = fake.sprites.filter((s) => s.visible).length;
    expect(visible).toBe(3);
  });

  it('空帧时全部精灵都不可见', () => {
    const field = new VaporField(new FlowField(), 0x5eed1e);
    const fake = makeFakeScene();
    const renderer = new VaporRenderer(fake.scene, field, { ...GRID });

    field.emit({ ...GM_PRESET, count: 6, x: 0, y: 0 });
    renderer.sync(1);
    expect(fake.sprites.filter((s) => s.visible).length).toBe(6);

    field.clear();
    renderer.sync(1);
    expect(fake.sprites.filter((s) => s.visible).length).toBe(0);
  });
});
