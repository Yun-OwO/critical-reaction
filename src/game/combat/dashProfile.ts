/**
 * 冲刺速度剖面（纯函数）：起步加速 + 收尾减速。
 *
 * ## 为什么要有这个模块
 *
 * 用户 2026-12-11：「让冲刺速度平滑变速，略微减少冲刺的顿挫感」。
 * 改造前的手感有两处硬跳变：
 *   1. **起步**：速度从当前值一步跳到峰值（静止时 0 → 1120，一帧 +1120）；
 *   2. **收尾**：`dashMotionTimer` 归零的那一帧，速度被 `Clamp` 从 ~690 硬夹回常规上限 506
 *      —— 这一下急刹正是「顿挫」最明显的来源。
 *
 * 现在起步在 `P.dash.rampInSec` 内用 ease-out 推到峰值，收尾在 `P.dash.exitBlendSec`
 * 内线性减到常规上限。位移口径刻意保持不变（离线积分对比：静止起跳 219px → 230px，
 * +5%；奔跑切入基本持平），无敌窗口仍严格等于 `motionSec`。
 *
 * 抽成纯函数是为了能单测「每帧速度突变」——浏览器里 headless 的 rAF 会被限到 10–20fps，
 * 根本分辨不出 45ms 的加速段，只有离线积分才看得清。
 */

/** 仅一段自然过期才抵扣等待时间；接二段时从第二次按下重新计满。 */
export function singleDashRecovery(cooldown: number, windowSec: number, rate: number): number {
  return Math.max(0, cooldown - windowSec * rate);
}

/** 起步加速段的速度：elapsed 在 [0, ramp] 内从 startSpeed 推到 peakSpeed（ease-out）。 */
export function dashRampSpeed(
  elapsedSec: number,
  rampSec: number,
  startSpeed: number,
  peakSpeed: number
): number {
  if (rampSec <= 0) return peakSpeed;
  const k = Math.min(1, Math.max(0, elapsedSec / rampSec));
  const ease = 1 - (1 - k) * (1 - k);
  return startSpeed + (peakSpeed - startSpeed) * ease;
}

/** 收尾减速段的速度：elapsed 在 [0, blend] 内从 fromSpeed 线性降到 maxSpeed。 */
export function dashExitSpeed(
  elapsedSec: number,
  blendSec: number,
  fromSpeed: number,
  maxSpeed: number,
  easeExponent = 1
): number {
  if (blendSec <= 0) return maxSpeed;
  const k = Math.min(1, Math.max(0, elapsedSec / blendSec));
  // 指数 >1：先快速「松油」再贴住常规上限，既没有单帧急刹，也不会多滑一段距离
  const q = Math.max(0.001, easeExponent);
  return maxSpeed + (fromSpeed - maxSpeed) * Math.pow(1 - k, q);
}

/**
 * 起步速度：当前速度在冲刺方向上的投影（沿冲刺方向跑时 = 当前速度，反向时为 0）。
 * 从奔跑切冲刺是连续加速，不是从 0 起跳；背向冲刺时没有「惯性帮忙」，仍从 0 起。
 */
export function dashStartSpeed(
  velocityX: number,
  velocityY: number,
  dirX: number,
  dirY: number,
  peakSpeed: number
): number {
  const speed = Math.hypot(velocityX, velocityY);
  if (speed <= 0) return 0;
  const along = (velocityX * dirX + velocityY * dirY) / speed;
  return Math.min(peakSpeed, Math.max(0, speed * Math.max(0, along)));
}
