/**
 * 打击震动：**只用于命中确认**，且用波形序列表达打击质感。
 *
 * ## 为什么删掉其余震动（用户 2026-10-30 指令）
 *
 * 原实现把震动当成「万能反馈」：每次点击屏幕预热 15ms、挥砍、开炮、拾取祝福、
 * 用水池、击杀、受击各震一次。真机上表现为「一直在震」，反而让真正的命中
 * 反馈失去区分度 —— 震动一旦变成背景噪声，就不再是打击感。
 *
 * 现在只保留**玩家造成伤害并确认命中**的三处（近战结算 / 弹体命中 / 激光命中），
 * 其余一律移除（开火、拾取、交互、受击、击杀的附加段）。
 *
 * ## 为什么用序列而不是单段
 *
 * 单段长震动听起来像「嗡一下」，没有起音。真实打击的触感是
 * 「一下硬起音 + 极短衰减 + 可能跟一个小回弹」，对应到波形就是
 * 2–4 段的震动/停顿交替。这里按轻重分三档：
 *
 * - `light`（弹体/激光单次命中）：一段短促硬起音，几乎无尾巴 —— 高频事件不能拖泥带水；
 * - `heavy`（近战结算，一次可能命中多目标）：两段 + 短回弹，起音稍长、重心更实；
 * - `crit`（暴击）：三段递增，最后一段明显更长，读作「额外一层被打穿」。
 *
 * ## 为什么需要最小间隔
 *
 * 连发弹幕一秒能命中十几次，逐次震动会把马达按在「连续震动」状态（体感是麻，不是爽）。
 * 所以按档位有冷却：轻击 45ms、重击 90ms、暴击 160ms。
 * 冷却只在**同档或降档**之间生效 —— 轻击冷却中仍允许重击/暴击穿过，
 * 否则一次连续命中的最后一击（往往是最重的）会被压掉。
 */

export type HapticInput = number | number[];

/** 打击震动档位。 */
export type HapticStrikeKind = 'light' | 'heavy' | 'crit';

/**
 * 波形与冷却表。
 * timings 是「震动/停顿/震动…」交替的毫秒数（与 navigator.vibrate 同语义）；
 * amplitudes 是每段的相对强度 0–255（仅原生桥支持，浏览器会忽略）。
 */
const STRIKES: Record<HapticStrikeKind, { timings: number[]; amplitudes: number[]; cooldownMs: number }> = {
  // 短促硬起音：12ms 满强度，立即收
  light: { timings: [12], amplitudes: [170], cooldownMs: 45 },
  // 硬起音 + 极短回落 + 收尾小回弹
  heavy: { timings: [16, 10, 22], amplitudes: [235, 0, 120], cooldownMs: 90 },
  // 三段递增：读作「打穿了」
  crit: { timings: [14, 8, 18, 8, 30], amplitudes: [200, 0, 240, 0, 255], cooldownMs: 160 }
};

/** 档位优先级：高优先级可穿透低档位的冷却。 */
const RANK: Record<HapticStrikeKind, number> = { light: 0, heavy: 1, crit: 2 };

// Android Chrome 的 navigator.vibrate 需要用户手势（user activation）上下文。
// Phaser 回调在内部事件循环（rAF preupdate）中派发，已脱离原生手势上下文，震动会被静默忽略。
// APK（Capacitor）内走原生 Vibrator 桥（NativeHapticsPlugin，无手势限制）；
// 浏览器内维持原策略：调用失败时暂存 pattern，待下次原生手势时由 flushHaptic 补发。
interface NativeBridge {
  Plugins?: {
    NativeHaptics?: {
      vibrate(options: { pattern: HapticInput; amplitudes?: number[] }): Promise<unknown>;
    };
  };
}

function nativeVibrate(pattern: HapticInput, amplitudes?: number[]): boolean {
  const bridge = (window as unknown as { Capacitor?: NativeBridge }).Capacitor;
  const plugin = bridge?.Plugins?.NativeHaptics;
  if (!plugin) return false;
  // 原生 Vibrator 无手势限制，直接发；失败不降级（避免双震动/重复补发）
  void plugin.vibrate({ pattern, amplitudes }).catch(() => { /* noop */ });
  return true;
}

let pending: HapticInput | null = null;

/** 最近一次**被接受**的震动时间与档位（用性能时间轴，不依赖场景时钟）。 */
let lastAt = -Infinity;
let lastKind: HapticStrikeKind | null = null;

function now(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

/**
 * 触发一次打击震动。
 *
 * 判定顺序：
 * 1. `force` 或 `crit` —— 直接放行。暴击是全场最重的反馈，必须每次都到位，
 *    被轻击的冷却压掉会让「打穿一层」的爽点消失；
 * 2. 档位**升级**（light → heavy/crit）—— 直接放行。一次连续命中的最后一击
 *    往往最重，不该被前面的轻击压掉；
 * 3. 档位**同级或降级** —— 受冷却限制。同级用本档冷却；
 *    降级用**上一次高档的冷却**（刚放过重击就不该马上再补一记轻震，
 *    那会把重击的轮廓糊掉）。
 *
 * @param kind 档位；默认 `light`
 * @param force 跳过冷却（用于「确定命中且必须给反馈」的场景）
 * @returns 是否真的发出（冷却中返回 false，便于测试与诊断）
 */
export function hapticStrike(kind: HapticStrikeKind = 'light', force = false): boolean {
  const spec = STRIKES[kind];
  const t = now();
  if (!force && kind !== 'crit' && lastKind !== null) {
    if (RANK[kind] > RANK[lastKind]) {
      // 升级放行
    } else {
      const gate = RANK[kind] === RANK[lastKind] ? spec.cooldownMs : STRIKES[lastKind].cooldownMs;
      if (t - lastAt < gate) return false;
    }
  }
  lastAt = t;
  lastKind = kind;
  if (nativeVibrate(spec.timings, spec.amplitudes)) return true;
  try {
    if (navigator.vibrate) {
      if (navigator.vibrate(spec.timings) === false) {
        pending = spec.timings;
      }
    }
  } catch { /* noop */ }
  return true;
}

/** 在原生用户手势回调中调用：补发暂存的震动，并借此刷新激活状态 */
export function flushHaptic(): void {
  if (pending == null) return;
  const pattern = pending;
  pending = null;
  try { navigator.vibrate(pattern); } catch { /* noop */ }
}

/** 仅测试用：清空冷却状态。 */
export function resetHapticState(): void {
  lastAt = -Infinity;
  lastKind = null;
}
