import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hapticStrike, resetHapticState } from '../src/game/utils/haptic';

/**
 * 打击震动的波形与冷却。
 *
 * 背景（用户 2026-10-30）：震动太频繁，只做打击感增强，其他情况一律移除；
 * 且要用序列体现打击质感。所以这里锁两件事：
 *   ① 三档的波形形状（段数/时长/强度）不同，且高频档更短；
 *   ② 同档位有冷却，但高档位可穿透低档位的冷却。
 */

interface VibrationCall {
  pattern: number | number[];
  amplitudes?: number[];
}

/**
 * 可控时钟。`haptic.ts` 用 `performance.now()`（有意不依赖场景时钟，
 * 因为打击反馈不该被暂停/减速影响），所以 `vi.setSystemTime` 改不动它 ——
 * 必须直接换掉 `performance`。
 */
let clock = 0;
function advance(ms: number): void {
  clock += ms;
}

function harness(): { calls: VibrationCall[] } {
  const calls: VibrationCall[] = [];
  clock = 0;
  vi.stubGlobal('performance', { now: () => clock });
  vi.stubGlobal('navigator', {
    vibrate: (pattern: number | number[]) => {
      calls.push({ pattern });
      return true;
    }
  });
  vi.stubGlobal('window', {
    Capacitor: {
      Plugins: {
        NativeHaptics: {
          vibrate: (opts: VibrationCall) => {
            calls.push(opts);
            return Promise.resolve();
          }
        }
      }
    }
  });
  return { calls };
}

describe('hapticStrike —— 打击震动波形', () => {
  beforeEach(() => { resetHapticState(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('轻击是最短的一段硬起音（高频事件不能拖泥带水）', () => {
    const { calls } = harness();
    expect(hapticStrike('light')).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].pattern).toEqual([12]);
    expect(calls[0].amplitudes).toEqual([170]);
  });

  it('重击是「硬起音 + 停顿 + 回弹」三段', () => {
    const { calls } = harness();
    expect(hapticStrike('heavy')).toBe(true);
    expect(calls[0].pattern).toEqual([16, 10, 22]);
    expect(calls[0].amplitudes).toEqual([235, 0, 120]);
  });

  it('暴击是三段递增，末段最长最重（读作「打穿了」）', () => {
    const { calls } = harness();
    expect(hapticStrike('crit')).toBe(true);
    expect(calls[0].pattern).toEqual([14, 8, 18, 8, 30]);
    const amps = calls[0].amplitudes ?? [];
    expect(amps[2]).toBeGreaterThan(amps[0]);
    expect(amps[4]).toBeGreaterThan(amps[2]);
  });

  it('三档的总时长递增：light < heavy < crit', () => {
    const total = (k: 'light' | 'heavy' | 'crit'): number => {
      resetHapticState();
      const { calls } = harness();
      hapticStrike(k);
      const p = calls[0].pattern;
      vi.unstubAllGlobals();
      return Array.isArray(p) ? p.reduce((a, b) => a + b, 0) : p;
    };
    const light = total('light');
    const heavy = total('heavy');
    const crit = total('crit');
    expect(light).toBeLessThan(heavy);
    expect(heavy).toBeLessThan(crit);
  });
});

describe('hapticStrike —— 冷却与档位穿透', () => {
  beforeEach(() => {
    resetHapticState();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('同档位在冷却内被拒绝（连发弹幕不会把马达按在连续震动）', () => {
    const { calls } = harness();
    expect(hapticStrike('light')).toBe(true);
    advance(20); // < light 的 45ms
    expect(hapticStrike('light')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('冷却结束后同档位恢复', () => {
    const { calls } = harness();
    hapticStrike('light');
    advance(60);
    expect(hapticStrike('light')).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('重击可以穿透轻击的冷却（最后一击不能被压掉）', () => {
    const { calls } = harness();
    hapticStrike('light');
    advance(20);
    expect(hapticStrike('heavy')).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1].pattern).toEqual([16, 10, 22]);
  });

  it('轻击不能穿透重击的冷却（避免降级回噪声）', () => {
    const { calls } = harness();
    hapticStrike('heavy');
    advance(20);
    expect(hapticStrike('light')).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('暴击穿透一切冷却', () => {
    const { calls } = harness();
    hapticStrike('crit');
    advance(10);
    hapticStrike('light');
    hapticStrike('heavy');
    expect(hapticStrike('crit')).toBe(true);
    expect(calls.filter((c) => JSON.stringify(c.pattern) === JSON.stringify([14, 8, 18, 8, 30]))).toHaveLength(2);
  });

  it('force=true 跳过冷却（用于必须给反馈的场合）', () => {
    const { calls } = harness();
    hapticStrike('light');
    advance(5);
    expect(hapticStrike('light', true)).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
