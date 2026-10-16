/**
 * 移动端字号可读性（规格 G2 · 真机反馈修复）
 *
 * 用户反馈「字体在移动端显示得非常小，几乎看不清楚」。
 * 根因不是设计字号偏小，而是**下限约束用错了单位**：
 * 原 `MIN_READABLE_CSS = 11` 按 CSS 像素设下限，而真机 density=440，
 * 11 CSS px 只有 0.67 物理毫米 —— 不到舒适下限（2mm）的三分之一。
 * 又因它是下限，所有分辨率都卡在 0.67mm，表现为「怎么调都一样小」。
 *
 * 这些断言锁死「按物理尺寸判定」，防止回退到按 CSS px。
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEffectiveVisualQuality, getVisualProfile, setVisualQuality } from '../src/game/visual/quality';
import {
  MIN_READABLE_MM,
  MIN_READABLE_CSS_FLOOR,
  BASE_FONT_DESIGN,
  MAX_MOBILE_FONT_SCALE,
  computeFontScale,
  minReadableCssPx,
  estimatePpi,
  cssPerUnit,
  currentViewportMetrics,
  type ViewportMetrics
} from '../src/game/ui/uiScale';

/** 真机：Xiaomi 12S，2400×1080 CSS，density 440 → dpr 2.75。 */
const DEVICE: ViewportMetrics = {
  width: 1080, height: 2400, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75
};

/** 把最终字号换算成物理毫米（可读性判定的唯一可信单位）。 */
function physicalMm(m: ViewportMetrics, designPx = BASE_FONT_DESIGN): number {
  const scale = computeFontScale(m);
  const per = cssPerUnit(m);
  const cssPx = designPx * scale * per;
  const dpr = m.dpr ?? 1;
  const ppi = m.ppi ?? dpr * 96;
  return (cssPx * dpr / ppi) * 25.4;
}

describe('移动端字号：按物理尺寸判定', () => {
  it('真机上的基准字号达到可读线（回归：此前只有 0.67mm）', () => {
    const mm = physicalMm(DEVICE);
    expect(mm, `实际 ${mm.toFixed(2)}mm`).toBeGreaterThanOrEqual(MIN_READABLE_MM * 0.95);
  });

  it('换算链正确：CSS px 目标 = 物理英寸 × 估算 PPI', () => {
    // 单位链：mm → 英寸 → 物理px → ÷dpr → CSS px
    const css = minReadableCssPx(DEVICE);
    const ppi = estimatePpi(DEVICE);
    const expectCss = ((MIN_READABLE_MM / 25.4) * ppi) / (DEVICE.dpr ?? 1);
    expect(css).toBeCloseTo(expectCss, 4);
  });

  it('PPI 按屏幕对角线估算，而非 dpr×96（后者会低估 4 倍以上）', () => {
    // 真机 density=440：dpr×96 → 264；按对角线 → 约 1149。
    // 用 264 会把字号算成 0.53mm（不可读），这是「怎么调都小」的根因之一。
    const ppi = estimatePpi(DEVICE);
    expect(ppi).toBeGreaterThan((DEVICE.dpr ?? 1) * 96 * 2);
  });

  it('无 CSS 尺寸时退回 dpr×96，不崩', () => {
    const m = { width: 1080, height: 2400, cssWidth: 0, cssHeight: 0, touch: true, dpr: 2.75 };
    expect(estimatePpi(m)).toBeCloseTo(2.75 * 96, 6);
  });

  it('CSS px 目标高于旧的下限 11（说明按物理尺寸算确实需要更大）', () => {
    expect(minReadableCssPx(DEVICE)).toBeGreaterThan(11);
  });

  it('低密度屏上不低于 CSS 兜底下限', () => {
    const low: ViewportMetrics = { ...DEVICE, dpr: 1 };
    expect(minReadableCssPx(low)).toBeGreaterThanOrEqual(MIN_READABLE_CSS_FLOOR);
  });
});

describe('移动端字号：缩放行为正确', () => {
  it('触屏端放大到上限附近（说明下限在起作用）', () => {
    const s = computeFontScale(DEVICE);
    expect(s).toBeGreaterThan(1);
    expect(s).toBeLessThanOrEqual(MAX_MOBILE_FONT_SCALE);
  });

  it('桌面端不放大（不因可读性补偿影响 PC 布局）', () => {
    const desktop: ViewportMetrics = { ...DEVICE, touch: false };
    expect(computeFontScale(desktop)).toBeLessThanOrEqual(1);
  });

  it('各种分辨率下都至少达到可读线', () => {
    for (const [w, h] of [[1080, 2400], [960, 2133], [900, 2000], [800, 1778], [720, 1600]]) {
      const m: ViewportMetrics = { width: w, height: h, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75 };
      expect(physicalMm(m), `${w}x${h}`).toBeGreaterThanOrEqual(MIN_READABLE_MM * 0.95);
    }
  });

  it('缩放恒在合法区间内', () => {
    for (const [w, h] of [[540, 1200], [1080, 2400], [1920, 1080]]) {
      const m: ViewportMetrics = { width: w, height: h, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75 };
      const s = computeFontScale(m);
      expect(s).toBeGreaterThanOrEqual(0.5);
      expect(s).toBeLessThanOrEqual(MAX_MOBILE_FONT_SCALE);
    }
  });
});

describe('ViewportMetrics 携带 dpr', () => {
  it('currentViewportMetrics 读出 dpr（否则只能按 96dpi 估，会低估需求）', () => {
    const m = currentViewportMetrics(1080, 2400, true);
    // node 桩环境下无真实 devicePixelRatio，退回 1 也可接受；关键是字段存在
    expect(typeof m.dpr).toBe('number');
    expect(m.dpr).toBeGreaterThan(0);
  });

  it('缺 dpr 时不崩，按 1 处理', () => {
    const m: ViewportMetrics = { width: 1080, height: 2400, cssWidth: 1080, cssHeight: 2400, touch: true };
    expect(() => computeFontScale(m)).not.toThrow();
    expect(() => minReadableCssPx(m)).not.toThrow();
  });
});
describe('移动端字号：赋值顺序与覆盖范围（真机回归）', () => {
  const lobby = readFileSync(resolve(__dirname, '..', 'src/game/scenes/LobbyScene.ts'), 'utf8');
  const uiScene = readFileSync(resolve(__dirname, '..', 'src/game/scenes/UIScene.ts'), 'utf8');
  const gameScene = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

  it('缩放必须在创建任何文本之前算好', () => {
    // 真实缺陷：computeScales 原先在 createInteractionPoints() **之后**才赋值，
    // 于是交互点标签读到初始值 fs=1，字号补偿对它们完全不生效——
    // 表现为「别的字变大了、地上的标签还是很小」。
    const idxScales = lobby.indexOf('this.computeScales()');
    const idxPoints = lobby.indexOf('this.createInteractionPoints()');
    expect(idxScales).toBeGreaterThan(-1);
    expect(idxPoints).toBeGreaterThan(-1);
    expect(idxScales, 'computeScales 必须先于 createInteractionPoints').toBeLessThan(idxPoints);
  });

  it('交互点标签用字号通道 fs（CSS 目标反推），而不是几何通道 uiScale', () => {
    const block = lobby.slice(lobby.indexOf('private createInteractionPoints'));
    const body = block.slice(0, block.indexOf('private ', 10));
    // fs 已改为「目标 CSS 像素 → 设计单位」函数（cssToDesignPx），
    // 旧的 Math.round(18 * this.fs) 写法会被 FIT 缩放吃掉（真机实测 11.7 CSS px）
    expect(body).toMatch(/fontSize: `\$\{this\.fs\(\d+\)\}px`/);
    expect(lobby).toContain('cssToDesignPx');
  });

  // 教程已迁移 DOM，CSS 实际字号与边界由 tools/ui-readability-regression.mjs 检查。

  it('几何与字号是两个独立通道（几何不追可读性）', () => {
    expect(lobby).toMatch(/this\.uiScale = computeUiScale\(/);
    expect(lobby).toMatch(/this\.fs = \(cssPx: number\): number =>/);
  });

  it('字号换算取 ScaleManager 的 displaySize，不在热路径读 canvas 布局尺寸', () => {
    // getBoundingClientRect() 每次调用强制同步布局；create() 早期画布 CSS 尺寸
    // 可能尚未落定（读到 0），换算会退化成 1:1，字号凭空翻倍。
    expect(lobby).toMatch(/displayCssPerUnit\(this\.scale\)/);
    expect(uiScene).not.toMatch(/getBoundingClientRect\(\)/);
    expect(gameScene).not.toMatch(/getBoundingClientRect\(\)/);
  });
});

describe('画质档位：触屏不等于低画质（不作为所有视觉缺陷的单一解释）', () => {
  it('触屏高规格设备不会直接判 low', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 5, deviceMemory: 8, hardwareConcurrency: 8 });
    try {
      setVisualQuality('auto');
      expect(getEffectiveVisualQuality()).toBe('medium');
    } finally { vi.unstubAllGlobals(); }
  });

  it('低画质只由真实硬件指标触发', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 0, deviceMemory: 2, hardwareConcurrency: 8 });
    try {
      setVisualQuality('auto');
      expect(getEffectiveVisualQuality()).toBe('low');
    } finally { vi.unstubAllGlobals(); }
  });

  it('所有档位保留 Bloom（开关由玩家决定，不因低档强制关闭）', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      setVisualQuality(tier);
      expect(getVisualProfile().bloomEnabled).toBe(true);
    }
    setVisualQuality('auto');
  });
});
