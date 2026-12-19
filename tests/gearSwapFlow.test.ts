/**
 * #55 局内装备拖放：换装 → 结算的端到端流程（纯状态，不含 Phaser）。
 *
 * 单测 gear.test.ts 验证每个纯函数的边界；这里验证它们串起来之后
 * 「属性来源仍然正确」——替换、卸下、死亡/撤离结算用的是同一批装备实例。
 */
import { describe, expect, it } from 'vitest';
import {
  defaultLoadout,
  emptyWornGear,
  settleRunGear,
  unwearToCarried,
  wearFromCarried,
  wornGearFromLoadout
} from '../src/game/data/gear';
import type { RunGearItem } from '../src/game/data/gear';

describe('局内换装流程', () => {
  it('开局穿戴 → 拾取并替换 → 旧装回携带格，source 不变', () => {
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    let worn = wornGearFromLoadout(loadout);
    const oldArmor = worn.armor;
    expect(oldArmor?.source).toBe('loadout');

    let carried: RunGearItem[] = [
      { id: 'armor-tungsten', source: 'loot' },
      { id: 'bag-canvas', source: 'loot' }
    ];
    const wear = wearFromCarried(worn, carried, 0, 'armor');
    expect(wear.ok).toBe(true);
    worn = wear.worn;
    carried = wear.carried;

    expect(worn.armor?.id).toBe('armor-tungsten');
    expect(carried.map((i) => i.id)).toEqual(['bag-canvas', 'armor-plate']);
    expect(carried[1]).toEqual(oldArmor);
  });

  it('卸下后死亡：loadout 来源在携带格仍扣仓库，loot 全丢，互不顶替', () => {
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const warehouse = { 'armor-plate': 1 };
    let worn = wornGearFromLoadout(loadout);
    const carried: RunGearItem[] = [{ id: 'armor-tungsten', source: 'loot' }];

    const wear = wearFromCarried(worn, carried, 0, 'armor');
    worn = wear.worn;
    const unwear = unwearToCarried(worn, wear.carried, 'armor', 4);
    expect(unwear.ok).toBe(true);

    const res = settleRunGear(warehouse, loadout, unwear.worn, unwear.carried, { outcome: 'death' });
    // 穿戴过的 loot 丢了，但不会替 loadout 来源「挡刀」：仓库那件照扣
    expect(res.warehouse).toEqual({});
    expect(res.lost.sort()).toEqual(['armor-plate', 'armor-tungsten']);
    expect(res.loadout.armor).toBeNull();
  });

  it('撤离：穿戴中的 loot 同步为下局 loadout，携带 loot 入仓，loadout 来源不重复入库', () => {
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const warehouse = { 'armor-plate': 1 };
    let worn = wornGearFromLoadout(loadout);
    const carried: RunGearItem[] = [
      { id: 'core-platinum', source: 'loot' },
      { id: 'bag-canvas', source: 'loot' }
    ];

    const wear = wearFromCarried(worn, carried, 0, 'core');
    expect(wear.ok).toBe(true);
    worn = wear.worn;

    const res = settleRunGear(warehouse, loadout, worn, wear.carried, { outcome: 'extraction' });
    expect(res.loadout).toEqual({ armor: 'armor-plate', core: 'core-platinum', bag: null, boots: null });
    expect(res.warehouse).toEqual({ 'armor-plate': 1, 'core-platinum': 1, 'bag-canvas': 1 });
    expect(res.banked.sort()).toEqual(['bag-canvas', 'core-platinum']);
  });

  it('隐藏关保护：穿戴中的 loot 入库，替换掉的 loadout 来源仍按死亡扣仓库', () => {
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const warehouse = { 'armor-plate': 1 };
    let worn = wornGearFromLoadout(loadout);
    const carried: RunGearItem[] = [{ id: 'armor-tungsten', source: 'loot' }];
    const wear = wearFromCarried(worn, carried, 0, 'armor');
    worn = wear.worn;

    const res = settleRunGear(warehouse, loadout, worn, wear.carried, { outcome: 'death', protectLoot: true });
    expect(res.banked).toEqual(['armor-tungsten']);
    expect(res.lost).toEqual(['armor-plate']);
    expect(res.warehouse).toEqual({ 'armor-tungsten': 1 });
    expect(res.loadout.armor).toBeNull();
  });

  it('空槽开局：worn 全空、撤离后 loadout 全空且无入库', () => {
    const worn = wornGearFromLoadout(defaultLoadout());
    expect(worn).toEqual(emptyWornGear());
    const res = settleRunGear({}, defaultLoadout(), worn, [], { outcome: 'extraction' });
    expect(res.loadout).toEqual(defaultLoadout());
    expect(res.warehouse).toEqual({});
    expect(res.banked).toEqual([]);
  });
});
