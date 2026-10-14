/**
 * Bloom 参数解析测试（T05）。
 *
 * 这些断言针对的是三个真实回归点：
 *   - 三个质量档拿到完全相同的 Bloom 参数（设置形同虚设）；
 *   - 远近两档尺度参数相同，退化成「同一份模糊叠两次」；
 *   - 用户关闭 Bloom 后仍在叠加。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BLOOM_TIERS,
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

  it('glowLayers 不足 → 不应用（避免半吊子发光）', () => {
    expect(shouldApplyCameraBloom('high', { bloomEnabled: true, glowLayers: 2 }, true, true)).toBe(false);
  });

  it('档位关闭 Bloom → 不应用', () => {
    expect(shouldApplyCameraBloom('high', { bloomEnabled: false, glowLayers: 3 }, true, true)).toBe(false);
  });

  it('正常条件 → 应用', () => {
    expect(shouldApplyCameraBloom('medium', PROFILE, true, true)).toBe(true);
  });
});

describe('T05 GameScene 已接线', () => {
  const game = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

  it('不再使用写死的单档 Bloom 参数', () => {
    expect(game, '应通过 resolveBloomScales 取参数').toMatch(/resolveBloomScales/);
    expect(game, '旧的写死组合已被替换').not.toMatch(/blurRadius:\s*6,\s*\n\s*blurSteps:\s*3/);
  });

  it('按解析出的尺度列表逐层应用，而不是只应用一次', () => {
    expect(game).toMatch(/for \(const scale of scales\)/);
    expect(game).toMatch(/AddEffectBloom\(this\.cameras\.main, scale\)/);
  });

  it('启用判定走统一门槛', () => {
    expect(game).toMatch(/shouldApplyCameraBloom/);
  });
});