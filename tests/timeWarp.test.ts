import { describe, expect, it } from 'vitest';
import { MIN_TIME_SCALE, TimeWarp } from '../src/game/fx/kit/TimeWarp';

/**
 * 子弹时间（m00739 / m00801）的斜坡数学单测。
 *
 * 断言纪律：只断言**可执行的行为与数值**（倍率、耗时、模式），不做源码常量正则断言。
 * 关键不变量：
 *  - 斜坡用「真实毫秒」推进 —— 否则慢放自己的斜坡也会被慢放，永远回不到 1 倍速。
 *  - 玩家豁免是默认值（m00739：做成参数，默认玩家豁免）。
 */

const BURST = { scale: 0.28, holdMs: 220, rampInMs: 70, rampOutMs: 280, includePlayer: true };

describe('TimeWarp 子弹时间', () => {
  it('初始态是 1 倍速、玩家豁免、未激活', () => {
    const warp = new TimeWarp();
    expect(warp.scale).toBe(1);
    expect(warp.playerScale).toBe(1);
    expect(warp.includePlayer).toBe(false);
    expect(warp.active).toBe(false);
    expect(warp.mode).toBe('idle');
  });

  it('burst 会压到目标倍率并让玩家一起慢（切态用）', () => {
    const warp = new TimeWarp();
    warp.burst(BURST);
    expect(warp.mode).toBe('burst');
    expect(warp.active).toBe(true);
    // 压入一半时间：smoothstep(0.5) = 0.5，倍率走完 1 → 0.28 的一半
    warp.update(35);
    expect(warp.scale).toBeCloseTo(0.64, 6);
    expect(warp.playerScale).toBeCloseTo(0.64, 6);
    // 压入结束：贴住目标
    warp.update(35);
    expect(warp.scale).toBeCloseTo(0.28, 6);
    expect(warp.includePlayer).toBe(true);
  });

  it('burst 保持 holdMs 后自动弹回 1 倍速并回到 idle', () => {
    const warp = new TimeWarp();
    warp.burst(BURST);
    warp.update(70); // 压入完成
    expect(warp.scale).toBeCloseTo(0.28, 6);
    warp.update(220); // 保持期走完，下一帧才开始弹回
    expect(warp.scale).toBeCloseTo(0.28, 6);
    warp.update(16); // 启动弹回
    expect(warp.scale).toBeLessThan(1);
    warp.update(1000); // 弹回完成（超时直接吸附目标）
    expect(warp.scale).toBe(1);
    expect(warp.playerScale).toBe(1);
    expect(warp.mode).toBe('idle');
    expect(warp.active).toBe(false);
  });

  it('斜坡用真实毫秒推进，与当前倍率无关', () => {
    const warp = new TimeWarp();
    warp.burst({ ...BURST, rampInMs: 100 });
    // 慢放到 0.28 倍速期间，斜坡仍按传入的真实毫秒走完 100ms
    warp.update(50);
    warp.update(50);
    expect(warp.scale).toBeCloseTo(0.28, 6);
  });

  it('hold / release 是按住式慢放，release 只对 hold 生效', () => {
    const warp = new TimeWarp();
    warp.hold(0.3, false, 120);
    expect(warp.mode).toBe('hold');
    warp.update(120);
    expect(warp.scale).toBeCloseTo(0.3, 6);
    // 默认玩家豁免：世界慢，玩家不慢
    expect(warp.playerScale).toBe(1);
    expect(warp.includePlayer).toBe(false);
    warp.release();
    warp.update(1000);
    expect(warp.scale).toBe(1);
    expect(warp.mode).toBe('idle');
    // burst 自带计时，release 不应干预
    warp.burst(BURST);
    warp.release();
    expect(warp.mode).toBe('burst');
  });

  it('倍率被钳制在 [MIN_TIME_SCALE, 1]，配置写错也不会冻死世界', () => {
    const low = new TimeWarp();
    low.burst({ scale: 0.0001, rampInMs: 16 });
    low.update(16);
    expect(low.scale).toBe(MIN_TIME_SCALE);
    const high = new TimeWarp();
    high.burst({ scale: 3, rampInMs: 16, holdMs: 0 });
    high.update(16);
    expect(high.scale).toBe(1);
  });

  it('reset 立刻回到 1 倍速（换房/重开/暂停）', () => {
    const warp = new TimeWarp();
    warp.burst(BURST);
    warp.update(70);
    expect(warp.scale).toBeCloseTo(0.28, 6);
    warp.reset();
    expect(warp.scale).toBe(1);
    expect(warp.playerScale).toBe(1);
    expect(warp.mode).toBe('idle');
    expect(warp.active).toBe(false);
  });

  it('非法/负数 dt 不会把斜坡推成 NaN', () => {
    const warp = new TimeWarp();
    warp.burst({ ...BURST, rampInMs: 100 });
    warp.update(Number.NaN);
    warp.update(-5);
    expect(Number.isFinite(warp.scale)).toBe(true);
    warp.update(100);
    expect(warp.scale).toBeCloseTo(0.28, 6);
  });
});
