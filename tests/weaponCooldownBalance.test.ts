import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BALANCE } from '../src/game/data/balance';
import { weapons } from '../src/game/data/weapons';

/**
 * 用户 m18021 第 3 条：两把武器的攻击 CD 由 balance.ts 统一决定
 * （baseAttackInterval × weaponCooldownMult[type]），近战更快、远程略慢。
 */
describe('武器攻击 CD 集中在 balance（用户 m18021 第 3 条）', () => {
  it('weapon.cooldown = baseAttackInterval × 对应形态系数', () => {
    const melee = weapons.find((w) => w.type === 'melee')!;
    const ranged = weapons.find((w) => w.type === 'ranged')!;
    expect(melee.cooldown).toBeCloseTo(
      BALANCE.combat.baseAttackInterval * BALANCE.combat.weaponCooldownMult.melee, 9);
    expect(ranged.cooldown).toBeCloseTo(
      BALANCE.combat.baseAttackInterval * BALANCE.combat.weaponCooldownMult.ranged, 9);
  });

  it('手感方向：近战更快（×0.85）、远程略慢（×1.1）', () => {
    expect(BALANCE.combat.weaponCooldownMult.melee).toBeLessThan(1);
    expect(BALANCE.combat.weaponCooldownMult.ranged).toBeGreaterThan(1);
    const melee = weapons.find((w) => w.type === 'melee')!;
    const ranged = weapons.find((w) => w.type === 'ranged')!;
    expect(melee.cooldown).toBeLessThan(ranged.cooldown);
  });

  it('attack() 的 CD 只从 weapon.cooldown 出发（源码级：没有第二处硬编码）', () => {
    const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(src).toContain('this.attackTimer = weapon.cooldown * (1 - speedPct / 100) * wmods.cooldownMult;');
  });
});
