import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOON_POOL, SPECIAL_BOONS, formatBoonDesc, getBoonDef, pickBoons, rollSpecialChoices, boonRarityValue } from '../src/game/data/upgrades';
import type { BoonRarity } from '../src/game/data/upgrades';

/**
 * 祝福描述按「当前手持武器」分类展示。
 *
 * 玩家每局同时持有近战刀与远程炮、可随时切换，同一祝福在两把武器下的实际生效量
 * 可能不同（等离子体：近战加挥斩半径、远程光束长度固定已满屏、实际加的是光束宽度）。
 * 这些测试锁住文案与实际效果对得上，避免再出现「写着加范围、实际加的是宽度」。
 */
describe('祝福描述（按武器分类展示）', () => {
  const byId = (id: string) => {
    const def = getBoonDef(id);
    expect(def, `${id} 应存在于祝福池`).toBeDefined();
    return def!;
  };

  it('声明了 weaponDesc 的祝福必须把两种武器都给全，且键合法', () => {
    for (const boon of BOON_POOL) {
      if (!boon.weaponDesc) continue;
      // 缺一侧不会报错、只会静默回落到通用 desc，等于该武器的分类展示失效
      expect(Object.keys(boon.weaponDesc).sort(), `${boon.id} 的 weaponDesc`).toEqual(['melee', 'ranged']);
      for (const text of Object.values(boon.weaponDesc)) {
        expect(text.length).toBeGreaterThan(0);
      }
    }
  });

  it('等离子体：近战写挥斩半径、远程写光束宽度', () => {
    const boon = byId('o-sp-plasma');
    expect(formatBoonDesc(boon, 'melee')).toContain('挥斩范围');
    expect(formatBoonDesc(boon, 'ranged')).toContain('光束宽度');
  });

  it('多相催化 / 分子间力：近战文案不照搬远程（近战效果已单独适配）', () => {
    expect(formatBoonDesc(byId('cat-sp-multi'), 'melee')).toContain('甩出');
    expect(formatBoonDesc(byId('cat-sp-multi'), 'ranged')).toContain('发射');
    expect(formatBoonDesc(byId('cat-sp-homing'), 'melee')).toContain('牵引');
    expect(formatBoonDesc(byId('cat-sp-homing'), 'ranged')).toContain('追踪');
  });

  it('未指定武器、或该祝福无 weaponDesc 时，三种写法结果一致', () => {
    const boon = byId('cat-dash-echo'); // 无 weaponDesc 的普通祝福
    expect(formatBoonDesc(boon, 'melee')).toBe(formatBoonDesc(boon, 'ranged'));
    expect(formatBoonDesc(boon)).toBe(formatBoonDesc(boon, 'melee'));
    expect(formatBoonDesc(boon)).not.toContain('{n}');
  });

  it('weaponDesc 同样会替换 {n} 占位符', () => {
    const boon = byId('cat-sp-multi');
    const v = Math.round(boon.rarityScale[boon.rarity]);
    const text = formatBoonDesc(boon, 'melee');
    expect(text).toContain(String(v));
    expect(text).not.toContain('{n}');
  });
});

/**
 * 抽卡多样性。
 *
 * pickBoons 的注释长期声称「优先覆盖不同槽位，其次不同学派」，但 usedSchools
 * 只被 add、从不用于筛选 —— 三张卡经常同属一个学派，四大化学学派的主题感会崩。
 * 这里锁住两件事：槽位不重复是硬约束，学派撞车率必须压到接近 0。
 */
describe('抽卡多样性', () => {
  /** 确定性 LCG，避免用 Math.random 让测试偶发失败。 */
  const lcg = (seed: number): (() => number) => {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  };

  it('每轮 3 张卡 id 互不相同、槽位互不相同', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const picks = pickBoons(3, lcg(seed));
      expect(picks).toHaveLength(3);
      expect(new Set(picks.map((b) => b.id)).size, `seed=${seed} id`).toBe(3);
      expect(new Set(picks.map((b) => b.slot)).size, `seed=${seed} slot`).toBe(3);
    }
  });

  it('学派撞车率接近 0（旧实现在此处约为 60%）', () => {
    let collide = 0;
    const rounds = 300;
    for (let seed = 1; seed <= rounds; seed += 1) {
      const picks = pickBoons(3, lcg(seed));
      if (new Set(picks.map((b) => b.school)).size < 3) collide += 1;
    }
    expect(collide / rounds).toBeLessThan(0.05);
  });

  it('exclude 排除后仍返回不重复且数量正确', () => {
    const first = pickBoons(3, lcg(7));
    const second = pickBoons(3, lcg(7), new Set(first.map((b) => b.id)));
    expect(second).toHaveLength(3);
    expect(new Set(second.map((b) => b.id)).size).toBe(3);
    for (const b of second) expect(first.some((f) => f.id === b.id)).toBe(false);
  });
});

/**
 * 空池回退（清房祝福不再卡死）。
 *
 * GameScene.spawnPendingBoon 的约定：
 * 觉醒池抽空 → 回退普通池；普通池也被 maxed 全排除 → roomClearTimer=0.45 开门。
 * 这里锁住两个数据层前提（空池确实会返回 []），回退链本身由
 * ephemeralSweep.test.ts 的 GameScene 块断言覆盖。
 */
describe('祝福池抽空时的有限行为', () => {
  it('rollSpecialChoices 在全部已拥有时返回空数组（不是抛错/死循环）', () => {
    const owned = SPECIAL_BOONS.map((b) => b.id);
    expect(rollSpecialChoices(3, owned, () => 0.5)).toEqual([]);
  });

  it('pickBoons 在全部被 exclude 时返回空数组', () => {
    const all = new Set(BOON_POOL.map((b) => b.id));
    expect(pickBoons(3, () => 0.5, all)).toEqual([]);
  });
});

/**
 * 碳键护甲的稀有度阶梯与强化数值（Completeness Major + Minor 回归）。
 *
 * 旧实现把 common 写成 10、rare/epic/mythic 写成 1（旧语义 1 代表「×10 再折算」），
 * 在新点数语义下稀有度阶梯反而**倒挂**。这里锁死梯度与格式，禁止复现 10/1/1/1。
 */
describe('碳键护甲稀有度阶梯与强化数值', () => {
  const def = getBoonDef('c-atk-shield')!;
  const RARITIES: BoonRarity[] = ['common', 'rare', 'epic', 'mythic'];

  it('稀有度阶梯为正且单调不减（禁止 10/1/1/1 反向）', () => {
    expect(RARITIES.map((r) => def.rarityScale[r])).toEqual([2, 3, 4, 6]);
  });

  it('formatBoonDesc 在四档稀有度下输出点数且无残留占位符', () => {
    for (const r of RARITIES) {
      const text = formatBoonDesc({ ...def, rarity: r });
      expect(text, `${r} 应输出对应点数`).toContain(`${def.rarityScale[r]}`);
      expect(text, `${r} 不应残留占位符`).not.toMatch(/\{[nv]\}/);
    }
  });

  it('强化等级 0/1/2 数值非递减，且每级都有提升', () => {
    const vals = [0, 1, 2].map((l) => boonRarityValue(def, l));
    expect(vals).toEqual([2, 3, 4]);
    expect(vals[1]).toBeGreaterThan(vals[0]);
    expect(vals[2]).toBeGreaterThan(vals[1]);
  });
});

/**
 * #47/#48 再平衡：觉醒祝福与弱势普通祝福。
 *
 * 验收口径：
 * - 觉醒五档数值与文案一致（生機 +20 / 觉醒 +1 / 超价层 +2 / 催化威能 +15% / 迅捷 +10%）；
 * - 过载打击四档折算 0.35/0.70/1.05/1.40 压制压力，小数按种子概率结算（见 electronPressure.test.ts）；
 * - 晶格冲击 / 酸蚀的稀有度阶梯不再出现 0 档与顶档持平；
 * - 超价层运行时硬上限提到 7（基础 5，+2 才能落到 7）。
 */
describe('觉醒祝福数值与弱势普通祝福梯度（#47/#48）', () => {
  const RARITIES: BoonRarity[] = ['common', 'rare', 'epic', 'mythic'];
  const special = (id: string) => {
    const def = SPECIAL_BOONS.find((b) => b.id === id);
    expect(def, `${id} 应存在于觉醒池`).toBeDefined();
    return def!;
  };

  it.each([
    ['sp-vitality', 20],
    ['sp-awaken', 1],
    ['sp-capacity', 2],
    ['sp-might', 0.15],
    ['sp-swift', 10]
  ])('%s 的基础数值为 %s', (id, expected) => {
    const def = special(id);
    expect(def.rarityScale[def.rarity]).toBe(expected);
    expect(boonRarityValue(def, 0)).toBe(expected);
  });

  it('超价层 / 催化威能文案与数值一致', () => {
    expect(formatBoonDesc(special('sp-capacity'))).toContain('+2');
    expect(formatBoonDesc(special('sp-might'))).toContain('15%');
    expect(formatBoonDesc(special('sp-vitality'))).toContain('20');
    expect(formatBoonDesc(special('sp-swift'))).toContain('10%');
  });

  it('超价层运行时按 +2 结算且硬上限为 7', () => {
    const src = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8');
    expect(src).toMatch(
      /case 'sp-capacity':\s*gameState\.maxFreeElectrons = Math\.min\(7, gameState\.maxFreeElectrons \+ sign \* 2\)/
    );
  });

  it.each([
    ['h-atk-overload', [1, 2, 3, 4]],
    ['c-atk-lattice', [1, 2, 3, 4]],
    ['o-atk-acid', [1, 2, 3, 4]]
  ] as Array<[string, number[]]>)('%s 四档稀有度单调不减', (id, expected) => {
    const def = getBoonDef(id)!;
    expect(RARITIES.map((r) => def.rarityScale[r])).toEqual(expected);
  });

  it.each([
    'h-atk-overload',
    'c-atk-lattice',
    'o-atk-acid'
  ])('%s 每档文案无残留占位符且数值对得上', (id) => {
    const def = getBoonDef(id)!;
    for (const r of RARITIES) {
      const text = formatBoonDesc({ ...def, rarity: r });
      expect(text, `${id}/${r}`).not.toMatch(/\{[nv]\}/);
      expect(text, `${id}/${r}`).toContain(String(Math.round(def.rarityScale[r])));
    }
  });

  it('过载打击四档折算 0.35/0.70/1.05/1.40 压制压力，且文案标注 35% 与概率结算', () => {
    const def = getBoonDef('h-atk-overload')!;
    RARITIES.forEach((r, i) => {
      expect(def.rarityScale[r] * 0.35, `${r} 压制压力`).toBeCloseTo([0.35, 0.7, 1.05, 1.4][i], 10);
    });
    expect(formatBoonDesc(def)).toContain('35%');
    expect(formatBoonDesc(def)).toContain('概率结算');
  });
});
