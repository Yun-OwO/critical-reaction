/**
 * #46 多段伤害完整结算：玩家熔毁 3 段、Boss 熔毁 3 段、Boss AOE 2 段。
 *
 * 场景无法在 node 环境实例化（构造一次要完整 Phaser 启动），所以分两层取证：
 * 1）行为层：`damagePlayerState` 是场景唯一的结算入口。用「多段事件的总伤害」
 *    驱动真实结算，断言护盾精确吸收、跨电子溢出、死亡与玻璃大炮边界。
 * 2）契约层：锁定 GameScene 用 `damagePlayer(segments)` 表达段数，且受击无敌帧
 *    只拦普通单段受击 —— 这是「后几段不被同一 0.7s 无敌帧吞掉」的接线本身。
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { damagePlayerState, gameState, resetRun } from '../src/game/state/GameState';

const CHARGE = 100;

describe('#46 多段伤害结算（行为层）', () => {
  beforeEach(() => {
    resetRun();
  });

  it('玩家熔毁 3 段 = 总伤害 30：护盾精确吸收可用部分，余量进当前电子', () => {
    gameState.shieldCharge = 25;
    const result = damagePlayerState(30);

    expect(result.absorbed).toBe(25);
    expect(result.lostElectron).toBe(false);
    expect(result.died).toBe(false);
    expect(gameState.shieldCharge).toBe(0);
    expect(gameState.charge).toBe(100 - 5);
  });

  it('总伤害打穿当前电子后溢出到下一颗，不吞掉剩余段数', () => {
    gameState.valence = 3;
    gameState.maxValence = 3;
    gameState.charge = 15;
    gameState.chargeCapacity = CHARGE;
    const result = damagePlayerState(30); // 3 × 10

    expect(result.lostElectron).toBe(true);
    expect(result.died).toBe(false);
    expect(gameState.valence).toBe(2);
    expect(gameState.charge).toBe(85); // 15 - 30 + 100
  });

  it('总伤害超过全部价电子时恰好死亡（不因分段而多扣或少扣）', () => {
    gameState.valence = 2;
    gameState.maxValence = 2;
    gameState.charge = 100;
    gameState.chargeCapacity = CHARGE;
    const result = damagePlayerState(300); // 2 颗电子 + 当前电荷

    expect(result.died).toBe(true);
    expect(gameState.valence).toBe(0);
    expect(gameState.charge).toBe(0);
  });

  it('Boss AOE 2 段 = 总伤害 20：满盾刚好全吸收，不碰电荷', () => {
    gameState.shieldCharge = 20;
    const result = damagePlayerState(20);

    expect(result.absorbed).toBe(20);
    expect(result.died).toBe(false);
    expect(gameState.charge).toBe(100);
    expect(gameState.valence).toBe(1);
  });

  it('玻璃大炮代价按一次事件结算：部分吸收（25/30）仍只扣 1 颗价电子', () => {
    gameState.valence = 3;
    gameState.maxValence = 3;
    gameState.shieldCharge = 25;
    const result = damagePlayerState(30, { glassCannonPenalty: 1 });

    expect(result.absorbed).toBe(25);
    expect(result.died).toBe(false);
    expect(gameState.valence).toBe(2);
  });
});

describe('#46 多段伤害接线（契约层）', () => {
  const SCENE = readFileSync(new URL('../src/game/scenes/GameScene.ts', import.meta.url), 'utf8');

  it('玩家熔毁与 Boss 熔毁各以 3 段一次结算', () => {
    expect(SCENE.match(/this\.damagePlayer\(3\);/g) ?? []).toHaveLength(2);
  });

  it('Boss AOE 以 2 段一次结算', () => {
    expect(SCENE.match(/this\.damagePlayer\(2\);/g) ?? []).toHaveLength(1);
  });

  it('不再有同帧连续无参调用（旧写法会被第一段点亮的无敌帧吞掉）', () => {
    expect(SCENE).not.toMatch(/this\.damagePlayer\(\);\s*\n\s*this\.damagePlayer\(\);/);
  });

  it('受击无敌帧只拦单段受击，多段事件按总伤害整段结算', () => {
    const sig = 'private damagePlayer(segments = 1): void';
    const start = SCENE.indexOf(sig);
    expect(start).toBeGreaterThan(0);
    const end = SCENE.indexOf('private applyModeTint(): void', start);
    expect(end).toBeGreaterThan(start);
    const method = SCENE.slice(start, end);

    expect(method).toContain('if (segments <= 1 && this.playerHurtIFrameTimer > 0) return;');
    expect(method).toContain('const incoming = Math.round(10 * heatDmgMult) * segments;');
  });
});