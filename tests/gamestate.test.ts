import { beforeEach, describe, expect, it } from 'vitest';
import {
  damagePlayerState,
  gainFreeElectrons,
  gameState,
  resetRun
} from '../src/game/state/GameState';

describe('electron economy', () => {
  beforeEach(() => {
    resetRun();
  });

  it('starts with zero free electrons', () => {
    expect(gameState.freeElectrons).toBe(0);
    expect(gameState.maxFreeElectrons).toBe(5); // v0.2 基础上限 5
  });

  it('accumulates free electrons', () => {
    gainFreeElectrons(1);
    gainFreeElectrons(1);
    expect(gameState.freeElectrons).toBe(2);
  });

  it('caps free electrons at the maximum', () => {
    gainFreeElectrons(5);
    expect(gameState.freeElectrons).toBe(gameState.maxFreeElectrons);
  });
});

describe('player damage and death', () => {
  beforeEach(() => {
    resetRun();
  });

  it('reduces charge without losing electrons on small damage', () => {
    const result = damagePlayerState(10);
    expect(result.lostElectron).toBe(false);
    expect(result.died).toBe(false);
    expect(gameState.charge).toBe(90);
    expect(gameState.valence).toBe(1);
  });

  it('loses a valence electron when charge is depleted', () => {
    gameState.charge = 15;
    const result = damagePlayerState(10);
    expect(result.lostElectron).toBe(false);
    expect(gameState.charge).toBe(5);

    const second = damagePlayerState(10);
    expect(second.lostElectron).toBe(true);
    expect(second.died).toBe(true);
    expect(gameState.valence).toBe(0);
    expect(gameState.charge).toBe(0);
  });

  it('dies only after all valence electrons break', () => {
    gameState.maxValence = 3;
    gameState.valence = 3;
    gameState.charge = 100;
    gameState.chargeCapacity = 100;

    let died = false;
    let hits = 0;
    while (!died && hits < 100) {
      died = damagePlayerState(10).died;
      hits += 1;
    }
    expect(died).toBe(true);
    expect(gameState.valence).toBe(0);
    expect(gameState.charge).toBe(0);
    expect(hits).toBe(30);
  });

  it('护盾电荷先于电荷吸收伤害：精确吸收可用部分，余量进电荷', () => {
    gameState.shieldCharge = 250;
    const result = damagePlayerState(150);
    expect(gameState.shieldCharge).toBe(100);
    expect(gameState.charge).toBe(100);
    expect(gameState.valence).toBe(1);
    expect(result.died).toBe(false);
  });

  it('护盾不足时把余量完整传给电荷', () => {
    gameState.shieldCharge = 80;
    damagePlayerState(120);
    expect(gameState.shieldCharge).toBe(0);
    expect(gameState.charge).toBe(60);
    expect(gameState.valence).toBe(1);
  });

  it('shieldCharge 为负时吸收量不为负（先夹到 0，伤害不再放大）', () => {
    gameState.shieldCharge = -5; // 外部错误状态，不应被当成负护盾放大伤害
    damagePlayerState(10);
    expect(gameState.shieldCharge).toBe(0);
    expect(gameState.charge).toBe(90);
  });

  it('自损绕开护盾：护盾不被消耗，代价直接进电荷', () => {
    gameState.shieldCharge = 10;
    gameState.charge = 100;
    damagePlayerState(0.4, { bypassShield: true });
    expect(gameState.shieldCharge).toBe(10);
    expect(gameState.charge).toBeCloseTo(99.6, 9);
  });

  it('不传 bypassShield 时，同额伤害仍按普通护盾行为先吸收', () => {
    gameState.shieldCharge = 10;
    gameState.charge = 100;
    damagePlayerState(4);
    expect(gameState.shieldCharge).toBe(6);
    expect(gameState.charge).toBe(100);
  });

  it('ignores zero or negative damage', () => {
    const result = damagePlayerState(0);
    expect(result.lostElectron).toBe(false);
    expect(result.died).toBe(false);
    expect(gameState.charge).toBe(100);
  });

  it('resetRun restores full charge after death', () => {
    damagePlayerState(100);
    expect(gameState.valence).toBe(0);
    resetRun();
    expect(gameState.valence).toBe(1);
    expect(gameState.charge).toBe(100);
    expect(gameState.chargeCapacity).toBe(100);
  });
});

/**
 * 玻璃大炮（h-pass-glass）与连续护盾的交互。
 *
 * 用户拍板：「完全吸收则不扣价电子」。代价在 `damagePlayerState` 内按真实吸收量结算，
 * 这里直接驱动真实结算（不复制护盾换算），断言 `absorbed` 与结算后的电子状态。
 */
describe('玻璃大炮与连续护盾', () => {
  beforeEach(() => {
    resetRun();
  });

  it('护盾完整吸收命中：absorbed 等于全额，不付代价，电子不变', () => {
    gameState.shieldCharge = 100;
    const chargeBefore = gameState.charge;
    const valenceBefore = gameState.valence;

    const result = damagePlayerState(10, { glassCannonPenalty: 1 });

    expect(result.absorbed).toBe(10);
    expect(result.lostElectron).toBe(false);
    expect(gameState.charge).toBe(chargeBefore);
    expect(gameState.valence).toBe(valenceBefore);
  });

  it('伤害穿透护盾：实际落地的部分触发代价，额外失去 1 颗价电子并保持满电荷', () => {
    gameState.maxValence = 3;
    gameState.valence = 3;
    gameState.charge = 100;
    gameState.chargeCapacity = 100;
    gameState.shieldCharge = 5;

    const result = damagePlayerState(10, { glassCannonPenalty: 1 });

    expect(result.absorbed).toBe(5);
    expect(result.absorbed).toBeLessThan(10);
    expect(result.lostElectron).toBe(false);
    expect(gameState.valence).toBe(2);
    // 代价扣完后，剩下的那颗电子按满电荷继续（旧版等价于回满 HP）
    expect(gameState.charge).toBe(gameState.chargeCapacity);
  });

  it('溢出击碎价电子（电荷差额可能为 0）仍付代价', () => {
    // 电荷清零后循环又补满下一颗，差额恰好为 0 —— 仍必须算作真正受伤
    gameState.maxValence = 3;
    gameState.valence = 3;
    gameState.charge = 100;
    gameState.chargeCapacity = 100;

    const result = damagePlayerState(100, { glassCannonPenalty: 1 });

    expect(result.absorbed).toBe(0);
    expect(result.lostElectron).toBe(true);
    expect(gameState.valence).toBe(1); // 3 - 1（击碎）- 1（玻璃大炮）
    expect(gameState.charge).toBe(gameState.chargeCapacity);
  });

  it('穿透致死：伤害本身耗尽价电子时结算死亡，代价不再叠加', () => {
    gameState.maxValence = 2;
    gameState.valence = 2;
    gameState.charge = 100;
    gameState.chargeCapacity = 100;
    gameState.shieldCharge = 5;

    const result = damagePlayerState(250, { glassCannonPenalty: 1 });

    expect(result.absorbed).toBe(5);
    expect(result.died).toBe(true);
    expect(gameState.valence).toBe(0);
    expect(gameState.charge).toBe(0);
  });

  it('未装备玻璃大炮时，穿透命中只走普通伤害', () => {
    gameState.maxValence = 3;
    gameState.valence = 3;
    gameState.charge = 100;
    gameState.chargeCapacity = 100;
    gameState.shieldCharge = 5;

    const result = damagePlayerState(10);

    expect(result.absorbed).toBe(5);
    expect(result.lostElectron).toBe(false);
    expect(gameState.valence).toBe(3);
    expect(gameState.charge).toBe(95);
  });
});
