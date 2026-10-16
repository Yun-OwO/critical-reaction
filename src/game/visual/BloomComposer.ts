import type { VisualProfile } from './quality';

/**
 * Bloom / 泛光参数（全局升级执行规格 T05 / §E1）
 *
 * 旧实现在相机滤镜栈上挂一条 `AddEffectBloom`：单尺度、整屏串行，
 * 灯芯周围与整屏环境辉光被迫共用同一半径与阈值——调大就糊、調小就「亮不起来」。
 * 现在改为**共享源 + 近/远两条独立尺度**（`GlowComposer` 负责搭建），
 * 本模块只负责「档位 → 参数」这一层纯函数，便于单测。
 */

/** 单档 Bloom 尺度参数（字段名与 Phaser 的 Threshold / Blur 控制器一致）。 */
export interface BloomScale {
  /** 亮度阈值下沿：低于它的像素不参与辉光 */
  threshold: number;
  /** 模糊半径（该尺度**缓冲**的像素） */
  blurRadius: number;
  /** 模糊步数（每步两个方向 = 两个 pass） */
  blurSteps: number;
  /** 每次采样品质 0..2 */
  blurQuality: number;
}

/** 尺度标识。 */
export type BloomScaleId = 'near' | 'far';

/** 一条可直接交给 GlowComposer 的尺度计划。 */
export interface BloomScalePlan extends BloomScale {
  id: BloomScaleId;
  /** 缓冲相对主画面的缩小倍数：2 = 1/2（近），4 = 1/4（远）。 */
  divisor: 2 | 4;
  /** 合成权重（0..1，ADD 到原图）。 */
  blendAmount: number;
}

/** 每个档位对 Bloom 的定义。 */
export interface BloomTierSpec {
  /** 该档是否启用共享辉光 */
  enabled: boolean;
  /** 启用几档尺度（1=只有近层；2=近层+远层） */
  scales: number;
  near: BloomScale;
  far: BloomScale;
}

/**
 * E1 INIT 固定的两个常数：**不随画质档变化**。
 *
 * - 缓冲尺寸：近 1/2、远 1/4。
 * - 合成权重：近 0.35、远 0.65——远层负责铺开的大范围泛光，权重大；
 *   近层只负责灯芯聚焦，权重小。
 *
 * 画质档只允许改半径/步数/采样品质。若让权重也随档变化，
 * 「画质档」就变成了「亮度档」，用户在低画质下会同时看到更糊和更暗。
 */
export const GLOW_NEAR_DIVISOR = 2 as const;
export const GLOW_FAR_DIVISOR = 4 as const;
export const GLOW_NEAR_WEIGHT = 0.35;
export const GLOW_FAR_WEIGHT = 0.65;

/**
 * 档位定义。
 *
 * 三个关键取舍：
 * 1. **近层半径小、远层半径大** —— 近层负责灯芯「亮起来」的那一圈，
 *    远层负责「泛」出去的环境辉光。两层各司其职，不是同一份模糊叠两次。
 * 2. **远层采样品质更低** —— 远层铺得开，对边缘细节不敏感；
 *    实测远层才是成本大头（1/4 缓冲却因为半径大而比 1/2 的近层更贵）。
 * 3. **模糊步数随档位下降** —— 这是全屏 pass 的主要成本项，
 *    比降 blurRadius 更划算（步数少 → 采样少 → 直接省 pass 时间）。
 *
 * 注意阈值是**为双尺度重新定的**（远层低于近层）：
 * 共享缓冲 + 独立 ADD 的结构下，远层要吃进更多像素才铺得开；
 * 旧单链时代那套「远层阈值更高」正好相反。
 */
export const BLOOM_TIERS: Record<'low' | 'medium' | 'high', BloomTierSpec> = {
  low: {
    enabled: true,
    scales: 1,
    near: { threshold: 0.34, blurRadius: 4, blurSteps: 1, blurQuality: 0 },
    far: { threshold: 0.24, blurRadius: 8, blurSteps: 1, blurQuality: 0 }
  },
  medium: {
    enabled: true,
    scales: 2,
    near: { threshold: 0.34, blurRadius: 6, blurSteps: 2, blurQuality: 1 },
    far: { threshold: 0.24, blurRadius: 10, blurSteps: 2, blurQuality: 0 }
  },
  high: {
    enabled: true,
    scales: 2,
    near: { threshold: 0.34, blurRadius: 8, blurSteps: 3, blurQuality: 2 },
    far: { threshold: 0.24, blurRadius: 14, blurSteps: 2, blurQuality: 1 }
  }
};

/** 档位标识集合，与 quality.ts 的 low/medium/high 一一对应。 */
export type QualityTier = keyof typeof BLOOM_TIERS;

/**
 * 解析出应当实际应用的尺度计划。
 *
 * 返回顺序固定为**远后近**（先铺底、再聚焦），但两条链都从同一张
 * 共享抓帧纹理出发、互相独立合成，顺序只影响绘制次序。
 */
export function resolveBloomScales(
  tier: QualityTier,
  bloomEnabled: boolean
): BloomScalePlan[] {
  const spec = BLOOM_TIERS[tier] ?? BLOOM_TIERS.medium;
  if (!bloomEnabled || !spec.enabled) return [];
  const plans: BloomScalePlan[] = [
    { ...spec.near, id: 'near', divisor: GLOW_NEAR_DIVISOR, blendAmount: GLOW_NEAR_WEIGHT }
  ];
  if (spec.scales >= 2) {
    plans.push({ ...spec.far, id: 'far', divisor: GLOW_FAR_DIVISOR, blendAmount: GLOW_FAR_WEIGHT });
  }
  return plans;
}

/**
 * Bloom 的相对成本估计（仅用于排序与自检，不是帧时间预测）。
 *
 * 成本 ≈ Σ 尺度缓冲面积 × 步数 × 品质因子 —— 面积按 1/divisor² 计。
 * 这个估计只用来断言「高档确实更贵」。
 */
export function bloomCost(tier: QualityTier): number {
  const spec = BLOOM_TIERS[tier];
  void spec;
  let total = 0;
  for (const p of resolveBloomScales(tier, true)) {
    total += (1 / (p.divisor * p.divisor)) * p.blurSteps * (p.blurQuality + 1);
  }
  return total;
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