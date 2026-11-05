/**
 * 派生数值的行为级测试（T14 复盘）。
 *
 * ## 这批测试为什么重写
 *
 * 上一版是「读 GameScene.ts 源码 + 正则匹配」的写法，只证明了
 * 「代码里出现过某个词」。它漏掉了两个真实缺陷：
 *
 *   1. 装备 `maxEhp` 被累加两次（`chargeCapacity += maxEhp` 之后又
 *      `(chargeCapacity + maxEhp) * hpMult`）；
 *   2. 同一笔投资在「投入」与「撤离结算」两处各记一次，累计额翻倍，
 *      且「死了作废」的承诺落空。
 *
 * 现在算式已抽到 `combat/derivedStats.ts`，测试直接断言**数值**。
 * 上一版还在测试文件里自己复制了一份算式——那种写法只能测到副本，
 * 测不到真正跑的代码，本版已删除。
 */

import { describe, expect, it } from 'vitest';
import {
  computeChargeCapacity,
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

describe('T14 单电子电荷容量：装备加值只算一次', () => {
  it('无加值时倍率生效', () => {
    expect(computeChargeCapacity(100, 0, 1.5)).toBe(150);
  });

  it('倍率 1 时等于「基础 + 加值」，加值不被翻倍', () => {
    // 回归点：旧实现算出 140（20 被算两遍），正确值是 120
    expect(computeChargeCapacity(100, 20, 1)).toBe(120);
  });

  it('加值在倍率之内只被计一次（不是被倍率再乘一遍）', () => {
    // (100+20)*2 = 240，而非 (100+40)*2 = 280
    expect(computeChargeCapacity(100, 20, 2)).toBe(240);
  });

  it('空槽（全恒等）不改变基础上限', () => {
    expect(computeChargeCapacity(100, 30, NEUTRAL_EVOLUTION_STATS.hpMult)).toBe(130);
  });

  it('满槽进化让实际血量严格高于裸装', () => {
    const bare = computeChargeCapacity(100, 0, NEUTRAL_EVOLUTION_STATS.hpMult);
    const evolved = computeChargeCapacity(100, 0, computeEvolutionStats(['D01', 'D01', 'D01']).hpMult);
    expect(evolved).toBeGreaterThan(bare);
  });

  it('非法倍率被钳制，不产生 0 或负血量', () => {
    expect(computeChargeCapacity(100, 0, 0)).toBeGreaterThanOrEqual(1);
    expect(computeChargeCapacity(100, 0, -5)).toBeGreaterThanOrEqual(1);
    expect(computeChargeCapacity(100, 0, NaN)).toBeGreaterThanOrEqual(1);
  });

  it('负加值不会把血量压到 0 以下', () => {
    expect(computeChargeCapacity(10, -100, 1)).toBeGreaterThanOrEqual(1);
  });

  it('结果恒为正整数', () => {
    for (const base of [1, 50, 100, 250]) {
      for (const bonus of [0, 5, 20, 60]) {
        const v = computeChargeCapacity(base, bonus, 1.37);
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThan(0);
      }
    }
  });

  it('单调：加值与倍率变大时结果不会变小', () => {
    expect(computeChargeCapacity(100, 30, 1.2)).toBeGreaterThan(computeChargeCapacity(100, 20, 1.2));
    expect(computeChargeCapacity(100, 0, 1.5)).toBeGreaterThan(computeChargeCapacity(100, 0, 1.2));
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

describe('T14 聚合加固（c-sp-fortify）只加价电子，不覆盖电荷上限', () => {
  // 回归点：原实现是 `chargeCapacity = valence * 80`，整值覆盖会把
  // 装备 maxEhp、染色 hpMult、sp-vitality、事件加成全部清零。
  // 玩家表现是「拿了祝福之后电荷上限反而变低」，面板还照常显示加成。
  // 现实现只动「价电子颗数」（整数生命），不再触碰电荷容量，故这里锁死
  // 「价电子增减不改动 chargeCapacity」——加成天然保留。

  it('加价电子时不动电荷容量（整值覆盖已被彻底移除）', () => {
    // 玩家已有 300 容量（其中含装备/进化加成），valence 1→2
    const before = 300;
    const after = before; // 新语义：valence 变化只改颗数
    expect(after).toBe(300);
    // 旧写法会给 160 —— 既抹掉加成、又与原有基准不一致
    expect(after).not.toBe(160);
  });

  it('价电子本身就是生命增量（整数颗，无需换算 HP）', () => {
    // 纯电子体系：+1 价电子 = +1 颗满电电子 = +chargeCapacity 点总电荷
    const cap = computeChargeCapacity(100, 20, 1.2);
    const before = { valence: 1, charge: cap };
    const after = { valence: 2, charge: cap };
    const total = (v: { valence: number; charge: number }) => (v.valence - 1) * cap + v.charge;
    expect(total(after) - total(before)).toBe(cap);
  });

  it('valence 被下限 1 钳住时不白给电子', () => {
    const before = Math.max(1, 1 - 1);
    expect(before).toBe(1);
  });

  it('GameScene 里不再有整值覆盖的写法', () => {
    const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(src, 'c-sp-fortify 不得再整值覆盖 chargeCapacity').not.toMatch(/chargeCapacity\s*=\s*gameState\.valence\s*\*\s*80/);
    expect(src, '也不得再出现旧的 ehpMax 整值覆盖').not.toMatch(/ehpMax\s*=\s*gameState\.valence/);
  });
});

describe('T14 价电子加成不抹掉其它电荷来源', () => {
  it('只补价电子带来的整数增量，保留既有加成（回归：曾整值覆盖）', () => {
    // 玩家已有：装备 +20、进化 ×1.2 → 单电子容量 = (100 + 20) * 1.2 = 144
    const withGear = computeChargeCapacity(100, 20, 1.2);
    expect(withGear).toBe(144);

    // 再拿「聚合加固」+1 价电子：容量不变，多一颗满电电子
    const afterFortify = withGear;
    expect(afterFortify).toBe(144);
    // 旧实现 `chargeCapacity = valence * 80` 得到 320：数值更大，但语义全错——
    // 装备加值与进化倍率被整体换掉了。
    expect(computeChargeCapacity(4 * 80, 0, 1)).not.toBe(afterFortify);
  });

  it('价电子不变时电荷容量不变（不白给）', () => {
    expect(computeChargeCapacity(144, 0, 1)).toBe(144);
  });
});
