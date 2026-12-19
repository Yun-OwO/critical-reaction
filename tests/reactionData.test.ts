import { describe, expect, it } from 'vitest';
import { elements } from '../src/game/data/elements';
import { getReaction, reactions } from '../src/game/data/reactions';

// 「非元素反应物」白名单：elements 表只定义 H/C/O 三种元素，但反应方程式里引用了
// 以下不在元素表中的 id。它们代表的是分子/粒子类反应物，不是元素周期表条目：
//   water   — 水（H2O 分子，R002/R004 的反应介质）
//   acid    — 酸（H2SO4 类强酸，R003 的反应物）
//   neutron — 中子（R005 裂变所需的入射粒子）
//   Na      — 钠（金属，R002 碱金属与水反应的还原剂）
//   Cl      — 氯（卤素，R004 与水反应生成次氯酸）
//   U       — 铀（U-235，R005 裂变燃料）
// 白名单本身也受契约断言：非空、无重复。
const NON_ELEMENT_REACTANTS = ['water', 'acid', 'neutron', 'Na', 'Cl', 'U'] as const;

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

describe('元素表契约', () => {
  it('id 唯一', () => {
    const ids = elements.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('name 非空', () => {
    for (const e of elements) {
      expect(e.name).toBeTruthy();
    }
  });

  it('color 是合法 #RRGGBB', () => {
    for (const e of elements) {
      expect(e.color).toMatch(HEX_COLOR);
    }
  });

  it('valenceElectrons 在 1–8', () => {
    for (const e of elements) {
      expect(Number.isInteger(e.valenceElectrons)).toBe(true);
      expect(e.valenceElectrons).toBeGreaterThanOrEqual(1);
      expect(e.valenceElectrons).toBeLessThanOrEqual(8);
    }
  });
});

describe('反应表契约', () => {
  it('id 唯一且形如 R\\d{3}', () => {
    const ids = reactions.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^R\d{3}$/);
    }
  });

  it('equation 非空', () => {
    for (const r of reactions) {
      expect(r.equation).toBeTruthy();
    }
  });

  it('deltaH 为有限数', () => {
    for (const r of reactions) {
      expect(Number.isFinite(r.deltaH)).toBe(true);
    }
  });

  it('radius / damage 为正有限数', () => {
    for (const r of reactions) {
      expect(Number.isFinite(r.radius) && r.radius).toBeGreaterThan(0);
      expect(Number.isFinite(r.damage) && r.damage).toBeGreaterThan(0);
    }
  });

  it('effectId 非空', () => {
    for (const r of reactions) {
      expect(r.effectId).toBeTruthy();
    }
  });

  it('reactants 非空且无重复项', () => {
    for (const r of reactions) {
      expect(r.reactants.length).toBeGreaterThan(0);
      expect(new Set(r.reactants).size).toBe(r.reactants.length);
    }
  });

  it('每个 reactant id 要么在元素表中，要么在非元素白名单中', () => {
    const elementIds = new Set(elements.map((e) => e.id));
    const whitelist = new Set<string>(NON_ELEMENT_REACTANTS);
    // 白名单本身受断言：非空、无重复。
    expect(NON_ELEMENT_REACTANTS.length).toBeGreaterThan(0);
    expect(new Set(NON_ELEMENT_REACTANTS).size).toBe(NON_ELEMENT_REACTANTS.length);

    for (const r of reactions) {
      for (const reactant of r.reactants) {
        expect(elementIds.has(reactant) || whitelist.has(reactant)).toBe(true);
      }
    }
  });

  it('getReaction 按 id 查表：R001/R006 命中，未知 id 返回 undefined', () => {
    expect(getReaction('R001')).toBe(reactions[0]);
    expect(getReaction('R006')).toBe(reactions[5]);
    expect(getReaction('R999')).toBeUndefined();
    expect(getReaction('')).toBeUndefined();
  });
});