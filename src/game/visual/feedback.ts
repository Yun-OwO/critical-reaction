/**
 * 手感与反馈分层（Game Feel / Juice）
 *
 * 设计依据（见《开发参考与最佳实践》扩展条目）：
 *   - 命中定格 40–80ms（Dead Cells / Nuclear Throne 标定区间）
 *   - 输入缓冲 80–150ms（Celeste / 格斗游戏标准），让"早一点点按"也生效
 *   - 屏震采用层级制而非"越响越好"：若每个事件都满强度重触发，反馈会互相淹没
 *   - 挤压拉伸取自迪士尼动画十二原则的 squash & stretch
 *
 * 本模块不依赖 Phaser，纯数据与纯函数，便于单测。
 */

/** 反馈等级：等级越高，反馈越强。routine 事件必须保持克制，否则重击不再有对比。 */
import { P } from '../../config/params';

export type FeedbackTier =
  | 'light'
  | 'normal'
  | 'elite'
  | 'kill'
  | 'bossHit'
  | 'playerHurt'
  | 'meltdown';

export interface FeedbackSpec {
  /** 命中定格（秒） */
  hitStop: number;
  /** 屏震时长（秒，调用侧会再按既有约定换算） */
  shakeDuration: number;
  /**
   * 屏震强度。单位与 GameScene.cameraShake 的 intensity 参数一致
   * （内部再乘 4 转成 Phaser 的视口比例），因此这里的数量级必须与既有调用点对齐：
   * 普通命中约 1e-3，玩家受伤约 6e-3。
   */
  shakeIntensity: number;
  /** 镜头缩放冲击倍数（1 = 不缩放） */
  zoomFactor: number;
  /** 缩放冲击时长（毫秒） */
  zoomDuration: number;
}

/**
 * 反馈分级表（所有数值已按既有手感标定）。
 *
 * 关键约束是**层级**：普通命中必须比击杀安静得多，否则每个事件都拉满，
 * 玩家的神经系统会停止读取任何反馈（常见的"过度 juice"失败模式）。
 * 调整手感只改这张表，避免数值散落到各个调用点。
 */
export const FEEDBACK: Record<FeedbackTier, FeedbackSpec> = {
  // 轻击：定格 50ms，不晃屏，连打时是"节奏"而不是"噪音"
  light: { hitStop: 0.05, shakeDuration: 0, shakeIntensity: 0, zoomFactor: 1, zoomDuration: 0 },
  // 普通命中：轻击同档，保持克制
  normal: { hitStop: 0.05, shakeDuration: 60, shakeIntensity: 0.0009, zoomFactor: 1, zoomDuration: 0 },
  // 精英怪命中（重击档）：定格 160ms
  elite: { hitStop: 0.16, shakeDuration: 130, shakeIntensity: 0.0042, zoomFactor: 1.018, zoomDuration: 160 },
  // 击杀（重击档）：定格略长 + 缩放冲击（"我确实干掉了它"）
  kill: { hitStop: 0.16, shakeDuration: 110, shakeIntensity: 0.0032, zoomFactor: 1.014, zoomDuration: 140 },
  // Boss 受击（重击档）
  bossHit: { hitStop: 0.16, shakeDuration: 150, shakeIntensity: 0.0052, zoomFactor: 1.02, zoomDuration: 180 },
  // 玩家受伤：定格与重击同档，屏震幅度收敛——受伤很频繁，幅度过大画面无法辨认
  playerHurt: { hitStop: 0.16, shakeDuration: 150, shakeIntensity: 0.0062, zoomFactor: 1.028, zoomDuration: 220 },
  // 熔毁 / 终局事件：屏震按上限 150ms 收敛
  meltdown: { hitStop: 0.16, shakeDuration: 150, shakeIntensity: 0.01, zoomFactor: 1.045, zoomDuration: 300 }
};

/** 输入缓冲窗口（秒）：按下的攻击/冲刺在此窗口内一旦可用就立即执行。 */
export const ATTACK_BUFFER_SEC = P.feedback.attackBufferSec;
export const DASH_BUFFER_SEC = P.feedback.dashBufferSec;

/**
 * 命中定格时长只由「这一次是不是重击」决定，与是否击杀无关：
 * 普通攻击 0.05s、重击（特殊攻击）0.16s。
 * 纯电子体系下普攻几乎每击都击杀，若沿用击杀档的 0.16 会让普攻读作长停顿、
 * 而特殊攻击反而没有额外停顿（m16738 / m16811）。
 */
export const LIGHT_HIT_STOP = P.feedback.lightHitStopSec;
export const HEAVY_HIT_STOP = P.feedback.heavyHitStopSec;

/**
 * 屏震治理器。
 *
 * 解决的问题：原实现每次调用都以 force=true 重触发相机震动，
 * 于是连续小命中会不断把大爆炸的震感"洗掉"，表现为又吵又无力。
 * 治理规则：更强或已结束的冲击可以覆盖；更弱的冲击不打断正在进行的强震，只小幅续期。
 */
export class ShakeGovernor {
  private remaining = 0;
  private magnitude = 0;

  /** 请求一次屏震；返回 null 表示本次不重新触发（应沿用在进行的强震）。 */
  public request(duration: number, magnitude: number): { duration: number; magnitude: number } | null {
    if (magnitude <= 0 || duration <= 0) return null;
    if (magnitude >= this.magnitude || this.remaining <= 0) {
      this.magnitude = magnitude;
      this.remaining = duration;
      return { duration, magnitude };
    }
    // 弱冲击：只延长一点，不重置强度
    this.remaining = Math.max(this.remaining, duration * 0.5);
    return null;
  }

  /** 每帧推进（dt 秒）。 */
  public tick(dt: number): void {
    if (this.remaining <= 0) return;
    this.remaining -= dt;
    if (this.remaining <= 0) {
      this.remaining = 0;
      this.magnitude = 0;
    }
  }

  /** 当前生效的屏震强度（0 表示无震动）。 */
  public get currentMagnitude(): number {
    return this.remaining > 0 ? this.magnitude : 0;
  }
}

/**
 * 挤压拉伸曲线：elapsed ∈ [0,total] 时返回缩放系数。
 * t=0 与 t=total 均回到 1，中间达到最大形变 —— 用于攻击、冲刺、受击的"重量感"。
 */
export function squashCurve(elapsed: number, total: number, strength = 0.12): { x: number; y: number } {
  if (total <= 0) return { x: 1, y: 1 };
  const t = Math.max(0, Math.min(1, elapsed / total));
  const amount = Math.sin(Math.PI * t) * strength;
  return { x: 1 + amount, y: 1 - amount };
}

/** 拉伸（冲刺方向上的拉长）：与挤压相反，用于冲刺与投射物。 */
export function stretchCurve(elapsed: number, total: number, strength = 0.14): { x: number; y: number } {
  const squash = squashCurve(elapsed, total, strength);
  return { x: squash.y, y: squash.x };
}

/**
 * 音高抖动：连续同一种命中音会显得机械，加入 ±spread 的随机音高更接近商业动作游戏。
 * rng 可注入以保证单测确定性。
 */
export function pitchJitter(base: number, rng: () => number = Math.random, spread = 0.06): number {
  return base * (1 + (rng() * 2 - 1) * spread);
}

/** 反馈等级由"目标是否为精英/Boss"推导，保证调用侧一致。 */
export function hitTierFor(isBoss: boolean, isElite: boolean): FeedbackTier {
  if (isBoss) return 'bossHit';
  if (isElite) return 'elite';
  return 'normal';
}
/** 攻击动作相位：前摇 → 命中定格 → 收招 → 闲置。 */
export type AttackPhase = 'windup' | 'strike' | 'freeze' | 'recover' | 'idle';

/** 相位判定结果；t 为相位内归一化进度 ∈ [0,1]。 */
export interface PhaseResult {
  phase: AttackPhase;
  t: number;
}

/**
 * 三段式动作结构：把「前摇总时长 / 剩余前摇 / 命中定格 / 收招」折算成相位与相位内进度。
 *
 * windup 段与 GameScene 原有的 `Clamp((total - remaining) / total, 0, 1)` 数值等价，
 * 因此可直接替换该处的裸公式而不改变预警圈收束曲线。
 * remaining 耗尽（过冲量 = -remaining）后依次进入 freeze → recover → idle；
 * 所有入参按非负归一，NaN 视为 0，保证调用侧拿到确定结果而不是 NaN 传播。
 */
export function resolveAttackPhase(
  totalSec: number,
  remainingSec: number,
  hitStopSec: number,
  recoverSec = 0.12
): PhaseResult {
  const total = Number.isFinite(totalSec) ? Math.max(0, totalSec) : 0;
  if (total <= 0) return { phase: 'idle', t: 0 };
  const remaining = Number.isFinite(remainingSec) ? Math.max(0, remainingSec) : 0;
  if (remaining > 0) return { phase: 'windup', t: Math.min(1, (total - remaining) / total) };
  // remaining 已耗尽；过冲量决定落在 freeze 还是更后面的段
  const hitStop = Number.isFinite(hitStopSec) ? Math.max(0, hitStopSec) : 0;
  const recover = Number.isFinite(recoverSec) ? Math.max(0, recoverSec) : 0;
  const over = Number.isFinite(remainingSec) ? -remainingSec : hitStop + recover;
  if (over < hitStop) return { phase: 'freeze', t: hitStop > 0 ? over / hitStop : 1 };
  if (over < hitStop + recover) return { phase: 'recover', t: recover > 0 ? (over - hitStop) / recover : 1 };
  return { phase: 'idle', t: 1 };
}
