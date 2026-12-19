import { describe, expect, it } from 'vitest';
import { HEAVY_HIT_STOP, LIGHT_HIT_STOP, resolveAttackPhase } from '../src/game/visual/feedback';

describe('三段式动作相位 resolveAttackPhase', () => {
  it('windup：t 单调递增且与旧公式 Clamp((total-remaining)/total,0,1) 数值等价', () => {
    const total = 0.6;
    let prev = -1;
    for (let remaining = total; remaining > 0; remaining -= 0.05) {
      const { phase, t } = resolveAttackPhase(total, remaining, LIGHT_HIT_STOP);
      expect(phase).toBe('windup');
      expect(t).toBeCloseTo(Math.max(0, Math.min(1, (total - remaining) / total)), 12);
      expect(t).toBeGreaterThan(prev);
      prev = t;
    }
    expect(resolveAttackPhase(total, total, LIGHT_HIT_STOP)).toEqual({ phase: 'windup', t: 0 });
  });

  it('freeze：恰好覆盖 hitStopSec 后转入 recover', () => {
    const hitStop = HEAVY_HIT_STOP;
    const start = resolveAttackPhase(0.5, 0, hitStop);
    expect(start.phase).toBe('freeze');
    expect(start.t).toBeCloseTo(0, 12);
    expect(resolveAttackPhase(0.5, -hitStop / 2, hitStop).phase).toBe('freeze');
    expect(resolveAttackPhase(0.5, -hitStop / 2, hitStop).t).toBeCloseTo(0.5, 12);
    // 恰在 hitStop 边界进入 recover 起点
    const edge = resolveAttackPhase(0.5, -hitStop, hitStop);
    expect(edge.phase).toBe('recover');
    expect(edge.t).toBeCloseTo(0, 12);
  });

  it('recover 段走完后回到 idle', () => {
    const hitStop = LIGHT_HIT_STOP;
    const mid = resolveAttackPhase(0.5, -(hitStop + 0.06), hitStop);
    expect(mid.phase).toBe('recover');
    expect(mid.t).toBeCloseTo(0.5, 12);
    expect(resolveAttackPhase(0.5, -(hitStop + 0.12), hitStop).phase).toBe('idle');
    expect(resolveAttackPhase(0.5, -10, hitStop)).toEqual({ phase: 'idle', t: 1 });
  });

  it('默认 recoverSec 为 0.12', () => {
    const hitStop = LIGHT_HIT_STOP;
    expect(resolveAttackPhase(0.5, -(hitStop + 0.119), hitStop).phase).toBe('recover');
    expect(resolveAttackPhase(0.5, -(hitStop + 0.12), hitStop).phase).toBe('idle');
    expect(resolveAttackPhase(0.5, -(hitStop + 0.12), hitStop, 0.3).phase).toBe('recover');
  });

  it('total 非正 → idle', () => {
    expect(resolveAttackPhase(0, 0.5, 0.05)).toEqual({ phase: 'idle', t: 0 });
    expect(resolveAttackPhase(-1, 0.5, 0.05)).toEqual({ phase: 'idle', t: 0 });
  });

  it('remaining 为 0 或负数不会产生 NaN', () => {
    for (const r of [0, -0.001, -1, -100]) {
      const res = resolveAttackPhase(0.6, r, LIGHT_HIT_STOP);
      expect(Number.isFinite(res.t)).toBe(true);
      expect(res.t).toBeGreaterThanOrEqual(0);
      expect(res.t).toBeLessThanOrEqual(1);
    }
  });

  it('NaN 入参有防护且不传播 NaN', () => {
    expect(resolveAttackPhase(NaN, 0.3, 0.05)).toEqual({ phase: 'idle', t: 0 });
    // remaining 为 NaN 视为已耗尽，且不传播 NaN：直接收束到 idle
    const res = resolveAttackPhase(0.6, NaN, LIGHT_HIT_STOP);
    expect(res.phase).toBe('idle');
    expect(Number.isFinite(res.t)).toBe(true);
    const noStop = resolveAttackPhase(0.6, 0, NaN, NaN);
    expect(noStop.phase).toBe('idle');
    expect(Number.isFinite(noStop.t)).toBe(true);
  });

  it('hitStop 为 0 时直接进入 recover', () => {
    const zero = resolveAttackPhase(0.5, 0, 0);
    expect(zero.phase).toBe('recover');
    expect(zero.t).toBeCloseTo(0, 12);
  });
});
