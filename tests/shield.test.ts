import { describe, expect, it } from 'vitest';
import { P } from '../src/config/params';
import { applyShieldDecay, applyShieldGain, clampShieldToCap, computeShieldCap } from '../src/game/combat/shield';

/**
 * 护盾连续点数语义（设计 §4）：上限 / 获取 / 衰减三个纯函数，
 * 全量护盾算法集中在 src/game/combat/shield.ts，禁止在别处复刻换算。
 */
describe('护盾点数纯逻辑', () => {
  it('上限 = (基础 + 装备 + 遗物) × (1 + 百分比)，四舍五入且不小于 0', () => {
    expect(computeShieldCap(10, 0, 0, 0)).toBe(10);
    expect(computeShieldCap(10, 30, 50, 0)).toBe(90);
    expect(computeShieldCap(10, 0, 0, 10)).toBe(11);
    expect(computeShieldCap(10, 0, 0, 15)).toBe(12);
    expect(computeShieldCap(0, 0, 0, -50)).toBe(0);
  });

  it('获取护盾夹到上限，无 max(1) 保底（小增量真实保留）', () => {
    expect(applyShieldGain(5, 10, 10, false)).toBe(10);
    expect(applyShieldGain(0, 10, 20, false)).toBe(10);
    expect(applyShieldGain(10, 10, 5, false)).toBe(10);
    expect(applyShieldGain(5, 10, 0.3, false)).toBeCloseTo(5.3, 9);
    expect(applyShieldGain(1, 10, 5, true)).toBeCloseTo(3.5, 9);
    expect(applyShieldGain(-1, 10, 5, false)).toBe(4);
  });

  it('衰减按 decayPerSec 随 dt 积分，护盾为 0 时不衰减', () => {
    expect(applyShieldDecay(10, 1)).toBeCloseTo(10 - P.shield.decayPerSec, 9);
    expect(applyShieldDecay(1, 1)).toBeCloseTo(0, 9);
    expect(applyShieldDecay(0, 5)).toBe(0);
    expect(applyShieldDecay(0.5, 0.25)).toBeCloseTo(0, 9);
  });

  it('用户拍板数值：基础上限 10 点、衰减 2 点/秒（锁定，防止被无意改动）', () => {
    expect(P.shield.baseMax).toBe(10);
    expect(P.shield.decayPerSec).toBe(2);
  });

  it('上限下降后立即夹紧（衰减/装备/遗物共用同一实现）', () => {
    // 上限从 10 降到 4：10 点盾必须落到 4，不能高于当前 cap
    expect(clampShieldToCap(10, 4)).toBe(4);
    // 负数盾夹到 0
    expect(clampShieldToCap(-3, 10)).toBe(0);
    // 上限本身非负，负 cap 按 0 处理
    expect(clampShieldToCap(5, -1)).toBe(0);
    // 已在上限内则不动
    expect(clampShieldToCap(3, 10)).toBe(3);
  });
});
