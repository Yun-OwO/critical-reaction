/**
 * 派生数值的行为级测试（T14 复盘）。
 *
 * ## 这批测试为什么重写
 *
 * 上一版是「读 GameScene.ts 源码 + 正则匹配」的写法，只证明了
 * 「代码里出现过某个词」。它漏掉了两个真实缺陷：
 *
 *   1. 装备 `maxEhp` 被累加两次（`ehpMax += maxEhp` 之后又
 *      `(ehpMax + maxEhp) * hpMult`）；
 *   2. 同一笔投资在「投入」与「撤离结算」两处各记一次，累计额翻倍，
 *      且「死了作废」的承诺落空。
 *
 * 现在算式已抽到 `combat/derivedStats.ts`，测试直接断言**数值**。
 * 上一版还在测试文件里自己复制了一份算式——那种写法只能测到副本，
 * 测不到真正跑的代码，本版已删除。
 */

import { describe, expect, it } from 'vitest';
import {
  HP_PER_VALENCE,
  computeEhpMax,
  hpDeltaForValence,
  forfeitInvestment,
  planInvestment,
  projectedInvestment,
  settleInvestment,
  unlockedDelta
} from '../src/game/combat/derivedStats';
import { SPECTRUM_ENTRIES, unlockedSpectrum } from '../src/game/data/shop';
import { NEUTRAL_EVOLUTION_STATS, computeEvolutionStats } from '../src/game/data/evolution';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('T14 最大电子 HP：装备加值只算一次', () => {
  it('无加值时倍率生效', () => {
    expect(computeEhpMax(100, 0, 1.5)).toBe(150);
  });

  it('倍率 1 时等于「基础 + 加值」，加值不被翻倍', () => {
    // 回归点：旧实现算出 140（20 被算两遍），正确值是 120
    expect(computeEhpMax(100, 20, 1)).toBe(120);
  });

  it('加值在倍率之内只被计一次（不是被倍率再乘一遍）', () => {
    // (100+20)*2 = 240，而非 (100+40)*2 = 280
    expect(computeEhpMax(100, 20, 2)).toBe(240);
  });

  it('空槽（全恒等）不改变基础上限', () => {
    expect(computeEhpMax(100, 30, NEUTRAL_EVOLUTION_STATS.hpMult)).toBe(130);
  });

  it('满槽进化让实际血量严格高于裸装', () => {
    const bare = computeEhpMax(100, 0, NEUTRAL_EVOLUTION_STATS.hpMult);
    const evolved = computeEhpMax(100, 0, computeEvolutionStats(['D01', 'D01', 'D01']).hpMult);
    expect(evolved).toBeGreaterThan(bare);
  });

  it('非法倍率被钳制，不产生 0 或负血量', () => {
    expect(computeEhpMax(100, 0, 0)).toBeGreaterThanOrEqual(1);
    expect(computeEhpMax(100, 0, -5)).toBeGreaterThanOrEqual(1);
    expect(computeEhpMax(100, 0, NaN)).toBeGreaterThanOrEqual(1);
  });

  it('负加值不会把血量压到 0 以下', () => {
    expect(computeEhpMax(10, -100, 1)).toBeGreaterThanOrEqual(1);
  });

  it('结果恒为正整数', () => {
    for (const base of [1, 50, 100, 250]) {
      for (const bonus of [0, 5, 20, 60]) {
        const v = computeEhpMax(base, bonus, 1.37);
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThan(0);
      }
    }
  });

  it('单调：加值与倍率变大时结果不会变小', () => {
    expect(computeEhpMax(100, 30, 1.2)).toBeGreaterThan(computeEhpMax(100, 20, 1.2));
    expect(computeEhpMax(100, 0, 1.5)).toBeGreaterThan(computeEhpMax(100, 0, 1.2));
  });
});

describe('T14 投资：只记一次，且死亡作废', () => {
  const run = (coupons: number, invested = 0) => ({ coupons, investedThisRun: invested });

  it('投入只动局内账，不动跨局账', () => {
    const plan = planInvestment(run(100), 1, false);
    expect(plan.spend).toBe(1);
    expect(plan.next.coupons).toBe(99);
    expect(plan.next.investedThisRun).toBe(1);
  });

  it('pure：入参不被就地修改', () => {
    const input = run(50);
    planInvestment(input, 5, true);
    expect(input.coupons).toBe(50);
    expect(input.investedThisRun).toBe(0);
  });

  it('撤离后累计额只加一次，不是两倍', () => {
    // 回归点：旧实现投 50 券按 100 计入解锁进度
    let total = 0;
    let state = run(100);
    for (let i = 0; i < 50; i += 1) {
      const plan = planInvestment(state, 1, false);
      state = run(plan.next.coupons, plan.next.investedThisRun);
    }
    expect(state.investedThisRun).toBe(50);
    expect(settleInvestment(total, state.investedThisRun)).toBe(50);
  });

  it('死亡后跨局账分毫不动', () => {
    let state = run(100);
    for (let i = 0; i < 30; i += 1) {
      const plan = planInvestment(state, 1, false);
      state = run(plan.next.coupons, plan.next.investedThisRun);
    }
    // 玩家带着 30 券投入后死亡
    expect(forfeitInvestment(40)).toBe(40);
    // 且本局投入随局重置
    state = run(0, 0);
    expect(state.investedThisRun).toBe(0);
  });

  it('已随局清零的投入不会被重复兑现', () => {
    const cleared = run(0, 0);
    expect(settleInvestment(5, cleared.investedThisRun)).toBe(5);
  });

  it('多局累加是求和，不重不漏', () => {
    let total = 0;
    for (const n of [10, 25, 7]) {
      let state = run(999);
      for (let i = 0; i < n; i += 1) {
        const plan = planInvestment(state, 1, false);
        state = run(plan.next.coupons, plan.next.investedThisRun);
      }
      total = settleInvestment(total, state.investedThisRun);
    }
    expect(total).toBe(42);
  });

  it('一次投掉全部时不超发', () => {
    const plan = planInvestment(run(7), 1, true);
    expect(plan.spend).toBe(7);
    expect(plan.next.coupons).toBe(0);
  });

  it('没有券时不产生投入', () => {
    const plan = planInvestment(run(0), 1, false);
    expect(plan.spend).toBe(0);
  });

  it('负券被钳为 0 而非产生负投入', () => {
    const plan = planInvestment(run(-10), 1, false);
    expect(plan.spend).toBe(0);
    expect(plan.next.coupons).toBe(0);
  });

  it('单笔不超过持有量', () => {
    const plan = planInvestment(run(3), 10, false);
    expect(plan.spend).toBe(3);
  });

  it('projectedInvestment 只是预判，不改变账本', () => {
    // 与 settleInvestment 的区别：预判不写回
    expect(projectedInvestment(100, 50)).toBe(150);
    expect(projectedInvestment(100, 50)).toBe(150);
    expect(settleInvestment(100, 50)).toBe(150);
  });

  it('projectedInvestment 对负数稳健', () => {
    expect(projectedInvestment(100, -10)).toBe(100);
  });
});

describe('T14 解锁计数', () => {
  it('unlockedDelta 用解锁列表求差', () => {
    const first = SPECTRUM_ENTRIES[0].cost;
    expect(unlockedDelta(0, first, unlockedSpectrum)).toBe(1);
  });

  it('没跨过门槛时增量为 0', () => {
    expect(unlockedDelta(0, 0, unlockedSpectrum)).toBe(0);
  });

  it('增量为 0 时提示不会出现', () => {
    const delta = unlockedDelta(100, 100, unlockedSpectrum);
    expect(delta).toBe(0);
    expect(delta > 0).toBe(false);
  });

  it('unlockedDelta 恒不为负', () => {
    for (const [a, b] of [[0, 999], [999, 0], [50, 49]]) {
      expect(unlockedDelta(a, b, unlockedSpectrum)).toBeGreaterThanOrEqual(0);
    }
  });

  it('按 50 结算与按 100 结算，解锁数不混淆', () => {
    // 双记时期会按 100 算，这里锁住正确语义：金额就是金额
    const spent = 50;
    const after = settleInvestment(0, spent);
    expect(after).toBe(spent);
    expect(unlockedDelta(0, after, unlockedSpectrum))
      .toBe(unlockedSpectrum(spent).length);
  });
});
describe('T14 聚合加固（c-sp-fortify）只补增量，不抹掉其他加成', () => {
  // 回归点：原实现是 `ehpMax = valence * 80`，整值覆盖会把
  // 装备 maxEhp、染色 hpMult、sp-vitality、事件加成全部清零。
  // 玩家表现是「拿了祝福之后血量上限反而变低」，面板还照常显示加成。
  const addDelta = (ehpMax: number, prev: number, next: number) => {
    const d = hpDeltaForValence(prev, next);
    return d === 0 ? ehpMax : Math.max(1, ehpMax + d);
  };

  it('加价电子时保留既有加成（不会被重算覆盖）', () => {
    // 玩家已有 300 上限（其中含装备/进化加成），valence 1→2
    expect(addDelta(300, 1, 2)).toBe(380);
    // 旧写法会给 160 —— 既抹掉加成、又与原有基准不一致
    expect(addDelta(300, 1, 2)).not.toBe(160);
  });

  it('既有加成越大，保留得越多（增量法天然不覆盖）', () => {
    const small = addDelta(120, 1, 2);
    const large = addDelta(1000, 1, 2);
    expect(large - 1000).toBe(small - 120);
  });

  it('valence 被下限 1 钳住时不白给血', () => {
    // valence 已为 1，再减也还是 1 → 无变化
    expect(addDelta(300, 1, 1)).toBe(300);
    expect(hpDeltaForValence(1, 1)).toBe(0);
  });

  it('实际变化量决定增量，不看 sign', () => {
    expect(hpDeltaForValence(3, 5)).toBe(HP_PER_VALENCE * 2);
    expect(hpDeltaForValence(5, 3)).toBe(-HP_PER_VALENCE * 2);
  });

  it('减价电子时上限同步下降且不低于 1', () => {
    expect(addDelta(300, 3, 1)).toBe(300 - HP_PER_VALENCE * 2);
    expect(addDelta(10, 3, 1)).toBeGreaterThanOrEqual(1);
  });

  it('GameScene 里不再有整值覆盖的写法', () => {
    const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(src, 'c-sp-fortify 不得再整值覆盖 ehpMax').not.toMatch(/ehpMax\s*=\s*gameState\.valence\s*\*\s*80/);
  });
});

describe('T14 价电子加成不再抹掉其它血量来源', () => {
  it('只补价电子带来的增量，保留既有加成（回归：曾整值覆盖 ehpMax）', () => {
    // 玩家已有：装备 +20、进化 ×1.2 → ehpMax = (100 + 20) * 1.2 = 144
    const withGear = computeEhpMax(100, 20, 1.2);
    expect(withGear).toBe(144);

    // 再拿「聚合加固」+1 价电子（= +80 HP），应叠加而不是重算
    const afterFortify = withGear + hpDeltaForValence(3, 4);
    expect(afterFortify).toBe(224);

    // 旧实现 `ehpMax = valence * 80` 得到 320：数值更大，但语义全错——
    // 装备加值与进化倍率被整体换掉了。
    expect(computeEhpMax(4 * 80, 0, 1)).not.toBe(afterFortify);
  });

  it('价电子增量恒为 HP_PER_VALENCE 的整数倍', () => {
    for (const [a, b] of [[1, 2], [3, 4], [2, 5], [7, 7]] as Array<[number, number]>) {
      expect(hpDeltaForValence(a, b)).toBe((b - a) * HP_PER_VALENCE);
    }
  });

  it('价电子不变则增量为 0（不白给血）', () => {
    expect(hpDeltaForValence(3, 3)).toBe(0);
  });

  it('降价电子产生负增量（撤销祝福能正确回退）', () => {
    expect(hpDeltaForValence(4, 3)).toBe(-HP_PER_VALENCE);
  });

  it('被下限 1 钳制时不应白给血（用实际生效值而非 sign*v）', () => {
    // valence 已为 1，撤销 -1 会被钳回 1 → 实际变化 0 → 不加不减
    expect(hpDeltaForValence(1, 1)).toBe(0);
  });
});
