/**
 * 投资系统接线对账（T14）。
 *
 * 背景：审计发现整个「定向投资 → 色谱图鉴」是**死代码**——
 * `investCoupons` / `unlockedSpectrum` / `nextSpectrumGoal` /
 * `SPECTRUM_ENTRIES` 在 shop.ts 里定义得完整，但 GameScene 与 ProfileState
 * **零引用**。也就是说路线图承诺的「局内投资换跨局解锁」在运行时根本不存在。
 *
 * 这些断言保证它不再退化成死代码，并锁住「死亡作废、撤离才兑现」的代价结构。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SPECTRUM_ENTRIES,
  investCoupons,
  nextSpectrumGoal,
  unlockedSpectrum
} from '../src/game/data/shop';

const ROOT = resolve(__dirname, '..');
const game = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const profile = readFileSync(resolve(ROOT, 'src/game/state/ProfileState.ts'), 'utf8');

describe('T14 投资系统已接线（不再是死代码）', () => {
  it('GameScene 提供玩家可触发的投入入口', () => {
    expect(game, '必须有 investCoupons 方法供玩家调用').toMatch(/private investCoupons\(/);
  });

  it('投入扣的是局内券，而不是凭空消失', () => {
    expect(game).toMatch(/gameState\.coupons\s*-=\s*spend/);
  });

  it('本局投入单独记账，随局重置', () => {
    expect(game).toMatch(/investedThisRun\s*\+=/);
  });

  it('累计额写在局外档案（跨局继承，不随死亡清零）', () => {
    expect(profile, 'ProfileState 必须持久化 totalInvested').toMatch(/totalInvested/);
    expect(game).toMatch(/profileState\.totalInvested\s*\+=/);
  });

  it('存档读取与写入都包含 totalInvested', () => {
    const writes = (profile.match(/totalInvested/g) ?? []).length;
    // 至少：接口声明、初始值、读取、保存、类型引用
    expect(writes).toBeGreaterThanOrEqual(5);
  });

  it('解锁进度被真实读取（不是只定义不用）', () => {
    expect(game).toMatch(/unlockedSpectrum\(/);
    expect(game).toMatch(/nextSpectrumGoal\(/);
  });

  it('投资台随房间一起清理，不残留到下一间', () => {
    expect(game).toMatch(/investStand\?\.view\.destroy\(\)/);
  });
});

describe('T14 投资的经济学约束', () => {
  it('1 券 → 1 储备，不打折', () => {
    const r = investCoupons(0, 50, false);
    expect(r.spent).toBe(1);
    const all = investCoupons(0, 50, true);
    expect(all.spent).toBe(50);
  });

  it('没券时投入为 0', () => {
    expect(investCoupons(0, 0, true).spent).toBe(0);
  });

  it('投入不会扣成负数', () => {
    const r = investCoupons(0, -10, true);
    expect(r.spent).toBe(0);
  });

  it('解锁是累计额的阶梯函数', () => {
    expect(unlockedSpectrum(0).length).toBe(0);
    const first = SPECTRUM_ENTRIES[0];
    expect(unlockedSpectrum(first.cost - 1)).toHaveLength(0);
    expect(unlockedSpectrum(first.cost)).toHaveLength(1);
  });

  it('累计额单调：投入越多，解锁只增不减', () => {
    let prev = 0;
    for (let t = 0; t <= 900; t += 25) {
      const n = unlockedSpectrum(t).length;
      expect(n).toBeGreaterThanOrEqual(prev);
      prev = n;
    }
  });

  it('全解锁后 nextSpectrumGoal 为 null', () => {
    expect(nextSpectrumGoal(0)).not.toBeNull();
    expect(nextSpectrumGoal(99999)).toBeNull();
  });

  it('图鉴门槛递增（不会出现后面比前面便宜的解锁）', () => {
    const costs = SPECTRUM_ENTRIES.map((e) => e.cost);
    for (let i = 1; i < costs.length; i += 1) {
      expect(costs[i]).toBeGreaterThan(costs[i - 1]);
    }
  });
});