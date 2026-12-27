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
import { P } from '../../../config/params';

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

/** fx-glow 帧边长（px）：白热核/亮线直径折算缩放时用它做分母（见 BootScene.createFxTextures）。 */
const glowFramePx = 24;

/**
 * 光束轴上距离目标最近的接触点（纯几何，不碰判定）：
 * 把 `(targetX, targetY)` 投影到从 `(originX, originY)` 出发、方向 `(dirX, dirY)`、
 * 长度 `maxLength` 的射线段上。激光命中特效画在光束表面而不是敌人中心，
 * 玩家才能看出「光束烧在这一段」，而不是敌人自己冒火。
 */
export function beamContactPoint(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  maxLength: number,
  targetX: number,
  targetY: number
): { x: number; y: number; t: number } {
  const len = Math.hypot(dirX, dirY);
  const ux = len > 1e-6 ? dirX / len : 1;
  const uy = len > 1e-6 ? dirY / len : 0;
  const reach = Number.isFinite(maxLength) && maxLength > 0 ? maxLength : 0;
  const raw = (targetX - originX) * ux + (targetY - originY) * uy;
  const t = Math.max(0, Math.min(reach, Number.isFinite(raw) ? raw : 0));
  return { x: originX + ux * t, y: originY + uy * t, t };
}

/** 定向光丝火花扇配方（速度直接以 px/s 给出，不再经 `size×speed` 复合倍率换算）。 */
export interface SparkFanSpec {
  count: number;
  spread: number;
  speedMin: number;
  speedMax: number;
  drag: number;
  sizeMin: number;
  sizeMax: number;
  taper: number;
  lifeMin: number;
  lifeMax: number;
  gravity: number;
  whiteChance: number;
  squashX: number;
}

function sparkFanFrom(c: {
  sparkCount: number; sparkSpread: number; sparkSpeedMin: number; sparkSpeedMax: number;
  sparkDrag: number; sparkSizeMin: number; sparkSizeMax: number; sparkTaper: number;
  sparkLifeMin: number; sparkLifeMax: number; sparkGravity: number;
  sparkWhiteChance: number; sparkSquashX: number;
}): SparkFanSpec {
  return {
    count: c.sparkCount,
    spread: c.sparkSpread,
    speedMin: c.sparkSpeedMin,
    speedMax: c.sparkSpeedMax,
    drag: c.sparkDrag,
    sizeMin: c.sparkSizeMin,
    sizeMax: c.sparkSizeMax,
    taper: c.sparkTaper,
    lifeMin: c.sparkLifeMin,
    lifeMax: c.sparkLifeMax,
    gravity: c.sparkGravity,
    whiteChance: c.sparkWhiteChance,
    squashX: c.sparkSquashX
  };
}

/** 近战劈砍命中的完整粒子配方（尺寸/颗数已按轻/重击分档）。 */
export interface SlashHitSpec {
  spark: SparkFanSpec;
  crossSx: number;
  crossS0: number;
  crossS1: number;
  crossLife: number;
  ringFrom: number;
  ringTo: number;
  ringLife: number;
  coreS0: number;
  coreLife: number;
  /** 额外交叉斜刃亮线的旋转角（相对 angle 的偏移，rad）与起始缩放；普攻为空、重击两笔。 */
  flareOffsets: number[];
  flareS0: number;
  /** 既有切割亮线（白芯 + 彩晕）的原始手调参数，原样保留不削弱。 */
  coreLineSx: number;
  coreLineS0: number;
  coreLineS1: number;
  haloLineSx: number;
  haloLineS0: number;
  haloLineS1: number;
  lineLife: number;
}

export function slashHitSpec(heavy = false): SlashHitSpec {
  const c = P.fx.weaponHit.slash;
  const k = heavy ? c.heavyScale : 1;
  const spark = sparkFanFrom(c);
  return {
    spark: {
      ...spark,
      count: Math.round(spark.count * (heavy ? 1.2 : 1)),
      speedMin: spark.speedMin * k,
      speedMax: spark.speedMax * k,
      sizeMin: spark.sizeMin * k,
      sizeMax: spark.sizeMax * k
    },
    crossSx: c.crossSx,
    crossS0: c.crossS0 * k,
    crossS1: c.crossS1 * k,
    crossLife: c.crossLife,
    ringFrom: c.ringFrom * k,
    ringTo: c.ringTo * k,
    ringLife: c.ringLife,
    coreS0: (c.coreDiameter * k) / glowFramePx,
    coreLife: c.coreLife,
    flareOffsets: heavy ? [-c.heavyFlareOffset, c.heavyFlareOffset] : [],
    flareS0: c.heavyFlareS0 * k,
    coreLineSx: 0.125,
    coreLineS0: 3,
    coreLineS1: 3.5,
    haloLineSx: 0.24,
    haloLineS0: 2.7,
    haloLineS1: 3.2,
    lineLife: 0.15
  };
}

/** 弹体命中的粒子配方；`intensity` 经 min/max 钳制后同时缩放尺寸与颗数。 */
export interface BulletHitSpec {
  scale: number;
  spark: SparkFanSpec;
  ringFrom: number;
  ringTo: number;
  ringLife: number;
  alongSx: number;
  alongS0: number;
  crossSx: number;
  crossS0: number;
  crossLife: number;
  coreS0: number;
  coreLife: number;
}

export function bulletHitSpec(intensity = P.fx.weaponHit.bullet.primaryIntensity): BulletHitSpec {
  const c = P.fx.weaponHit.bullet;
  const finite = Number.isFinite(intensity) ? intensity : c.primaryIntensity;
  const k = Math.max(c.minIntensity, Math.min(c.maxIntensity, finite));
  const spark = sparkFanFrom(c);
  return {
    scale: k,
    spark: {
      ...spark,
      count: Math.max(1, Math.round(spark.count * k)),
      sizeMin: spark.sizeMin * k,
      sizeMax: spark.sizeMax * k
    },
    ringFrom: c.ringFrom * k,
    ringTo: c.ringTo * k,
    ringLife: c.ringLife,
    alongSx: c.alongSx,
    alongS0: c.alongS0 * k,
    crossSx: c.crossSx,
    crossS0: c.crossS0 * k,
    crossLife: c.crossLife,
    coreS0: (c.coreDiameter * k) / glowFramePx,
    coreLife: c.coreLife
  };
}

/** 激光灼烧接触点的小束反馈配方（低频触发，低量短促）。 */
export interface BeamHitSpec {
  spark: SparkFanSpec;
  ringFrom: number;
  ringTo: number;
  ringLife: number;
  coreS0: number;
  coreLife: number;
}

export function beamHitSpec(): BeamHitSpec {
  const c = P.fx.weaponHit.beam;
  return {
    spark: sparkFanFrom(c),
    ringFrom: c.ringFrom,
    ringTo: c.ringTo,
    ringLife: c.ringLife,
    coreS0: c.coreDiameter / glowFramePx,
    coreLife: c.coreLife
  };
}
