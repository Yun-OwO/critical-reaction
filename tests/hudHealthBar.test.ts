import { describe, expect, it } from 'vitest';
import {
  HP_BAR_BASE_W,
  HP_BAR_EXTRA_W,
  HP_BAR_SHIELD_W,
  computeHealthBarGeometry
} from '../src/game/ui/hudHealthBar';

/**
 * 用户 m18021 第 4 条：连续血条 —— 外框长度 = 血量上限，填充 = 当前血量比例，
 * 护盾 = 从填充末端往回（向左）延伸的较浅色段。
 */
describe('连续血条几何（用户 m18021 第 4 条）', () => {
  const base = { total: 100, max: 100, maxValence: 1, shieldElectrons: 0, scale: 1, maxFrameW: 1000 };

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

  it('护盾从填充末端往回延伸：每颗固定像素，且不超过填充长度与外框', () => {
    const g = computeHealthBarGeometry({ ...base, shieldElectrons: 3 });
    expect(g.shieldW).toBe(3 * HP_BAR_SHIELD_W);
    expect(g.shieldW).toBeLessThanOrEqual(g.frameW);
    // 血量只剩 10% 时，护盾条被填充长度截断
    const low = computeHealthBarGeometry({ ...base, total: 10, shieldElectrons: 12 });
    expect(low.shieldW).toBeLessThanOrEqual(low.fillW);
  });

  it('比例越界时夹紧到 0..1', () => {
    expect(computeHealthBarGeometry({ ...base, total: 999 }).ratio).toBe(1);
    expect(computeHealthBarGeometry({ ...base, total: -5 }).ratio).toBe(0);
  });
});
