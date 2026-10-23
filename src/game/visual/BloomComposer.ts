/**
 * Bloom / 泛光合成参数（全局升级执行规格 T05 / §E1）
 *
 * 全局只有一组基础参数（阈值 / 半径 / 混合量），三个「光影质量」档
 * **不**再按档位分化它们 —— 档位只决定模糊步数与采样品质，也就是
 * 全屏 pass 的主要成本项。这样设置里的质量选择仍然有实际效果，但画面
 * 的辉光形态在三个档位之间保持一致，不会出现「换了档像换了画风」。
 *
 * 参数解析结果是一条原生 Bloom 链，不声称任何双尺度合成。
 */

import type { VisualProfile } from './quality';

/** 单档 Bloom 参数（字段名与 Phaser.Actions.AddEffectBloom 一致）。 */
export interface BloomScale {
  /** 亮度阈值：只有高于它的像素参与辉光 */
  threshold: number;
  /** 模糊半径（像素） */
  blurRadius: number;
  /** 模糊采样步数 */
  blurSteps: number;
  /** 每次采样品质 0..4 */
  blurQuality: number;
  /** 混合量；>1 时叠加更「炸」 */
  blendAmount: number;
}

/**
 * 全局基础参数：三档共用，不随档位变化。
 *
 * 阈值 0.4 + 混合量 1.2 是**实机回调后的值**：此前用 0.2 / 2（「压低阈值
 * 让更多中高亮物体参与、整体更炸」）在真机上把大片中亮区域（雾、地面高光）
 * 一起推进 bloom，`base + 2·blur` 直接 clip 成纯白。现在只让真正的高亮
 * （辉光核、爆炸、霓虹描边）过阈值，混合量也收到 1.2 避免过冲。
 * 半径仍为 1：它只影响辉光的扩散范围，不是过曝的来源。
 */
export const BLOOM_BASE = {
  threshold: 0.4,
  blurRadius: 1,
  blendAmount: 1.2
} as const;

/** 每个档位对 Bloom 的定义：基础参数之上只覆盖步数与品质。 */
export interface BloomTierSpec extends BloomScale {
  /** 是否启用相机级 Bloom */
  enabled: boolean;
}

/** 档位标识集合，与 quality.ts 的 low/medium/high 一一对应。 */
export type QualityTier = 'low' | 'medium' | 'high';

/**
 * 档位定义。
 *
 * 三档的 threshold / blurRadius / blendAmount 完全一致（来自 BLOOM_BASE），
 * 只有 blurSteps / blurQuality 随档位递增 —— 这两项才是全屏 pass 的成本项。
 *
 * 步数是这条链唯一的钱袋子：Adreno 650 真机实测（1920×864 内部分辨率，
 * 同一场景、同一镜头、4s×2 次 rAF 自采样）——
 *   steps 4 / quality 1 → 49.1 fps（mean 20.3ms，p90 33ms）
 *   steps 3 / quality 1 → 约 53 fps
 *   steps 2 / quality 0 → 55.3 fps
 *   steps 1 / quality 0 → 56.3 fps
 *   Bloom 整条链关掉   → 58.5 fps
 * 也就是说 **低档从 3 步降到 1 步能换回约 3fps**，而 1 步与 3 步的差别
 * 只是辉光扩散半径 1px 还是 3px（内部分辨率下的像素，最终还要缩到
 * 873×393 的 CSS 尺寸，肉眼几乎分不出）。高档保留用户指定的满档 5 / 2。
 */
export const BLOOM_TIERS: Record<QualityTier, BloomTierSpec> = {
  low: { enabled: true, ...BLOOM_BASE, blurSteps: 1, blurQuality: 0 },
  medium: { enabled: true, ...BLOOM_BASE, blurSteps: 3, blurQuality: 1 },
  high: { enabled: true, ...BLOOM_BASE, blurSteps: 5, blurQuality: 2 }
};

/**
 * 解析出该档位实际应用的 Bloom 参数。
 *
 * @returns 传给 AddEffectBloom 的参数对象；未启用时返回 null
 */
export function resolveBloomConfig(
  tier: QualityTier,
  bloomEnabled: boolean
): BloomScale | null {
  const spec = BLOOM_TIERS[tier] ?? BLOOM_TIERS.medium;
  if (!bloomEnabled || !spec.enabled) return null;
  const { threshold, blurRadius, blurSteps, blurQuality, blendAmount } = spec;
  return { threshold, blurRadius, blurSteps, blurQuality, blendAmount };
}

/**
 * 档位是否应当被启用。
 *
 * 只看用户开关、后端、档位；物件是否使用独立 Glow 不是 Bloom 的前提。
 */
export function shouldApplyCameraBloom(
  tier: QualityTier,
  profile: Pick<VisualProfile, 'bloomEnabled' | 'glowLayers'>,
  userEnabled: boolean,
  isWebGL: boolean
): boolean {
  if (!userEnabled) return false;
  if (!isWebGL) return false;
  if (!profile.bloomEnabled) return false;
  return BLOOM_TIERS[tier]?.enabled ?? false;
}
