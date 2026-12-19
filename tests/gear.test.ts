import { describe, expect, it } from 'vitest';
import {
  CARRIED_GEAR_CAPACITY,
  GEAR_SLOTS,
  aggregateGearEffects,
  defaultLoadout,
  emptyWornGear,
  gears,
  gearsForSlot,
  getGear,
  hasCarriedGearRoom,
  loadoutGearIds,
  normalizeLoadout,
  normalizeWarehouse,
  pickGearDrop,
  purchaseGear,
  settleRunGear,
  toggleEquipGear,
  unwearToCarried,
  validateGear,
  warehouseCount,
  wearFromCarried,
  wornGearFromLoadout,
  wornGearIds
} from '../src/game/data/gear';
import type { GearSource, RunGearItem, WornGear } from '../src/game/data/gear';

describe('装备系统：数据自检', () => {
  it('4 个槽位均有装备，价格随稀有度递增', () => {
    expect(validateGear()).toEqual([]);
    for (const slot of GEAR_SLOTS) {
      expect(gearsForSlot(slot).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('装备 id 唯一', () => {
    const ids = gears.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('局外经济：用样本购买装备', () => {
  it('样本足够时扣款并入仓库', () => {
    const res = purchaseGear({}, 20, 'armor-plate');
    expect(res.ok).toBe(true);
    expect(res.samples).toBe(10);
    expect(res.warehouse['armor-plate']).toBe(1);
  });

  it('样本不足时原样返回，不产生任何变更', () => {
    const res = purchaseGear({}, 3, 'armor-plate');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('insufficient');
    expect(res.samples).toBe(3);
    expect(res.warehouse).toEqual({});
  });

  it('未知装备不扣款', () => {
    const res = purchaseGear({}, 999, 'nope');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('unknown');
    expect(res.samples).toBe(999);
  });

  it('重复购买累加数量，不覆盖', () => {
    let warehouse = {};
    let samples = 100;
    for (let i = 0; i < 3; i += 1) {
      const res = purchaseGear(warehouse, samples, 'boots-grip');
      warehouse = res.warehouse;
      samples = res.samples;
    }
    expect(warehouseCount(warehouse)).toBe(3);
    expect(samples).toBe(100 - (getGear('boots-grip')?.price ?? 0) * 3);
  });
});

describe('携带槽：装备 / 卸下', () => {
  it('仓库有货才能装备，槽位不匹配则忽略', () => {
    const warehouse = { 'boots-grip': 1 };
    let loadout = defaultLoadout();
    loadout = toggleEquipGear(loadout, warehouse, 'boots', 'boots-grip');
    expect(loadout.boots).toBe('boots-grip');
    // 槽位不匹配（靴子塞进护甲槽）
    const wrong = toggleEquipGear(loadout, warehouse, 'armor', 'boots-grip');
    expect(wrong.armor).toBeNull();
  });

  it('仓库为空时无法装备', () => {
    const loadout = toggleEquipGear(defaultLoadout(), {}, 'boots', 'boots-grip');
    expect(loadout.boots).toBeNull();
  });

  it('再次选择同一件即卸下', () => {
    const warehouse = { 'boots-grip': 1 };
    let loadout = toggleEquipGear(defaultLoadout(), warehouse, 'boots', 'boots-grip');
    loadout = toggleEquipGear(loadout, warehouse, 'boots', 'boots-grip');
    expect(loadout.boots).toBeNull();
  });

  it('loadoutGearIds 只返回已装备项，且按槽位顺序', () => {
    const warehouse = { 'boots-grip': 1, 'armor-plate': 2, 'core-platinum': 1 };
    let loadout = defaultLoadout();
    loadout = toggleEquipGear(loadout, warehouse, 'boots', 'boots-grip');
    loadout = toggleEquipGear(loadout, warehouse, 'core', 'core-platinum');
    loadout = toggleEquipGear(loadout, warehouse, 'armor', 'armor-plate');
    expect(loadoutGearIds(loadout)).toEqual(['armor-plate', 'core-platinum', 'boots-grip']);
  });
});

/** 本局装备实例；结算只按 source 区分来源。 */
function runItem(id: string, source: GearSource): RunGearItem {
  return { id, source };
}

function wornOf(entries: Partial<Record<keyof WornGear, RunGearItem>>): WornGear {
  return { ...emptyWornGear(), ...entries };
}

describe('局内换装：纯函数替换', () => {
  it('携带格对应装备穿上，被替换的旧装退回携带格并保留 source', () => {
    const oldArmor = runItem('armor-plate', 'loadout');
    const newArmor = runItem('armor-tungsten', 'loot');
    const res = wearFromCarried(wornOf({ armor: oldArmor }), [newArmor], 0, 'armor');
    expect(res.ok).toBe(true);
    expect(res.worn.armor).toEqual(newArmor);
    expect(res.carried).toEqual([oldArmor]);
    // 局内实物身份不变：source 原样保留，结算按它扣来源
    expect(res.carried[0].source).toBe('loadout');
  });

  it('槽位不匹配拒绝，双方状态保持不变', () => {
    const boots = runItem('boots-grip', 'loot');
    const res = wearFromCarried(wornOf({}), [boots], 0, 'armor');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('slot-mismatch');
    expect(res.worn).toEqual(wornOf({}));
    expect(res.carried).toEqual([boots]);
  });

  it('背包满时卸下拒绝，物品保持穿戴状态', () => {
    const armor = runItem('armor-plate', 'loadout');
    const full = [runItem('boots-grip', 'loot')];
    const res = unwearToCarried(wornOf({ armor }), full, 'armor', 1);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('bag-full');
    expect(res.worn.armor).toEqual(armor);
    expect(res.carried).toEqual(full);
  });

  it('背包未满时卸下到携带格末尾', () => {
    const armor = runItem('armor-plate', 'loadout');
    const res = unwearToCarried(wornOf({ armor }), [], 'armor', 2);
    expect(res.ok).toBe(true);
    expect(res.worn.armor).toBeNull();
    expect(res.carried).toEqual([armor]);
  });

  it('开局从持久 loadout 生成 source=loadout 的穿戴项，可聚合 id', () => {
    const loadout = { ...defaultLoadout(), armor: 'armor-plate', boots: 'boots-grip' };
    const worn = wornGearFromLoadout(loadout);
    expect(worn.armor?.source).toBe('loadout');
    expect(worn.boots?.id).toBe('boots-grip');
    expect(worn.core).toBeNull();
    expect(wornGearIds(worn)).toEqual(['armor-plate', 'boots-grip']);
  });
});

describe('死亡结算：按 source 扣来源，loot 丢失', () => {
  it('穿戴中的 loadout 装备各扣 1 件，扣空后下局 loadout 卸下', () => {
    const warehouse = { 'armor-plate': 1, 'boots-grip': 2 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate', boots: 'boots-grip' };
    const res = settleRunGear(warehouse, loadout, wornGearFromLoadout(loadout), [], { outcome: 'death' });
    expect(res.warehouse['armor-plate']).toBeUndefined();
    expect(res.warehouse['boots-grip']).toBe(1);
    expect(res.loadout.armor).toBeNull();
    // 仓库还有存货，携带槽保持
    expect(res.loadout.boots).toBe('boots-grip');
    expect(res.lost.sort()).toEqual(['armor-plate', 'boots-grip']);
    expect(res.banked).toEqual([]);
  });

  it('未出击的仓库库存不受死亡影响（永久资产）', () => {
    const res = settleRunGear({ 'core-iridium': 4 }, defaultLoadout(), emptyWornGear(), [], { outcome: 'death' });
    expect(res.warehouse['core-iridium']).toBe(4);
    expect(res.lost).toEqual([]);
  });

  it('已替换进携带格的 loadout 装备仍按来源扣仓库；loot 无论穿戴或携带都丢失', () => {
    const warehouse = { 'armor-plate': 1, 'boots-grip': 1 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate', boots: 'boots-grip' };
    const worn = wornOf({
      armor: runItem('armor-tungsten', 'loot'),
      core: runItem('core-platinum', 'loot')
    });
    const carried = [runItem('armor-plate', 'loadout'), runItem('boots-grip', 'loadout'), runItem('bag-canvas', 'loot')];
    const res = settleRunGear(warehouse, loadout, worn, carried, { outcome: 'death' });
    expect(res.warehouse).toEqual({});
    expect(res.loadout.armor).toBeNull();
    expect(res.loadout.boots).toBeNull();
    expect(res.lost.sort()).toEqual(['armor-plate', 'armor-tungsten', 'bag-canvas', 'boots-grip', 'core-platinum']);
    expect(res.banked).toEqual([]);
  });

  it('隐藏关保护把 loot 全部入库（含穿戴中），loadout 来源照常扣仓库', () => {
    const warehouse = { 'armor-plate': 1 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const worn = wornOf({ armor: runItem('armor-plate', 'loadout'), core: runItem('core-platinum', 'loot') });
    const carried = [runItem('bag-canvas', 'loot')];
    const res = settleRunGear(warehouse, loadout, worn, carried, { outcome: 'death', protectLoot: true });
    expect(res.warehouse).toEqual({ 'core-platinum': 1, 'bag-canvas': 1 });
    expect(res.banked.sort()).toEqual(['bag-canvas', 'core-platinum']);
    expect(res.lost).toEqual(['armor-plate']);
    expect(res.loadout.armor).toBeNull();
  });

  it('事件卖掉的 loadout 装备：死亡结算补扣仓库，且不会重复扣', () => {
    const warehouse = { 'armor-plate': 1 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const disposed = [runItem('armor-plate', 'loadout')];
    const res = settleRunGear(warehouse, loadout, emptyWornGear(), [], { outcome: 'death', disposed });
    expect(res.warehouse).toEqual({});
    expect(res.lost).toEqual(['armor-plate']);
    expect(res.banked).toEqual([]);
    expect(res.loadout.armor).toBeNull();
  });

  it('事件卖掉的 loot 装备：隐藏关保护也不入库（已不在本局库存）', () => {
    const warehouse = { 'boots-grip': 1 };
    const worn = wornOf({ core: runItem('core-platinum', 'loot') });
    const disposed = [runItem('bag-canvas', 'loot')];
    const res = settleRunGear(warehouse, defaultLoadout(), worn, [], {
      outcome: 'death',
      protectLoot: true,
      disposed
    });
    expect(res.warehouse).toEqual({ 'boots-grip': 1, 'core-platinum': 1 });
    expect(res.banked).toEqual(['core-platinum']);
    expect(res.lost).toEqual([]);
  });
});

describe('撤离结算：按来源入库并同步下局 loadout', () => {
  it('穿戴 loot 入仓并写为该槽下局 loadout；loadout 来源不入仓', () => {
    const warehouse = { 'armor-plate': 1 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const worn = wornOf({
      armor: runItem('armor-plate', 'loadout'),
      core: runItem('core-platinum', 'loot')
    });
    const carried = [runItem('bag-canvas', 'loot')];
    const res = settleRunGear(warehouse, loadout, worn, carried, { outcome: 'extraction' });
    expect(res.warehouse['armor-plate']).toBe(1);
    expect(res.warehouse['core-platinum']).toBe(1);
    expect(res.warehouse['bag-canvas']).toBe(1);
    expect(res.loadout).toEqual({ armor: 'armor-plate', core: 'core-platinum', bag: null, boots: null });
    expect(res.banked.sort()).toEqual(['bag-canvas', 'core-platinum']);
    expect(res.lost).toEqual([]);
  });

  it('空槽把下局 loadout 置空；卸进携带格的 loadout 来源不重复入库', () => {
    const warehouse = { 'boots-grip': 1 };
    const loadout = { ...defaultLoadout(), boots: 'boots-grip' };
    const carried = [runItem('boots-grip', 'loadout')];
    const res = settleRunGear(warehouse, loadout, emptyWornGear(), carried, { outcome: 'extraction' });
    expect(res.loadout.boots).toBeNull();
    // 它本来就在仓库里，撤离不再 +1（否则撤离变成刷仓库）
    expect(res.warehouse['boots-grip']).toBe(1);
    expect(res.banked).toEqual([]);
  });

  it('事件抵债的 loadout 装备：撤离结算扣 1 件，不入库但记为损失', () => {
    const warehouse = { 'armor-plate': 2 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const disposed = [runItem('armor-plate', 'loadout')];
    const res = settleRunGear(warehouse, loadout, emptyWornGear(), [], { outcome: 'extraction', disposed });
    expect(res.warehouse['armor-plate']).toBe(1);
    expect(res.banked).toEqual([]);
    expect(res.lost).toEqual(['armor-plate']);
    expect(res.loadout.armor).toBeNull();
  });

  it('同一实例同时登记为 disposed 与携带：撤离只结算一次，不重复记损失', () => {
    const warehouse = { 'boots-grip': 2 };
    const loadout = { ...defaultLoadout(), boots: 'boots-grip' };
    const boots = runItem('boots-grip', 'loadout');
    const res = settleRunGear(warehouse, loadout, emptyWornGear(), [boots], { outcome: 'extraction', disposed: [boots] });
    expect(res.warehouse['boots-grip']).toBe(1);
    expect(res.lost).toEqual(['boots-grip']);
    expect(res.banked).toEqual([]);
  });

  it('事件抵债的 loot 装备：撤离不入库，也不影响 loadout 来源', () => {
    const warehouse = { 'armor-plate': 1 };
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const worn = wornGearFromLoadout(loadout);
    const disposed = [runItem('bag-canvas', 'loot')];
    const res = settleRunGear(warehouse, loadout, worn, [], { outcome: 'extraction', disposed });
    expect(res.warehouse).toEqual({ 'armor-plate': 1 });
    expect(res.banked).toEqual([]);
    expect(res.loadout.armor).toBe('armor-plate');
  });
});

describe('效果聚合与存档清洗', () => {
  it('加性项相加、乘性项相乘', () => {
    const eff = aggregateGearEffects(['armor-tungsten', 'core-platinum', 'boots-grip']);
    expect(eff.maxEhp).toBe(120);
    expect(eff.maxShield).toBe(60);
    expect(eff.moveSpeedPct).toBe(6);
    expect(eff.damageMult).toBeCloseTo(1.08, 5);
  });

  it('空携带槽返回中性值（乘性项为 1）', () => {
    const eff = aggregateGearEffects([]);
    expect(eff.damageMult).toBe(1);
    expect(eff.sampleMult).toBe(1);
    expect(eff.maxEhp).toBe(0);
  });

  it('仓库清洗丢弃未知 id 与非正数量', () => {
    const w = normalizeWarehouse({ 'boots-grip': 2, ghost: 3, 'core-platinum': 0, 'bag-canvas': -1 });
    expect(w).toEqual({ 'boots-grip': 2 });
  });

  it('携带槽清洗要求槽位匹配且仓库有货', () => {
    const warehouse = { 'boots-grip': 1 };
    const out = normalizeLoadout(
      { boots: 'boots-grip', armor: 'boots-grip', core: 'core-platinum', bag: 123 },
      warehouse
    );
    expect(out.boots).toBe('boots-grip');
    expect(out.armor).toBeNull();
    expect(out.core).toBeNull();
    expect(out.bag).toBeNull();
  });

  it('掉落权重覆盖全部装备（含史诗）', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) seen.add(pickGearDrop(() => (i % 100) / 100));
    expect(seen.size).toBeGreaterThan(3);
    expect(gears.every((g) => typeof g.desc === 'string' && g.desc.length > 0)).toBe(true);
  });
});

describe('携带格容量：固定件数上限，与样本容量无关', () => {
  it('上限固定 8 件；满 8 件时卸下被拒绝且装备不丢', () => {
    expect(CARRIED_GEAR_CAPACITY).toBe(8);
    const full = Array.from({ length: CARRIED_GEAR_CAPACITY }, () => runItem('bag-canvas', 'loot'));
    expect(hasCarriedGearRoom(full.slice(0, CARRIED_GEAR_CAPACITY - 1))).toBe(true);
    expect(hasCarriedGearRoom(full)).toBe(false);

    const armor = runItem('armor-plate', 'loot');
    const res = unwearToCarried(wornOf({ armor }), full, 'armor', CARRIED_GEAR_CAPACITY);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('bag-full');
    // 拒绝时状态原样返回：装备仍穿在身上，不会凭空消失
    expect(res.worn.armor).toBe(armor);
    expect(res.carried).toHaveLength(CARRIED_GEAR_CAPACITY);
  });
});

describe('结算去重：同一实例被重复登记也只结算一次', () => {
  it('同一 loadout 实例同时出现在 disposed 与穿戴槽：死亡只扣 1 件', () => {
    const shared = runItem('armor-plate', 'loadout');
    const loadout = { ...defaultLoadout(), armor: 'armor-plate' };
    const res = settleRunGear({ 'armor-plate': 2 }, loadout, wornOf({ armor: shared }), [shared], {
      outcome: 'death',
      disposed: [shared]
    });
    expect(res.warehouse['armor-plate']).toBe(1);
    expect(res.lost).toEqual(['armor-plate']);
    expect(res.banked).toEqual([]);
  });

  it('同一 loot 实例同时出现在穿戴槽与携带格：撤离只入库 1 件', () => {
    const shared = runItem('core-platinum', 'loot');
    const res = settleRunGear({}, defaultLoadout(), wornOf({ core: shared }), [shared], {
      outcome: 'extraction'
    });
    expect(res.warehouse['core-platinum']).toBe(1);
    expect(res.banked).toEqual(['core-platinum']);
    expect(res.loadout.core).toBe('core-platinum');
  });
});