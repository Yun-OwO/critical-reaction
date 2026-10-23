/**
 * Bloom 参数解析测试（T05）。
 *
 * 新契约：三档共用同一组基础参数（阈值 / 半径 / 混合量），档位只影响
 * 模糊步数与采样品质。这些断言针对四个真实回归点：
 *   - 有人又把 threshold / blurRadius / blendAmount 按档位偷偷分化；
 *   - 档位不再影响任何参数（设置形同虚设）；
 *   - 高档不再是用户指定的满档 5 / 2；
 *   - 用户关闭 Bloom 后仍在叠加。
 */

import { describe, expect, it } from 'vitest';
import {
  BLOOM_BASE,
  BLOOM_TIERS,
  resolveBloomConfig,
  shouldApplyCameraBloom,
  type QualityTier
} from '../src/game/visual/BloomComposer';

const TIERS: QualityTier[] = ['low', 'medium', 'high'];
const PROFILE = { bloomEnabled: true, glowLayers: 3 };

describe('T05 三档共用全局基础参数', () => {
  it('阈值 / 半径 / 混合量在三个档位完全一致，且等于用户给定值', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].threshold).toBe(0.4);
      expect(BLOOM_TIERS[t].blurRadius).toBe(1);
      expect(BLOOM_TIERS[t].blendAmount).toBe(1.2);
    }
    expect(BLOOM_BASE).toEqual({ threshold: 0.4, blurRadius: 1, blendAmount: 1.2 });
  });
});

describe('T05 档位只影响步数与品质', () => {
  it('模糊步数随档位严格递增，高档为 5', () => {
    expect(BLOOM_TIERS.low.blurSteps).toBe(1);
    expect(BLOOM_TIERS.medium.blurSteps).toBe(3);
    expect(BLOOM_TIERS.high.blurSteps).toBe(5);
  });

  it('采样品质随档位严格递增，高档为 2', () => {
    expect(BLOOM_TIERS.low.blurQuality).toBe(0);
    expect(BLOOM_TIERS.medium.blurQuality).toBe(1);
    expect(BLOOM_TIERS.high.blurQuality).toBe(2);
  });

  it('三个档位的参数集互不相同（设置不是形同虚设）', () => {
    const serialized = TIERS.map((t) => JSON.stringify(BLOOM_TIERS[t]));
    expect(new Set(serialized).size).toBe(3);
  });
});

describe('T05 启用门槛', () => {
  it('用户关闭 → 不应用', () => {
    expect(shouldApplyCameraBloom('high', PROFILE, false, true)).toBe(false);
  });

  it('非 WebGL → 不应用（与既有 attachGlowFor 门槛一致）', () => {
    expect(shouldApplyCameraBloom('high', PROFILE, true, false)).toBe(false);
  });

  it('档位关闭 Bloom → 不应用', () => {
    expect(shouldApplyCameraBloom('high', { bloomEnabled: false, glowLayers: 3 }, true, true)).toBe(false);
  });

  it('正常条件 → 应用', () => {
    expect(shouldApplyCameraBloom('medium', PROFILE, true, true)).toBe(true);
  });

  it('独立物件 Glow 层数不是共享 Bloom 的前提（低档 glowLayers=1 仍应用）', () => {
    expect(shouldApplyCameraBloom('low', { bloomEnabled: true, glowLayers: 1 }, true, true)).toBe(true);
  });
});

// 真实接线、设置开关和 chain 数由 worldPostFx.test.ts + 浏览器回归检查，
// 不再通过场景源码里出现某个函数名来声称“已接线”。
describe('T05 参数解析', () => {
  it('关闭 Bloom 时返回 null（不挂链）', () => {
    for (const t of TIERS) {
      expect(resolveBloomConfig(t, false)).toBeNull();
    }
  });

  it('正常档返回完整对象，数值等于该档定义', () => {
    for (const t of TIERS) {
      const cfg = resolveBloomConfig(t, true)!;
      expect(cfg).not.toBeNull();
      expect(cfg).toEqual({
        threshold: BLOOM_TIERS[t].threshold,
        blurRadius: BLOOM_TIERS[t].blurRadius,
        blurSteps: BLOOM_TIERS[t].blurSteps,
        blurQuality: BLOOM_TIERS[t].blurQuality,
        blendAmount: BLOOM_TIERS[t].blendAmount
      });
    }
  });

  it('解析结果不带 enabled 等档位元数据（只含五个合成字段）', () => {
    expect(Object.keys(resolveBloomConfig('high', true)!).sort())
      .toEqual(['blendAmount', 'blurQuality', 'blurRadius', 'blurSteps', 'threshold']);
  });

  it('未知档位回退到均衡档而不是抛错', () => {
    expect(resolveBloomConfig('nope' as QualityTier, true))
      .toEqual(resolveBloomConfig('medium', true));
  });
});
