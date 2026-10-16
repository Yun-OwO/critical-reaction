/**
 * Bloom 参数解析测试（T05 / E1）。
 *
 * 这些断言针对的是几个真实回归点：
 *   - 三个质量档拿到完全相同的 Bloom 参数（设置形同虚设）；
 *   - 远近两档尺度参数相同，退化成「同一份模糊叠两次」；
 *   - 远层阈值高于近层（共享缓冲结构下正好相反，远层就铺不开）；
 *   - 权重随画质档变化（画质档会变成亮度档）；
 *   - 用户关闭 Bloom 后仍在叠加。
 */

import { describe, expect, it } from 'vitest';
import {
  BLOOM_TIERS,
  GLOW_FAR_WEIGHT,
  GLOW_NEAR_WEIGHT,
  bloomCost,
  resolveBloomScales,
  shouldApplyCameraBloom,
  type QualityTier
} from '../src/game/visual/BloomComposer';

const TIERS: QualityTier[] = ['low', 'medium', 'high'];
const PROFILE = { bloomEnabled: true, glowLayers: 3 };

describe('T05 档位确实影响 Bloom', () => {
  it('三个档位的近层参数互不相同（此前是同一份写死值）', () => {
    const near = TIERS.map((t) => JSON.stringify(BLOOM_TIERS[t].near));
    expect(new Set(near).size).toBe(3);
  });

  it('档位越高，近层模糊半径越大', () => {
    expect(BLOOM_TIERS.low.near.blurRadius)
      .toBeLessThan(BLOOM_TIERS.medium.near.blurRadius);
    expect(BLOOM_TIERS.medium.near.blurRadius)
      .toBeLessThan(BLOOM_TIERS.high.near.blurRadius);
  });

  it('档位越高，模糊步数越多或持平（步数是主要成本项）', () => {
    for (let i = 1; i < TIERS.length; i += 1) {
      expect(BLOOM_TIERS[TIERS[i]].near.blurSteps)
        .toBeGreaterThanOrEqual(BLOOM_TIERS[TIERS[i - 1]].near.blurSteps);
    }
  });

  it('成本随档位单调递增（按缓冲面积折算，不是拍脑袋）', () => {
    const costs = TIERS.map(bloomCost);
    expect(costs[0]).toBeLessThan(costs[1]);
    expect(costs[1]).toBeLessThan(costs[2]);
  });
});

describe('T05 远近两档是不同的工作', () => {
  it('远层模糊半径大于近层', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.blurRadius).toBeGreaterThan(BLOOM_TIERS[t].near.blurRadius);
    }
  });

  it('远层阈值低于近层：共享缓冲下远层要吃进更多像素才铺得开', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.threshold).toBeLessThan(BLOOM_TIERS[t].near.threshold);
    }
  });

  it('远层采样品质不高于近层（远层是大头成本，细节不敏感）', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.blurQuality).toBeLessThanOrEqual(BLOOM_TIERS[t].near.blurQuality);
    }
  });
});

describe('T05 尺度列表解析', () => {
  it('性能档只有一层（远层被收掉以省一次全屏 pass）', () => {
    expect(resolveBloomScales('low', true)).toHaveLength(1);
  });

  it('均衡与精细档有两层', () => {
    expect(resolveBloomScales('medium', true)).toHaveLength(2);
    expect(resolveBloomScales('high', true)).toHaveLength(2);
  });

  it('缓冲尺寸固定为近 1/2、远 1/4（E1 INIT）', () => {
    for (const t of ['medium', 'high'] as QualityTier[]) {
      const s = resolveBloomScales(t, true);
      expect(s.find((p) => p.id === 'near')!.divisor).toBe(2);
      expect(s.find((p) => p.id === 'far')!.divisor).toBe(4);
    }
  });

  it('权重固定为近 0.35 / 远 0.65，且不随画质档变化', () => {
    for (const t of TIERS) {
      for (const p of resolveBloomScales(t, true)) {
        expect(p.blendAmount).toBeCloseTo(p.id === 'near' ? GLOW_NEAR_WEIGHT : GLOW_FAR_WEIGHT, 6);
      }
    }
  });

  it('用户关闭 Bloom → 零层', () => {
    for (const t of TIERS) {
      expect(resolveBloomScales(t, false)).toHaveLength(0);
    }
  });

  it('未知档位回退到均衡档而不是抛错', () => {
    expect(resolveBloomScales('nope' as QualityTier, true).length).toBeGreaterThan(0);
  });
});

describe('T05 启用门槛', () => {
  it('用户关闭 → 不应用', () => {
    expect(shouldApplyCameraBloom('high', PROFILE, false, true)).toBe(false);
  });

  it('非 WebGL → 不应用（CaptureFrame 与滤镜都是 WebGL 专属）', () => {
    expect(shouldApplyCameraBloom('high', PROFILE, true, false)).toBe(false);
  });

  it('独立物件 Glow 层数不是共享 Bloom 的前提（低档也保留画风）', () => {
    expect(shouldApplyCameraBloom('low', { bloomEnabled: true, glowLayers: 1 }, true, true)).toBe(true);
  });

  it('档位关闭 Bloom → 不应用', () => {
    expect(shouldApplyCameraBloom('high', { bloomEnabled: false, glowLayers: 3 }, true, true)).toBe(false);
  });

  it('正常条件 → 应用', () => {
    expect(shouldApplyCameraBloom('medium', PROFILE, true, true)).toBe(true);
  });
});