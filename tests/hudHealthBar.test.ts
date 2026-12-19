import { describe, expect, it } from 'vitest';
import {
  HP_BAR_BASE_W,
  HP_BAR_EXTRA_W,
  HP_BAR_SHIELD_FULL_W,
  computeHealthBarGeometry
} from '../src/game/ui/hudHealthBar';

/**
 * 用户 m18021 第 4 条：连续血条 —— 外框长度 = 血量上限，填充 = 当前血量比例，
 * 护盾 = 从填充末端往回（向左）延伸的较浅色段，按**当前上限**归一。
 */
describe('连续血条几何（用户 m18021 第 4 条）', () => {
  const base = { total: 100, max: 100, maxValence: 1, shieldCharge: 0, shieldCap: 10, scale: 1, maxFrameW: 1000 };

  it('初始（maxValence = 1）外框 = 基准长度', () => {
    expect(computeHealthBarGeometry(base).frameW).toBe(HP_BAR_BASE_W);
  });

  it('血量上限增加 → 外框延长，并按屏宽封顶', () => {
    expect(computeHealthBarGeometry({ ...base, maxValence: 3 }).frameW)
      .toBe(HP_BAR_BASE_W + 2 * HP_BAR_EXTRA_W);
    expect(computeHealthBarGeometry({ ...base, maxValence: 9, maxFrameW: 400 }).frameW).toBe(400);
  });

  it('填充长度 = 当前血量比例 × 外框', () => {
    const g = computeHealthBarGeometry({ ...base, total: 50 });
    expect(g.ratio).toBeCloseTo(0.5, 9);
    expect(g.fillW).toBeCloseTo(g.frameW * 0.5, 9);
  });

  it('零护盾 → 护盾条宽度为 0', () => {
    expect(computeHealthBarGeometry({ ...base, shieldCharge: 0, shieldCap: 10 }).shieldW).toBe(0);
  });

  it('满盾（shieldCharge == shieldCap）→ 完整护盾段且可见', () => {
    const full = computeHealthBarGeometry({ ...base, shieldCharge: 10, shieldCap: 10 });
    expect(full.shieldW).toBeCloseTo(HP_BAR_SHIELD_FULL_W, 9);
    expect(full.shieldW).toBeGreaterThan(0.5);
  });

  it('shieldCharge=10, cap=10, scale=1 时确实渲染（>0.5px）', () => {
    expect(computeHealthBarGeometry({ ...base, shieldCharge: 10, shieldCap: 10, scale: 1 }).shieldW)
      .toBeGreaterThan(0.5);
  });

  it('护盾条受填充长度与外框共同夹紧', () => {
    const low = computeHealthBarGeometry({ ...base, total: 10, shieldCharge: 10, shieldCap: 10 });
    expect(low.shieldW).toBeLessThanOrEqual(low.fillW);
    expect(low.shieldW).toBeLessThanOrEqual(low.frameW);
  });

  it('护盾随点数单调不减', () => {
    const widths = [0, 2.5, 5, 10].map((c) =>
      computeHealthBarGeometry({ ...base, shieldCharge: c, shieldCap: 10 }).shieldW
    );
    for (let i = 1; i < widths.length; i += 1) {
      expect(widths[i]).toBeGreaterThanOrEqual(widths[i - 1]);
    }
    expect(widths[0]).toBe(0);
    expect(widths[3]).toBeCloseTo(HP_BAR_SHIELD_FULL_W, 9);
  });

  it('归一化跟随 cap：同点数在更小的 cap 下显示更宽', () => {
    const wide = computeHealthBarGeometry({ ...base, shieldCharge: 5, shieldCap: 10 }).shieldW;
    const narrow = computeHealthBarGeometry({ ...base, shieldCharge: 5, shieldCap: 20 }).shieldW;
    expect(wide).toBeGreaterThan(narrow);
  });

  it('比例越界时夹紧到 0..1', () => {
    expect(computeHealthBarGeometry({ ...base, total: 999 }).ratio).toBe(1);
    expect(computeHealthBarGeometry({ ...base, total: -5 }).ratio).toBe(0);
  });
});
