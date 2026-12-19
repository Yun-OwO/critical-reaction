import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { P } from '../src/config/params';
import { validateBalance } from '../src/game/data/balance';
import { weapons, WEAPON_UPGRADE_COSTS } from '../src/game/data/weapons';
import { boonRarityValue, getBoonDef, BOON_POOL } from '../src/game/data/upgrades';
import { equivalentSwap, EXTRACTION_DEFS } from '../src/game/data/rooms';

/**
 * 平衡数值必须在 params（2026-12-11 用户指出「配置似乎还没有包括游戏平衡的数值」）。
 *
 * 背景：`src/game/data/balance.ts` 曾经是一整张 `BALANCE` 数值表（player / shield / dash /
 * temperature / overload / samples / economy / combat / reaction / economy2），
 * 与 `src/config/params.ts` 构成**两个数值真源**。本测试锁住合并后的结构，
 * 防止有人图省事又在 data/ 里开一张新表。
 */
describe('平衡数值住在 params', () => {
  it('十个平衡分组都在 P 上（玩家属性 / 护盾 / 冲刺 / 温度 / 过载 / 样本 / 成长 / 诡商 / 反应 / 祝福）', () => {
    const groups = [
      'player', 'shield', 'dash', 'temperature', 'overload',
      'samples', 'progression', 'merchant', 'reaction', 'boon'
    ] as const;
    for (const g of groups) {
      expect(P[g], `P.${g} 缺失：平衡数值又跑出 params 了`).toBeTypeOf('object');
      expect(Object.isFrozen(P[g]), `P.${g} 必须冻结`).toBe(true);
    }
  });

  it('玩家属性：加速度/满速/无敌窗口/切换代价都是配置项', () => {
    expect(P.player.accelOxidized).toBeGreaterThan(P.player.accelReduced);
    expect(P.player.maxVelocity).toBeGreaterThan(0);
    expect(P.player.hurtIFrameSec).toBeGreaterThan(0);
    expect(P.player.modeSwitchCostRatio).toBeGreaterThan(0);
    expect(P.player.modeSwitchStaggerSec).toBeGreaterThan(0);
    // 反向加速度保留系数在 (0, 1]：>1 会让转向变成「弹射」，<=0 直接失去反向能力
    expect(P.player.reverseAccelFactor).toBeGreaterThan(0);
    expect(P.player.reverseAccelFactor).toBeLessThanOrEqual(1);
  });

  it('冲刺两段：二段更快更短（否则二段等于白攒一次机会）', () => {
    expect(P.dash.secondVelocity).toBeGreaterThan(P.dash.velocity);
    expect(P.dash.secondMotionSec).toBeLessThan(P.dash.motionSec);
    expect(P.dash.windowSec).toBeGreaterThan(0);
    expect(P.dash.cooldownSec).toBeGreaterThan(0);
  });

  it('温度/过载：自然散热为 0、过载阈值落在过热区', () => {
    expect(P.temperature.coolInCombat).toBe(0);
    expect(P.temperature.coolOutOfCombat).toBe(0);
    expect(P.overload.tempThreshold).toBeGreaterThanOrEqual(60);
    expect(P.overload.tempThreshold).toBeLessThanOrEqual(80);
    expect(P.overload.damageMult).toBeGreaterThan(1);
  });

  it('祝福规则：三选一、每局禁用、每级成长都来自 P.boon', () => {
    expect(P.boon.choiceCount).toBeGreaterThanOrEqual(1);
    expect(P.boon.specialChoiceCount).toBeGreaterThanOrEqual(1);
    expect(P.boon.runDisabledCount).toBeGreaterThan(0);
    // 每局禁用数不能把池子抽干：至少留一半祝福可用
    expect(P.boon.runDisabledCount).toBeLessThan(BOON_POOL.length / 2);
    expect(P.boon.levelGrowth).toBeGreaterThan(0);
    expect(P.boon.electronToPressure).toBeGreaterThan(0);
  });

  it('祝福升级数值随 P.boon.levelGrowth 成长（不是写死的 0.5）', () => {
    const def = getBoonDef('h-atk-overload');
    expect(def).toBeDefined();
    if (!def) return;
    const base = def.rarityScale[def.rarity];
    // 升 1 级后至少是 base × (1 + levelGrowth)，与阶梯值取较大者
    expect(boonRarityValue(def, 1)).toBeGreaterThanOrEqual(base * (1 + P.boon.levelGrowth) - 1e-9);
  });

  it('武器冷却与升级花费：两处必须相等（改一处会漂移）', () => {
    for (const w of weapons) {
      const mult = w.type === 'melee' ? P.combat.weaponCooldownMultMelee : P.combat.weaponCooldownMultRanged;
      expect(w.cooldown).toBeCloseTo(P.combat.baseAttackIntervalSec * mult, 6);
    }
    expect([...WEAPON_UPGRADE_COSTS]).toEqual([...P.progression.weaponUpgradeCosts]);
  });

  it('诡商定价锚点：所有价格都是 priceAnchor 的倍数（玩家能心算）', () => {
    for (const price of Object.values(P.merchant.prices)) {
      expect(price % P.merchant.priceAnchor).toBe(0);
    }
  });

  it('balance.ts 只剩派生函数，没有第二张数值表', () => {
    const src = readFileSync('src/game/data/balance.ts', 'utf8');
    // 不允许再出现 `export const BALANCE`（旧表）
    expect(src).not.toMatch(/export\s+const\s+BALANCE\b/);
    // 不允许出现 `字段: 数字,` 形式的数值表行（配置本体只允许在 params.ts）
    const tableLines = src
      .split('\n')
      .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      .filter((line) => /^\s{2,}[a-zA-Z][a-zA-Z0-9]*:\s*-?\d/.test(line));
    expect(tableLines, `balance.ts 又出现数值表：\n${tableLines.join('\n')}`).toEqual([]);
  });

  it('等价替换的容差真读配置（曾经是「params 有值、代码写死 0.25」的死配置）', () => {
    const base = { key: 'a', kind: 'chaser', baseHp: 100 } as never;
    const near = { key: 'b', kind: 'chaser', baseHp: 100 + Math.round(100 * P.combat.equivalentSwapTolerance * 0.5) } as never;
    const far = { key: 'c', kind: 'chaser', baseHp: 100 + Math.round(100 * P.combat.equivalentSwapTolerance * 3) } as never;
    // 容差内可换、容差外不换：两者都成立才说明默认值确实来自 P
    expect(equivalentSwap(base, [near], () => 0)).toBe(near);
    expect(equivalentSwap(base, [far], () => 0)).toBe(base);
  });

  it('第二批内容表数值也在 P 上（武器/遗物/装备/染料/房间/撤离点）', () => {
    for (const g of ['weapon', 'relic', 'gear', 'dye', 'room', 'extraction'] as const) {
      expect(P[g], `P.${g} 缺失`).toBeTypeOf('object');
      expect(Object.isFrozen(P[g]), `P.${g} 必须冻结`).toBe(true);
    }
  });

  it('武器：近战伤害高、射程短；远程反之（形态倍率是内容，不在配置里）', () => {
    expect(P.weapon.baseDamageMelee).toBeGreaterThan(P.weapon.baseDamageRanged);
    expect(P.weapon.rangeMelee).toBeLessThan(P.weapon.rangeRanged);
  });

  it('遗物：稀有槽位 ≥2（否则「原电池」套装永远凑不齐）', () => {
    expect(P.relic.slotsRare).toBeGreaterThanOrEqual(2);
    expect(P.relic.slotsLegendary).toBeGreaterThanOrEqual(1);
  });

  it('装备掉率权重随稀有度递减', () => {
    expect(P.gear.dropWeightCommon).toBeGreaterThan(P.gear.dropWeightRare);
    expect(P.gear.dropWeightRare).toBeGreaterThan(P.gear.dropWeightEpic);
  });

  it('染料槽位纯度递减，第一槽满值', () => {
    const m = P.dye.slotMultipliers;
    expect(m[0]).toBe(1);
    for (let i = 1; i < m.length; i += 1) expect(m[i]).toBeLessThan(m[i - 1]);
  });

  it('房间曲线单调：越往下房间越多、敌人越强', () => {
    const rooms = P.room.roomsPerLayer;
    const hp = P.room.layerHpScale;
    for (let i = 1; i < rooms.length; i += 1) {
      expect(rooms[i]).toBeGreaterThan(rooms[i - 1]);
      expect(hp[i]).toBeGreaterThan(hp[i - 1]);
    }
    expect(P.room.layerWaveScale[P.room.layerWaveScale.length - 1]).toBeGreaterThan(0);
  });

  it('撤离点：门槛与奖励自洽（低温点奖励低、高温点奖励高）', () => {
    expect(P.extraction.vent.maxTemperature).toBeLessThan(100);
    expect(P.extraction.hot.minTemperature).toBeGreaterThan(P.extraction.vent.maxTemperature);
    expect(P.extraction.hot.rewardMult).toBeGreaterThan(P.extraction.vent.rewardMult);
    expect(P.extraction.hidden.rewardMult).toBeGreaterThanOrEqual(P.extraction.hot.rewardMult);
    for (const def of Object.values(P.extraction)) {
      expect(def.lossRate).toBeGreaterThanOrEqual(0);
      expect(def.lossRate).toBeLessThan(1);
      expect(def.holdSec).toBeGreaterThan(0);
      expect(def.rewardMult).toBeGreaterThan(0);
    }
  });

  it('自检通过：没有手滑改出破坏体验的数值', () => {
    expect(validateBalance()).toEqual([]);
  });
});

describe('撤离点文案与配置同源', () => {
  it('desc 里的数字与 P.extraction 一致（改配置后文案不会对不上）', () => {
    const expectations: [string, RegExp][] = [
      ['vent', new RegExp(`<${P.extraction.vent.maxTemperature + 1}`)],
      ['quench', new RegExp(`${Math.round(P.extraction.quench.lossRate * 100)}%`)],
      ['stabilize', new RegExp(`${P.extraction.stabilize.reagentCost} 自由电子`)],
      ['hot', new RegExp(`>${P.extraction.hot.minTemperature}`)]
    ];
    for (const [kind, re] of expectations) {
      const def = EXTRACTION_DEFS[kind as keyof typeof EXTRACTION_DEFS];
      expect(def.desc, `${kind} 的 desc 没跟着配置走`).toMatch(re);
    }
    // 「双倍奖励」对应 rewardMult = 2：如果以后调成 3，这条会提醒改文案
    expect(P.extraction.hot.rewardMult).toBe(2);
    expect(EXTRACTION_DEFS.hot.desc).toContain('双倍');
  });
});
