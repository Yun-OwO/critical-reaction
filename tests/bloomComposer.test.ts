/**
 * Bloom 参数解析测试（T05）。
 *
 * 这些断言针对的是三个真实回归点：
 *   - 三个质量档拿到完全相同的 Bloom 参数（设置形同虚设）；
 *   - 远近两档尺度参数相同，退化成「同一份模糊叠两次」；
 *   - 用户关闭 Bloom 后仍在叠加。
 */

import { describe, expect, it } from 'vitest';
import {
  BLOOM_TIERS,
  bloomCost,
  resolveBloomConfig,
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

  it('成本随档位单调递增', () => {
    const costs = TIERS.map(bloomCost);
    expect(costs[0]).toBeLessThan(costs[1]);
    expect(costs[1]).toBeLessThan(costs[2]);
  });
});

describe('T05 远近两档是不同的工作', () => {
  it('远层阈值高于近层（只让更亮的部分参与泛光）', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.threshold).toBeGreaterThan(BLOOM_TIERS[t].near.threshold);
    }
  });

  it('远层模糊半径大于近层', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.blurRadius).toBeGreaterThan(BLOOM_TIERS[t].near.blurRadius);
    }
  });

  it('远层混合量低于近层（铺得开，不能把整屏叠灰）', () => {
    for (const t of TIERS) {
      expect(BLOOM_TIERS[t].far.blendAmount).toBeLessThan(BLOOM_TIERS[t].near.blendAmount);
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

  it('应用顺序是先远后近（近层聚焦不被远层冲淡）', () => {
    const s = resolveBloomScales('high', true);
    expect(s[0].blurRadius).toBe(BLOOM_TIERS.high.far.blurRadius);
    expect(s[1].blurRadius).toBe(BLOOM_TIERS.high.near.blurRadius);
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

  it('非 WebGL → 不应用（与既有 attachGlowFor 门槛一致）', () => {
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

// 真实接线、设置开关和 chain 数由 worldPostFx.test.ts + 浏览器回归检查，
// 不再通过场景源码里出现某个函数名来声称“已接线”。
describe('T05 当前单链参数折中（不等于双尺度输出）', () => {
  it('关闭 Bloom 时返回 null（不挂链）', () => {
    expect(resolveBloomConfig('high', false)).toBeNull();
  });

  it('单层档直接返回近层参数', () => {
    expect(resolveBloomConfig('low', true)).toEqual(BLOOM_TIERS.low.near);
  });

  it('双层档合并为单条链：半径取远层、阈值取近层', () => {
    const c = resolveBloomConfig('high', true)!;
    expect(c.blurRadius).toBe(BLOOM_TIERS.high.far.blurRadius);
    expect(c.threshold).toBe(BLOOM_TIERS.high.near.threshold);
    // 层次被折进同一条链，而不是变成两条 pipeline
    expect(c.blurRadius).toBeGreaterThan(c.threshold * 0);
    expect(c.blendAmount).toBeGreaterThan(0);
  });

  it('单层档半径不应意外大于高档（防止合并逻辑写反）', () => {
    expect(resolveBloomConfig('low', true)!.blurRadius)
      .toBeLessThan(resolveBloomConfig('high', true)!.blurRadius);
  });

  it('混合后的混合量在远近两档之间', () => {
    for (const t of ['medium', 'high'] as QualityTier[]) {
      const c = resolveBloomConfig(t, true)!;
      const spec = BLOOM_TIERS[t];
      expect(c.blendAmount).toBeGreaterThanOrEqual(Math.min(spec.near.blendAmount, spec.far.blendAmount));
      expect(c.blendAmount).toBeLessThanOrEqual(Math.max(spec.near.blendAmount, spec.far.blendAmount));
    }
  });

  it('步数与品质取两者较大值（不因合并而降级）', () => {
    const c = resolveBloomConfig('high', true)!;
    const spec = BLOOM_TIERS.high;
    expect(c.blurSteps).toBe(Math.max(spec.near.blurSteps, spec.far.blurSteps));
    expect(c.blurQuality).toBe(Math.max(spec.near.blurQuality, spec.far.blurQuality));
  });

  it('返回一个配置对象（不是 pass / GPU 成本证据）', () => {
    const cfg = resolveBloomConfig('high', true);
    expect(cfg).not.toBeNull();
    expect(Array.isArray(cfg)).toBe(false);
  });
});
