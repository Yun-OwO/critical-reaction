import { describe, expect, it } from 'vitest';
import { ENTITY_GLOW_SCALE, PLAYER_GLOW_SCALE, entityGlow, playerGlow } from '../src/game/visual/glowBalance';
import { DEFAULT_HEX_HALO, DEFAULT_PLAYER_HEX_HALO } from '../src/game/visual/HexHalo';

describe('发光配平：玩家 −50%、其他实体 +50%', () => {
  it('两个乘数就是 ±50%', () => {
    expect(PLAYER_GLOW_SCALE).toBe(0.5);
    expect(ENTITY_GLOW_SCALE).toBe(1.5);
  });

  it('乘数作用于基础 α，且方向相反', () => {
    expect(playerGlow(0.12)).toBeCloseTo(0.06);
    expect(entityGlow(0.04)).toBeCloseTo(0.06);
    expect(playerGlow(1)).toBeLessThan(entityGlow(1));
  });

  it('玩家六边形光晕每层都减半', () => {
    expect(DEFAULT_PLAYER_HEX_HALO.layers).toHaveLength(DEFAULT_HEX_HALO.layers.length);
    DEFAULT_HEX_HALO.layers.forEach((layer, i) => {
      expect(DEFAULT_PLAYER_HEX_HALO.layers[i].alpha).toBeCloseTo(layer.alpha * 0.5, 6);
    });
  });
});
