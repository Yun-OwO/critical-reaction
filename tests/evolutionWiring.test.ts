/**
 * 进化属性接线对账（T14）。
 *
 * 背景：规格 H1.1 要求「属性必须能被看见也能被打到」。审计发现三个属性
 * **在 UI/浮字里存在，但从未进入真实判定**：
 *   - hpMult：只参与 refreshEvolutionStats 的前后比较，从未乘进 chargeCapacity；
 *   - critMult：GameScene 内零引用，是彻底的死属性；
 *   - 且 applyGearEffects() 早于 refreshEvolutionStats() 执行，
 *     即便把 hpMult 乘进去，读到的仍是 NEUTRAL(1.0)，修复会是空操作。
 *
 * 这些断言锁死「四属性都真的进战斗」，防止再次退化成只显示不生效。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NEUTRAL_EVOLUTION_STATS, computeEvolutionStats } from '../src/game/data/evolution';

const ROOT = resolve(__dirname, '..');
const src = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

describe('T14 四个进化属性都进入战斗', () => {
  it('电荷容量真的乘进 evolutionStats.hpMult', () => {
    expect(src, 'chargeCapacity 必须应用 evolutionStats.hpMult').toMatch(
      /chargeCapacity\s*=.*evolutionStats\.hpMult/
    );
  });

  it('damageMult 进入伤害结算', () => {
    expect(src).toMatch(/electronState\.damageMult\s*\*\s*this\.evolutionStats\.damageMult/);
  });

  it('heatMult 进入升温计算', () => {
    expect(src).toMatch(/this\.weaponMods\.heatMult\s*\*\s*this\.evolutionStats\.heatMult/);
  });

  it('critRateBonus 进入暴击判定', () => {
    expect(src).toMatch(/this\.evolutionStats\.critRateBonus/);
  });

  it('critMult 被引用（不再是死属性）', () => {
    expect(src, 'critMult 必须在战斗中生效').toMatch(/this\.evolutionStats\.critMult/);
  });

  it('结算顺序：进化统计先于装备/遗物效果', () => {
    // applyGearEffects 要读 evolutionStats.hpMult，统计必须先算好
    const idxRefresh = src.indexOf('this.refreshEvolutionStats()');
    const idxGear = src.indexOf('this.applyGearEffects()');
    const idxRelic = src.indexOf('this.applyRelicEffects()');
    expect(idxRefresh).toBeGreaterThan(-1);
    expect(idxGear).toBeGreaterThan(-1);
    expect(idxRefresh, 'refreshEvolutionStats 必须在 applyGearEffects 之前').toBeLessThan(idxGear);
    expect(idxRefresh, 'refreshEvolutionStats 必须在 applyRelicEffects 之前').toBeLessThan(idxRelic);
  });
});

describe('T14 空槽不改变任何属性', () => {
  it('空槽是全恒等，不应意外乘进战斗', () => {
    const empty = computeEvolutionStats([null, null, null]);
    expect(empty).toEqual(NEUTRAL_EVOLUTION_STATS);
    expect(empty.damageMult).toBe(1);
    expect(empty.hpMult).toBe(1);
    expect(empty.heatMult).toBe(1);
    expect(empty.critMult).toBe(1);
    expect(empty.critRateBonus).toBe(0);
  });
});

describe('T14 满槽确实产生非平凡修正', () => {
  it('三槽同色时四个属性都偏离恒等', () => {
    const full = computeEvolutionStats(['D01', 'D01', 'D01']);
    expect(full.filledSlots).toBe(3);
    expect(full.damageMult).toBeGreaterThan(1);
    expect(full.hpMult).toBeGreaterThan(1);
    expect(full.critMult).toBeGreaterThan(1);
    expect(full.critRateBonus).toBeGreaterThan(0);
  });

  it('混合色同样让 hpMult 与 critMult 生效（非单色特例）', () => {
    const mixed = computeEvolutionStats(['D01', 'D05', 'D06']);
    expect(mixed.filledSlots).toBe(3);
    expect(mixed.hpMult).not.toBe(1);
    expect(mixed.critMult).not.toBe(1);
  });
});