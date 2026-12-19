import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dashExitSpeed, dashRampSpeed, dashStartSpeed } from '../src/game/combat/dashProfile';
import { P } from '../src/config/params';

/**
 * 冲刺速度剖面：平滑变速的守护（用户 2026-12-11「略微减少冲刺的顿挫感」）。
 *
 * 浏览器里量不出来：headless 的 rAF 被限到 10–20fps，45ms 的加速段一帧就过去了。
 * 所以这里用**离线积分**：按 60fps 逐帧推进同一套剖面 + drag，比较改动前后的
 * 「单帧速度突变」与「总位移」。
 */

const DRAG = P.player.stopDrag;
const MAX_VEL = P.player.maxVelocity;
const MOTION = P.dash.motionSec;
const RAMP = P.dash.rampInSec;
const EFFECTIVE_RAMP = Math.min(P.dash.rampInSec, P.dash.motionSec);
const EXIT = P.dash.exitBlendSec;
const PEAK = P.dash.velocity;

/** 改造前的剖面：起步一帧到峰值，结束时一帧硬夹回常规上限。 */
function simulateOld(startSpeed: number, frames = 90, dt = 1 / 60): { dist: number; maxJump: number } {
  let v = startSpeed;
  let dist = 0;
  let t = 0;
  let prev = v;
  let maxJump = 0;
  for (let i = 0; i < frames; i += 1) {
    if (i === 0) v = PEAK;
    if (t >= MOTION) v = Math.min(v, MAX_VEL);
    dist += v * dt;
    v = Math.max(0, v - DRAG * dt);
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    prev = v;
    t += dt;
  }
  return { dist, maxJump };
}

/** 改造后的剖面：ramp 起步 + 峰值巡航 + 收尾线性减速（与 GameScene 的控制窗口一致）。 */
function simulateNew(startSpeed: number, frames = 90, dt = 1 / 60): { dist: number; maxJump: number } {
  let v = startSpeed;
  let dist = 0;
  let t = 0;
  let prev = v;
  let maxJump = 0;
  let exitFrom = 0;
  for (let i = 0; i < frames; i += 1) {
    if (t < MOTION) {
      if (t < EFFECTIVE_RAMP) {
        v = dashRampSpeed(t, EFFECTIVE_RAMP, startSpeed, PEAK);
      } else {
        // 巡航段不覆盖速度：drag 照旧把速度往下拉（与恢复基线一致）
        v = Math.max(0, v - DRAG * dt);
      }
    } else if (t - MOTION < EXIT) {
      if (exitFrom === 0) exitFrom = v;
      v = dashExitSpeed(t - MOTION, EXIT, exitFrom, MAX_VEL, P.dash.exitEaseExponent);
    } else {
      // 收尾过渡结束后回到常规物理：只剩 drag
      v = Math.max(0, v - DRAG * dt);
    }
    dist += v * dt;
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    prev = v;
    t += dt;
  }
  return { dist, maxJump };
}

describe('冲刺速度剖面', () => {
  it('起步：ramp 段单调升速，且不越过峰值', () => {
    const start = 0;
    let last = -1;
    for (let t = 0; t <= RAMP; t += RAMP / 12) {
      const v = dashRampSpeed(t, RAMP, start, PEAK);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v).toBeLessThanOrEqual(PEAK + 1e-9);
      last = v;
    }
    expect(dashRampSpeed(RAMP, RAMP, start, PEAK)).toBeCloseTo(PEAK, 6);
  });

  it('起步：从奔跑切冲刺是连续加速（起点 = 当前速度，而不是 0）', () => {
    const v = dashStartSpeed(MAX_VEL, 0, 1, 0, PEAK);
    expect(v).toBeCloseTo(MAX_VEL, 6);
    // 背向冲刺：没有惯性帮忙，从 0 起
    expect(dashStartSpeed(-MAX_VEL, 0, 1, 0, PEAK)).toBe(0);
    // 斜向：只取在冲刺方向上的投影
    expect(dashStartSpeed(MAX_VEL * 0.6, MAX_VEL * 0.8, 1, 0, PEAK)).toBeCloseTo(MAX_VEL * 0.6, 6);
    // 不会超过峰值
    expect(dashStartSpeed(PEAK * 3, 0, 1, 0, PEAK)).toBe(PEAK);
  });

  it('收尾：减速到常规上限，端点精确、单调下降、没有一帧急刹', () => {
    const q = P.dash.exitEaseExponent;
    expect(dashExitSpeed(0, EXIT, 690, MAX_VEL, q)).toBeCloseTo(690, 6);
    expect(dashExitSpeed(EXIT, EXIT, 690, MAX_VEL, q)).toBeCloseTo(MAX_VEL, 6);
    expect(dashExitSpeed(EXIT * 0.5, EXIT, 690, MAX_VEL, q)).toBeCloseTo(
      MAX_VEL + (690 - MAX_VEL) * Math.pow(0.5, q), 6);
    let last = Infinity;
    for (let t = 0; t <= EXIT; t += EXIT / 12) {
      const v = dashExitSpeed(t, EXIT, 690, MAX_VEL, q);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      last = v;
    }
  });

  it('单帧速度突变显著下降（顿挫感来源：一帧内的硬跳变）', () => {
    for (const start of [0, MAX_VEL]) {
      const before = simulateOld(start);
      const after = simulateNew(start);
      expect(after.maxJump).toBeLessThan(before.maxJump);
      // 起步那一帧本来就有跳变（0 → 峰值）；改造后至少砍掉两成。
      // 0.8 而不是更严：剩下的突变来自**收尾段**，强度由 `P.dash.exitBlendSec` 决定
      // （用户 2026-12-12 把 exitBlendSec 调成 0.05、峰值 920 → 常规上限 400，
      //  等于 3 帧内刹掉 520px/s）。想把这一下也磨平就调大 exitBlendSec，
      //  这里只保证「不会比硬跳变更差」。
      expect(after.maxJump).toBeLessThan(before.maxJump * 0.8);
    }
  });

  it('位移口径：不比硬跳变剖面更短，滑行距离不超过「峰值跑满收尾时长」', () => {
    // 平滑剖面不会比硬跳变剖面短；多出来的滑行不可能超过「峰值 × 收尾时长」这条
    // 参数推导的上界，再加一小段余量：ramp 段（≤ rampInSec 被窗口截到 motionSec）在
    // 稳态的 ease-out 平均开度是 2/3，恰好抵消 drag 的那点损耗需要 <1/3 峰值的余量。
    for (const start of [0, MAX_VEL]) {
      const before = simulateOld(start).dist;
      const after = simulateNew(start).dist;
      expect(after).toBeGreaterThanOrEqual(before);
      expect(after).toBeLessThan(before + PEAK * (EXIT + Math.min(P.dash.rampInSec, MOTION) * 0.35) + 1);
    }
  });

  it('无敌窗口不变：冲刺剖面没有拉长 dash.motionSec', () => {
    expect(P.dash.rampInSec).toBeGreaterThan(0);
    expect(P.dash.exitBlendSec).toBeGreaterThan(0);
    // 12-12 的 ramp=0.05 实验已撤销（rampInSec 恢复为 0.5）；GameScene 仍按
    // dashRampSec = min(rampInSec, motionSec) 截断，所以窗口内最多加速到 motionSec。
    expect(P.dash.motionSec).toBeGreaterThan(0);
    // GameScene 的伤害免疫只看 dashMotionTimer，且它仍被赋成 motionSec
    const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    expect(src).toMatch(/this\.dashMotionTimer = dashMotion;/);
    expect(src).toMatch(/if \(this\.dashMotionTimer > 0\) return;/);
  });

  it('GameScene 用的是同一套纯函数（没有第二份实现）', () => {
    const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    expect(src).toMatch(/dashRampSpeed\(/);
    expect(src).toMatch(/dashExitSpeed\(/);
    expect(src).toMatch(/dashStartSpeed\(/);
  });
});
