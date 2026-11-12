/**
 * 表现组件的数值配方（纯函数，不引用 Phaser，可单测）。
 *
 * 组件只负责「怎么画」，这里负责「画多大、多久、几颗」。
 * 把数值从组件里抽出来的理由与 `feedback.ts` 一致：
 *  - 同一套档位（G0..G3）要在所有事件里保持一致，不能让每个调用点各调各的；
 *  - 档位预算（`TIER_BUDGETS`）是硬上限，必须在**发射前**钳制，不能等渲染时再说；
 *  - 纯函数可以直接断言数值，避免「源码里出现过 0.23」这种无效测试。
 */

import { TIER_BUDGETS } from '../../visual/renderProfile';
import type { VisualTier } from '../../visual/visualEvent';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 一次性辉光（闪光圆/命中白闪）的渲染参数。 */
export interface GlintSpec {
  /** 半径（px，已按档位包围直径钳制）。 */
  radius: number;
  /** 起始不透明度。 */
  alpha: number;
  /** 结束缩放（1 = 不放大）。 */
  scaleTo: number;
  /** 动画时长（ms）。 */
  durationMs: number;
  /** 渲染深度。 */
  depth: number;
  /** 墙钟兜底 TTL（动画时长 + 余量）。 */
  ttlMs: number;
}

/**
 * 生成一次性辉光参数。
 *
 * `viewMin` 传视口短边（CSS px），用于把半径限制在该档位的包围直径预算内。
 * 这是「大范围特效不能糊满屏幕」的可执行约束，而不是美术口号。
 */
export function glintSpec(
  tier: VisualTier,
  baseRadius: number,
  viewMin = 720,
  intensity = 1
): GlintSpec {
  const budget = TIER_BUDGETS[tier];
  const spanLimit = Math.max(8, budget.spanRatio * Math.max(1, viewMin));
  const radius = Math.max(8, Math.min(baseRadius, spanLimit));
  const strength = Math.max(0.25, clamp01(intensity));
  // 峰值时长是档位定义的「最亮的那一段」，整体动画取其 1.6–2.4 倍收尾。
  const durationMs = Math.max(90, Math.round(budget.peakSeconds * 1000 * (1.6 + 0.8 * strength)));
  return {
    radius,
    alpha: 0.32 + 0.3 * strength,
    scaleTo: 1.25 + 0.35 * strength,
    durationMs,
    depth: 6,
    ttlMs: durationMs + 200
  };
}

/** 把请求的粒子数钳到档位预算内（预算收紧时宁少不超）。 */
export function scaleBurstCount(count: number, tier: VisualTier, intensity = 1): number {
  const budget = TIER_BUDGETS[tier].particles;
  const requested = Math.max(1, Math.round(count * Math.max(0.25, clamp01(intensity))));
  return Math.max(1, Math.min(requested, budget));
}

/** 档位对应的动画时长（ms）：G0 最短、G3 最长。 */
export function tierDurationMs(tier: VisualTier): number {
  return Math.round(TIER_BUDGETS[tier].peakSeconds * 1000 * 2);
}

/**
 * 飞行粒子队列的时间表。
 *
 * 返回 `count` 个粒子各自的延迟与时长；最后一个粒子的延迟是
 * `(count-1) * staggerMs`。纯函数便于断言「顺序/数量/总时长」，
 * 也让「同一股电子流」的节奏在电子转移、吸取、注入三处保持一致。
 */
export function flySchedule(
  count: number,
  durationMs: number,
  staggerMs: number
): Array<{ delayMs: number; durationMs: number }> {
  const n = Math.max(0, Math.floor(count));
  const dur = Math.max(16, Math.round(durationMs));
  const gap = Math.max(0, Math.round(staggerMs));
  const out: Array<{ delayMs: number; durationMs: number }> = [];
  for (let i = 0; i < n; i += 1) out.push({ delayMs: i * gap, durationMs: dur });
  return out;
}

/**
 * 拖尾生成间隔（ms）。
 *
 * 只做两件事：**速度门槛**（不达 `minSpeed` 返回 0 = 不生成）与**下限**。
 * 刻意不做「越快越密」：改造前原地写的固定 45ms 是配好的手感值，
 * 组件化顺手改节奏 = 悄悄改手感，不属于本次解耦的范围。
 */
export function trailIntervalMs(baseMs: number, speed: number, minSpeed: number): number {
  if (!(speed > minSpeed)) return 0;
  return Math.max(24, Math.round(baseMs));
}

/** 事件强度 → 备用缩放（越强越大，但不超过 1.6 倍）。 */
export function intensityScale(intensity: number): number {
  return 0.8 + 0.8 * clamp01(intensity);
}
