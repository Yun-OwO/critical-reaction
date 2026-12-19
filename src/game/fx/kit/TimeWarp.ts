/**
 * 时间缩放组件（TimeWarp）——「子弹时间」。
 *
 * 契约：本组件**不碰 Phaser**，只维护「世界应该慢到几倍速」这一个数，
 * 以及它从当前值爬向目标值的斜坡。真正的应用（tween/anims/物理/sim dt）
 * 由 GameScene 每帧读取 `scale` / `playerScale` 落到各个子系统上。
 * 这样做的好处：斜坡数学可单测，且「谁被减速」在调用点一眼可见。
 *
 * 两种模式：
 *  - hold()   按住期间持续慢放（松开 release() 恢复）。为「技能/按键长按」预留。
 *  - burst()  定时慢放：先按 rampInMs 压到 scale，保持 holdMs，再按 rampOutMs 弹回。
 *             切态（氧化↔还原）用的是这一种 —— 一次「时间打了个嗝」。
 *
 * 玩家豁免：
 *  - `includePlayer` 默认 **false**（世界慢、玩家不慢）；此时 `playerScale === 1`，
 *    调用点据此不给玩家的加速度/最大速度/拖拽做任何补偿。
 *  - `includePlayer: true` 时 `playerScale === scale`，玩家一起慢（切态慢放用这个）。
 *  - 换算依据：位置由速度积分、速度由加速度积分，所以「位移减半」=
 *    加速度 ×s²、最大速度 ×s、拖拽 ×s²。调用点按 `playerScale` 计算。
 *
 * 数值纪律：`scale` 恒在 [MIN_TIME_SCALE, 1]；`update()` 用真实毫秒（墙钟），
 * 因此慢放不会让慢放自己的斜坡也变慢（否则永远回不到 1）。
 */

/** 最小缩放（0.05 = 二十分之一速），防止配置错误把世界冻死。 */
import { P } from '../../../config/params';

export const MIN_TIME_SCALE = P.fx.minTimeScale;

export interface TimeWarpBurstOptions {
  /** 保持期间的世界速度倍率（默认 0.28）。 */
  scale?: number;
  /** 保持在低倍速的时长（真实毫秒，默认 200）。 */
  holdMs?: number;
  /** 压到低倍速所用的真实毫秒（默认 60）。 */
  rampInMs?: number;
  /** 弹回 1 倍速所用的真实毫秒（默认 260）。 */
  rampOutMs?: number;
  /** 玩家是否一起慢（默认 false = 玩家豁免）。 */
  includePlayer?: boolean;
}

export type TimeWarpMode = 'idle' | 'hold' | 'burst';

function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(MIN_TIME_SCALE, value));
}

/** 平滑斜坡（smoothstep），让压入/弹回都不像线性电机。 */
function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export class TimeWarp {
  private current = 1;
  private target = 1;
  private modeValue: TimeWarpMode = 'idle';
  /** burst 模式的保持计时（真实毫秒）。 */
  private holdLeftMs = 0;
  /** 当前斜坡：起点倍率 / 已用真实毫秒 / 总时长。 */
  private rampFrom = 1;
  private rampElapsed = 0;
  private rampMs = 260;
  private rampInMs = 60;
  private rampOutMs = 260;
  /** true = 玩家豁免（默认）。 */
  private exempt = true;

  /** 当前世界速度倍率（1 = 正常）。 */
  get scale(): number {
    return this.current;
  }

  /** 玩家速度倍率：豁免时恒为 1，否则跟随 `scale`。 */
  get playerScale(): number {
    return this.exempt ? 1 : this.current;
  }

  /** 玩家是否被一起慢放。 */
  get includePlayer(): boolean {
    return !this.exempt;
  }

  get mode(): TimeWarpMode {
    return this.modeValue;
  }

  /** 是否正在慢放（含斜坡途中）。 */
  get active(): boolean {
    return this.current < 0.999 || this.target < 0.999;
  }

  /**
   * 按住式慢放（松开时调用 `release()`）。
   * @param scale 保持的世界速度倍率
   * @param includePlayer 玩家是否一起慢（默认 false = 豁免）
   * @param rampMs 压入所用真实毫秒
   */
  hold(scale = 0.3, includePlayer = false, rampMs = 120): void {
    this.exempt = !includePlayer;
    this.modeValue = 'hold';
    this.holdLeftMs = 0;
    this.rampTo(clampScale(scale), Math.max(16, rampMs));
  }

  /** 松开按住式慢放；burst 不受影响（它自带计时）。 */
  release(): void {
    if (this.modeValue !== 'hold') return;
    this.modeValue = 'idle';
    this.rampTo(1, this.rampOutMs);
  }

  /** 定时慢放：压入 → 保持 → 弹回。重复调用以最后一次为准。 */
  burst(options: TimeWarpBurstOptions = {}): void {
    this.rampInMs = Math.max(16, options.rampInMs ?? 60);
    this.rampOutMs = Math.max(16, options.rampOutMs ?? 260);
    this.holdLeftMs = Math.max(0, options.holdMs ?? 200);
    this.exempt = !(options.includePlayer ?? false);
    this.modeValue = 'burst';
    this.rampTo(clampScale(options.scale ?? 0.28), this.rampInMs);
  }

  /** 立刻回到 1 倍速（换房/重开/暂停）。 */
  reset(): void {
    this.current = 1;
    this.target = 1;
    this.rampFrom = 1;
    this.rampElapsed = 0;
    this.rampMs = 16;
    this.modeValue = 'idle';
    this.holdLeftMs = 0;
    this.exempt = true;
  }

  /**
   * 每帧推进（传**真实**毫秒，不要传被缩放后的 dt）。
   * 返回当前倍率，省得调用点再读一次 getter。
   */
  update(realMs: number): number {
    const ms = Number.isFinite(realMs) && realMs > 0 ? realMs : 0;

    if (this.modeValue === 'burst') {
      // 保持计时**只在压入完成后**才开始走：否则 holdMs 会被压入段吃掉一部分，
      // 调用点写「0.3s 慢放」实际只有 0.24s（rampIn + hold − rampIn + rampOut）。
      // 用户 2026-12-12 明确要「第二段冲刺 0.3s 慢放」，语义必须是
      // 压入 rampIn + 保持 holdMs + 弹回 rampOut 的总和。
      if (this.current !== this.target) {
        // 还在压入（或正在弹回）：保持计时冻结
      } else if (this.holdLeftMs > 0) {
        this.holdLeftMs = Math.max(0, this.holdLeftMs - ms);
      } else if (this.target !== 1) {
        // 保持结束：开始弹回。
        this.rampTo(1, this.rampOutMs);
      }
    }

    if (this.current !== this.target) {
      this.rampElapsed += ms;
      if (this.rampMs <= 16 || this.rampElapsed >= this.rampMs) {
        this.current = this.target;
      } else {
        const t = smooth(this.rampElapsed / this.rampMs);
        this.current = this.rampFrom + (this.target - this.rampFrom) * t;
      }
    }

    if (this.current === this.target && this.modeValue === 'burst' && this.target === 1) {
      this.modeValue = 'idle';
    }
    return this.current;
  }

  private rampTo(next: number, rampMs: number): void {
    this.rampMs = Math.max(16, rampMs);
    if (next === this.target) return;
    this.rampFrom = this.current;
    this.rampElapsed = 0;
    this.target = next;
  }
}
