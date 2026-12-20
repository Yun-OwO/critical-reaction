import { describe, expect, it } from 'vitest';
import { P } from '../src/config/params';
import {
  MAX_WEAPON_LEVEL,
  WEAPON_LEVEL_COOLDOWN_BONUS,
  WEAPON_LEVEL_DAMAGE_BONUS,
  getWeapon,
  resolveWeaponModifiers,
  unlockedForm,
  weaponLevelBonus,
  weaponUpgradeCost,
  weapons
} from '../src/game/data/weapons';

describe('武器系统（§7）', () => {
  it('每把武器都定义了形态，且形态 id 互不重复', () => {
    for (const w of weapons) {
      expect(w.forms.length).toBeGreaterThanOrEqual(3);
      const ids = w.forms.map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(w.forms.every((f) => f.name.length > 0 && f.desc.length > 0)).toBe(true);
    }
  });

  // 2026-12-10 用户调整 params：满级 3→5、每级攻速 3%→1%（伤害仍 5%/级），
  // 断言改由常量驱动，避免再手抄一份数字。
  it('等级收益：每级 +5% 伤害、+1% 攻速（§7.3，随 params 调整）', () => {
    expect(weaponLevelBonus(1)).toEqual({ damageMult: 1, cooldownMult: 1 });
    expect(weaponLevelBonus(2).damageMult).toBeCloseTo(1 + WEAPON_LEVEL_DAMAGE_BONUS, 6);
    expect(weaponLevelBonus(3).damageMult).toBeCloseTo(1 + 2 * WEAPON_LEVEL_DAMAGE_BONUS, 6);
    expect(weaponLevelBonus(3).cooldownMult).toBeCloseTo(1 - 2 * WEAPON_LEVEL_COOLDOWN_BONUS, 6);
    // 越级输入被夹取到满级
    expect(weaponLevelBonus(99).damageMult).toBeCloseTo(
      1 + (MAX_WEAPON_LEVEL - 1) * WEAPON_LEVEL_DAMAGE_BONUS,
      6
    );
    expect(weaponLevelBonus(0).damageMult).toBe(1);
  });

  it('升级消耗：满级返回 null，供 UI 禁用按钮', () => {
    // 花费来自 P.progression.weaponUpgradeCosts：改配置这里跟着变，不再抄数字
    expect(weaponUpgradeCost(1)).toBe(P.progression.weaponUpgradeCosts[0]);
    expect(weaponUpgradeCost(2)).toBe(P.progression.weaponUpgradeCosts[1]);
    expect(weaponUpgradeCost(MAX_WEAPON_LEVEL)).toBeNull();
  });

  it('形态必须满级才解锁（§7.3）', () => {
    expect(unlockedForm('platinum-knife', 'curie', MAX_WEAPON_LEVEL - 1)).toBeNull();
    expect(unlockedForm('platinum-knife', 'curie', MAX_WEAPON_LEVEL)).not.toBeNull();
    expect(unlockedForm('platinum-knife', null, MAX_WEAPON_LEVEL)).toBeNull();
    expect(unlockedForm('platinum-knife', '不存在的形态', MAX_WEAPON_LEVEL)).toBeNull();
  });

  it('未满级 / 未选形态时不产生任何形态修正', () => {
    const none = resolveWeaponModifiers('platinum-knife', 1, null, 0);
    expect(none.damageMult).toBe(1);
    expect(none.cooldownMult).toBe(1);
    expect(none.rangeMult).toBe(1);
    expect(none.selfDamagePerSec).toBe(0);
    // 选了形态但没满级同样无效
    expect(resolveWeaponModifiers('platinum-knife', 2, 'curie', 0).damageMult).toBeCloseTo(1 + WEAPON_LEVEL_DAMAGE_BONUS, 6);
  });

  it('形态修正与等级收益叠乘', () => {
    const mods = resolveWeaponModifiers('platinum-knife', MAX_WEAPON_LEVEL, 'curie', 0);
    // 满级等级收益 × 居里 1.3
    const maxLevelMult = 1 + (MAX_WEAPON_LEVEL - 1) * WEAPON_LEVEL_DAMAGE_BONUS;
    expect(mods.damageMult).toBeCloseTo(maxLevelMult * 1.3, 6);
    expect(mods.selfDamagePerSec).toBe(3);
  });

  it('拉瓦锡：氧化加成与还原减益分别生效', () => {
    const mods = resolveWeaponModifiers('platinum-knife', MAX_WEAPON_LEVEL, 'lavoisier', 0);
    expect(mods.oxidizeMult).toBeCloseTo(1.35, 6);
    expect(mods.reduceMult).toBeCloseTo(0.8, 6);
  });

  it('道尔顿：伤害随负载提升，负载为 0 时不额外加成', () => {
    const maxLevelMult = 1 + (MAX_WEAPON_LEVEL - 1) * WEAPON_LEVEL_DAMAGE_BONUS;
    const empty = resolveWeaponModifiers('platinum-knife', MAX_WEAPON_LEVEL, 'dalton', 0);
    const heavy = resolveWeaponModifiers('platinum-knife', MAX_WEAPON_LEVEL, 'dalton', 1);
    expect(empty.damageMult).toBeCloseTo(maxLevelMult, 6);
    expect(heavy.damageMult).toBeCloseTo(maxLevelMult * 1.6, 6);
    // 超载不会无限增长（比值被 max(0) 保护，但允许 >1 的收益）
    expect(Number.isFinite(resolveWeaponModifiers('platinum-knife', MAX_WEAPON_LEVEL, 'dalton', 5).damageMult)).toBe(true);
  });

  it('本生灯提高升温倍率（放热的代价）', () => {
    const maxLevelMult = 1 + (MAX_WEAPON_LEVEL - 1) * WEAPON_LEVEL_DAMAGE_BONUS;
    const mods = resolveWeaponModifiers('reaction-cannon', MAX_WEAPON_LEVEL, 'bunsen', 0);
    expect(mods.heatMult).toBeCloseTo(1.5, 6);
    expect(mods.damageMult).toBeCloseTo(maxLevelMult * 1.2, 6);
  });

  it('氧炔扩大范围与射程', () => {
    const mods = resolveWeaponModifiers('reaction-cannon', MAX_WEAPON_LEVEL, 'oxyacetylene', 0);
    expect(mods.aoeMult).toBeCloseTo(1.3, 6);
    expect(mods.rangeMult).toBeCloseTo(1.1, 6);
  });

  it('getWeapon 对未知 id 回退到第一把武器（不抛错）', () => {
    expect(getWeapon('不存在').id).toBe(weapons[0].id);
    expect(getWeapon('reaction-cannon').type).toBe('ranged');
  });

  it('武器基础数值保持文档口径（近战慢而重、远程快而轻）', () => {
    const knife = getWeapon('platinum-knife');
    const cannon = getWeapon('reaction-cannon');
    expect(knife.baseDamage).toBeGreaterThan(cannon.baseDamage);
    // 用户 m18021 第 3 条：CD 分别 = baseAttackInterval × weaponCooldownMult[type]
    //（近战 0.34s / 远程 0.44s），近距离更快、远程略慢。
    expect(knife.cooldown).toBeCloseTo(P.combat.baseAttackIntervalSec * P.combat.weaponCooldownMultMelee, 6);
    expect(cannon.cooldown).toBeCloseTo(P.combat.baseAttackIntervalSec * P.combat.weaponCooldownMultRanged, 6);
    expect(cannon.range).toBeGreaterThan(knife.range);
  });
});
