/**
 * Bloom / 泛光合成参数（全局升级执行规格 T05 / §E1）
 *
 * 现状问题：`GameScene` 里 Bloom 参数是写死的单档
 * （threshold 0.3 / blurRadius 6 / blurSteps 3 / blendAmount 0.35），
 * 三个「光影质量」档拿到的是**完全相同**的参数——也就是说设置里的
 * 质量选择对 Bloom 毫无作用。
 *
 * 这里把参数解析成纯函数：按档位给出**两档尺度**（近层紧致 / 远层弥散），
 * 低端档自动收掉远层与模糊步数，高端档才拉满。渲染侧只负责把结果
 * 交给 Phaser，不在这里做渲染决策。
 *
 * 为什么不叠加三层以上：每多一层就是一次全屏 render target 往返，
 * 而本作是 2.5D 精灵场景，全屏 pass 的边际观感收益递减极快、成本却是线性涨。
 */

import type { VisualProfile } from './quality';

/** 单档 Bloom 尺度参数（字段名与 Phaser.Actions.AddEffectBloom 一致）。 */
export interface BloomScale {
  /** 亮度阈值：只有高于它的像素参与辉光 */
  threshold: number;
  /** 模糊半径（像素） */
  blurRadius: number;
  /** 模糊采样步数 */
  blurSteps: number;
  /** 每次采样品质 0..4 */
  blurQuality: number;
  /** 混合量 0..1 */
  blendAmount: number;
}

/** 尺度标识。 */
export type BloomScaleId = 'near' | 'far';

/** 每个档位对 Bloom 的定义。 */
export interface BloomTierSpec {
  /** 是否启用相机级 Bloom */
  enabled: boolean;
  /** 启用几档尺度（1=只有近层；2=近层+远层） */
  scales: number;
  near: BloomScale;
  far: BloomScale;
}

/**
 * 档位定义。
 *
 * 三个关键取舍：
 * 1. **近层阈值更低、模糊更小** —— 负责灯芯「亮起来」的那一圈；
 *    **远层阈值更高、模糊更大** —— 负责「泛」出去的环境辉光。
 *    两层各司其职，不是同一份模糊叠两次。
 * 2. **远层 blendAmount 低于近层** —— 远层铺得开，叠多了整屏发灰。
 * 3. **模糊步数随档位下降** —— 这是全屏 pass 的主要成本项，
 *    比降 blurRadius 更划算（步数少 → 采样少 → 直接省 pass 时间）。
 */
export const BLOOM_TIERS: Record<'low' | 'medium' | 'high', BloomTierSpec> = {
  low: {
    enabled: true,
    scales: 1,
    near: { threshold: 0.34, blurRadius: 4, blurSteps: 2, blurQuality: 0, blendAmount: 0.3 },
    far: { threshold: 0.44, blurRadius: 8, blurSteps: 2, blurQuality: 0, blendAmount: 0.16 }
  },
  medium: {
    enabled: true,
    scales: 2,
    near: { threshold: 0.32, blurRadius: 6, blurSteps: 3, blurQuality: 1, blendAmount: 0.36 },
    far: { threshold: 0.42, blurRadius: 14, blurSteps: 3, blurQuality: 1, blendAmount: 0.22 }
  },
  high: {
    enabled: true,
    scales: 2,
    near: { threshold: 0.3, blurRadius: 8, blurSteps: 4, blurQuality: 2, blendAmount: 0.4 },
    far: { threshold: 0.4, blurRadius: 20, blurSteps: 4, blurQuality: 2, blendAmount: 0.28 }
  }
};

/** 档位标识集合，与 quality.ts 的 low/medium/high 一一对应。 */
export type QualityTier = keyof typeof BLOOM_TIERS;

/**
 * 解析出应当实际应用的尺度列表（按应用顺序：先远后近）。
 *
 * 先远后近是有意的：远层先铺底，近层后叠加。若反过来，近层的紧致光
 * 会被远层的弥散冲淡，灯芯反而失去「聚焦」。
 */
export function resolveBloomScales(
  tier: QualityTier,
  bloomEnabled: boolean
): BloomScale[] {
  const spec = BLOOM_TIERS[tier] ?? BLOOM_TIERS.medium;
  if (!bloomEnabled || !spec.enabled) return [];
  const out: BloomScale[] = [];
  if (spec.scales >= 2) out.push(spec.far);
  out.push(spec.near);
  return out;
}

/**
 * Bloom 的相对成本估计（仅用于排序与自检，不是帧时间预测）。
 *
 * 成本 ≈ 尺度数 × 模糊步数 × (模糊半径)^1.5 —— 半径的影响是超线性的，
 * 因为大半径 pass 会触及更多缓存行。这个估计只用来断言「高档确实更贵」。
 */
export function bloomCost(tier: QualityTier): number {
  const spec = BLOOM_TIERS[tier];
  let total = 0;
  for (const s of resolveBloomScales(tier, true)) {
    total += s.blurSteps * Math.pow(s.blurRadius, 1.5);
  }
  void spec;
  return total;
}

/**
 * 档位是否应当被启用。
 *
 * 除了档位与用户开关，还要求 WebGL 与 `glowLayers >= 3` —— 与既有
 * `attachGlowFor` 的门槛保持一致，避免出现「相机有 Bloom 但物件没有」的
 * 半吊子状态（那看起来像画面糊了，而不是发光）。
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
  if (profile.glowLayers < 3) return false;
  return BLOOM_TIERS[tier]?.enabled ?? false;
}