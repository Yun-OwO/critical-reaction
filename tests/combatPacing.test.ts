import { describe, expect, it } from 'vitest';
import { P } from '../src/config/params';
import { dashRampSpeed, singleDashRecovery } from '../src/game/combat/dashProfile';
import { enemyElectronCount } from '../src/game/combat/enemyElectrons';
import { COMBAT_POOL, getLayerHpScale, getLayerSpeedScale } from '../src/game/data/rooms';
import { getWeapon, weaponLevelBonus, MAX_WEAPON_LEVEL } from '../src/game/data/weapons';

describe('基础战斗节奏', () => {
  it('单冲抵扣窗口时间，负载仍有代价，缩减不产生负冷却', () => {
    const d = P.dash;
    const recover = (cd: number) => singleDashRecovery(cd, d.windowSec, d.singleRecoveryRate);
    expect(recover(d.cooldownSec)).toBeGreaterThan(0);
    expect(recover(d.cooldownSec)).toBeLessThan(d.cooldownSec);
    expect(recover(d.cooldownSec * 1.5)).toBeGreaterThan(recover(d.cooldownSec));
    expect(recover(0)).toBe(0);
  });
  it('最早可接二段时，一段已明显提速；二段仍有峰速巡航', () => {
    const d = P.dash;
    expect(dashRampSpeed(d.nextReadySec, d.rampInSec, 0, d.velocity)).toBeGreaterThan(d.velocity * .75);
    expect(d.rampInSec).toBeLessThan(Math.min(d.motionSec, d.secondMotionSec));
    expect(d.secondVelocity).toBeGreaterThan(d.velocity);
  });
  it('精英的额外耐久在低层已经生效，不靠抬高普通追击者门槛', () => {
    const chaser = COMBAT_POOL.find(e => e.kind === 'chaser')!;
    const hp = chaser.baseHp * getLayerHpScale(1);
    const normal = enemyElectronCount(chaser.kind, Math.round(hp), 1, false);
    expect(normal).toBe(P.combat.minEnemyElectrons);
    expect(enemyElectronCount(chaser.kind, Math.round(hp * 2), 1, true)).toBeGreaterThan(normal);
    expect(enemyElectronCount(chaser.kind, Math.round(hp), 1, true)).toBeGreaterThan(normal);
  });
  it('追击者先压到近身，射手和重甲分批抵达', () => {
    for (const layer of [1, 2, 3]) {
      const speed = (kind: 'chaser' | 'ranged' | 'tank') =>
        COMBAT_POOL.find(e => e.kind === kind)!.baseSpeed + getLayerSpeedScale(layer);
      expect(speed('chaser')).toBeGreaterThan(speed('ranged'));
      expect(speed('ranged')).toBeGreaterThan(speed('tank'));
    }
  });
  it('满级裸武器仍保留近战的频率优势和蓄力选择', () => {
    const mods = weaponLevelBonus(MAX_WEAPON_LEVEL);
    const melee = getWeapon('platinum-knife').cooldown * mods.cooldownMult;
    const ranged = getWeapon('reaction-cannon').cooldown * mods.cooldownMult;
    expect(melee).toBeGreaterThan(P.combat.specialChargeSec);
    expect(melee).toBeLessThan(ranged);
    expect(mods.damageMult / mods.cooldownMult).toBeGreaterThan(1);
  });
});
