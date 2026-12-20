import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { P } from '../src/config/params';
import { gameState, resetRun } from '../src/game/state/GameState';
import { mobileInput, resetMobileInput, resetQueuedActions } from '../src/game/input/mobileInput';

// 直接调用场景输入与判定实现；只替换声音、绘制、物理执行端。
interface CombatScene {
  bindCombatKeys(keyboard: unknown): void;
  clearCombatInputs(): void;
  advanceHitStop(playerDt: number, realDt: number): boolean;
  flushCombatInputs(): void;
  requestDash(): void;
  requestAttack(): void;
  rangedAttack(base: number, target?: unknown): void;
  spinSlash(): void;
  laserAttack(angle: number): void;
  updateProjectiles(dt: number): void;
  attackTimer: number;
  dashCount: number;
  dashNextReadyTimer: number;
  mouseAttackHeld: boolean;
  projectiles: Array<{ x: number; y: number; primary?: boolean }>;
  boss: { view: { visible: boolean; x: number; y: number } } | null;
}
let Scene: new () => unknown;
beforeAll(async () => { Scene = (await import('../src/game/scenes/GameScene')).GameScene; }, 60_000);
beforeEach(() => { resetRun(); resetMobileInput(); });
afterEach(() => { resetMobileInput(); });

function combat() {
  const keys = new Map<string | number, Phaser.Events.EventEmitter & { isDown: boolean }>();
  const keyboard = { addKey(id: string | number) {
    const key = Object.assign(new Phaser.Events.EventEmitter(), { isDown: false });
    keys.set(id, key);
    return key;
  } };
  function key(edge: 'down' | 'up', id: string | number = Phaser.Input.Keyboard.KeyCodes.SPACE) {
    const k = keys.get(id)!;
    k.isDown = edge === 'down';
    k.emit(edge);
  }
  const cinematic = { hitStopActive: false, hitStop: vi.fn(), tickHitStop: vi.fn() };
  const scene = Object.assign(new Scene() as CombatScene, {
    physics: { world: { pause: vi.fn(), resume: vi.fn() } },
    input: { mousePointer: { leftButtonDown: () => scene.mouseAttackHeld } },
    fxKit: { cinematic }, player: { x: 120, y: 120 },
    attack: vi.fn(), doDash: vi.fn(), specialAttack: vi.fn(), toggleMode: vi.fn(), switchWeapon: vi.fn(),
    feedbackPop: vi.fn(), pulseHud: vi.fn(), playTone: vi.fn(), playSfx: vi.fn(), cameraShake: vi.fn(),
    clearSpecialChargeFx: vi.fn(), updateSpecialChargeFx: vi.fn(), updateSpecialChargePulse: vi.fn(),
    muzzleFlash: vi.fn(), lungePlayer: vi.fn(), hitBoss: vi.fn(), impactHitAt: vi.fn(),
    lastDirection: { x: 1, y: 0 }, worldWidth: 1000, worldHeight: 1000,
    hasBoon: () => false, reactionDamageMult: () => 1, fireMultiProjectiles: vi.fn(),
    weaponMods: { rangeMult: 1, damageMult: 1, aoeMult: 1 }, electronState: { damageMult: 1 }
  });
  scene.bindCombatKeys(keyboard);
  function frame(dt: number) {
    if (scene.advanceHitStop(dt, dt)) return;
    scene.flushCombatInputs();
    resetQueuedActions();
  }
  return { scene, frame, key, cinematic };
}

describe('战斗边沿与缓冲', () => {
  it('定格用真实时间，攻击冷却用玩家时间，解冻帧一次恢复、一次扣时', () => {
    const { scene, cinematic } = combat();
    scene.attackTimer = .2;
    cinematic.hitStopActive = true;
    expect(scene.advanceHitStop(.01, .04)).toBe(true);
    expect(scene.advanceHitStop(.01, .04)).toBe(true);
    cinematic.tickHitStop.mockImplementationOnce(() => { cinematic.hitStopActive = false; });
    expect(scene.advanceHitStop(.01, .04)).toBe(false);
    expect(cinematic.tickHitStop).toHaveBeenLastCalledWith(.04);
    expect(scene.attackTimer).toBeCloseTo(.17);
    expect(scene.physics.world.pause).toHaveBeenCalledTimes(1);
    expect(scene.physics.world.resume).toHaveBeenCalledTimes(1);
  });

  it('空格和触摸在相邻帧间完成按下松开，仍各给一次普攻，不误报电子不足', () => {
    const { scene, frame, key } = combat();
    gameState.freeElectrons = 0;
    key('down'); key('up'); frame(.02); frame(.02);
    expect(scene.attack).toHaveBeenCalledTimes(1);
    mobileInput.attackHeld = true; mobileInput.attackHeld = false; frame(.02); frame(.02);
    expect(scene.attack).toHaveBeenCalledTimes(2);
    expect(scene.playSfx).not.toHaveBeenCalledWith('deny');
  });

  it('只有意图蓄力才拒绝，同次长按只响一次，空闲帧不连续发送取消', () => {
    const { scene, frame, key } = combat();
    gameState.freeElectrons = 0;
    key('down'); frame(.02); expect(scene.playSfx).not.toHaveBeenCalled();
    frame(P.combat.specialChargeSec); frame(.03); key('up'); frame(.01); frame(.01);
    expect(scene.playSfx).toHaveBeenCalledExactlyOnceWith('deny');
    expect(scene.clearSpecialChargeFx).not.toHaveBeenCalled();
    expect(scene.specialAttack).not.toHaveBeenCalled();
  });

  it('定格前开始蓄力、定格中满蓄松开，结束只放一次特殊攻击，不夹带普攻', () => {
    const { scene, frame, key, cinematic } = combat();
    gameState.freeElectrons = 2;
    key('down'); frame(P.combat.specialChargeSec - .05);
    cinematic.hitStopActive = true; frame(.06); key('up'); frame(.01);
    expect(scene.specialAttack).not.toHaveBeenCalled();
    cinematic.hitStopActive = false; frame(.01); frame(.02);
    expect(scene.specialAttack).toHaveBeenCalledTimes(1);
    expect(scene.clearSpecialChargeFx).toHaveBeenCalledExactlyOnceWith(true);
    expect(scene.attack).not.toHaveBeenCalled();
  });

  it('解冻时补发轻点、切换和冲刺，同帧重复输入只兑现一次', () => {
    const { scene, frame, key, cinematic } = combat();
    cinematic.hitStopActive = true;
    key('down'); key('up'); key('down', 'Q'); key('up', 'Q');
    mobileInput.modeQueued = mobileInput.dashQueued = true;
    scene.requestAttack(); scene.requestDash(); frame(.05); frame(.02);
    expect(scene.doDash).not.toHaveBeenCalled(); expect(scene.attack).not.toHaveBeenCalled();
    cinematic.hitStopActive = false; frame(.02); frame(.02);
    for (const action of [scene.attack, scene.doDash, scene.toggleMode, scene.switchWeapon]) {
      expect(action).toHaveBeenCalledTimes(1);
    }
  });

  it('鼠标在 CD 尾部按住可补发，跨帧超出窗口也不会把已接受的输入吃掉', () => {
    const { scene, frame } = combat();
    scene.attackTimer = P.feedback.attackBufferSec + .01; scene.requestAttack();
    frame(.1); expect(scene.attack).not.toHaveBeenCalled();
    scene.mouseAttackHeld = true;
    scene.attackTimer = P.feedback.attackBufferSec;
    scene.requestAttack(); scene.requestAttack(); frame(.04);
    expect(scene.attack).not.toHaveBeenCalled();
    frame(P.feedback.attackBufferSec); scene.mouseAttackHeld = false; frame(.01);
    expect(scene.attack).toHaveBeenCalledTimes(1);
  });

  it('二段冲刺缓冲必须等最小间隔结束，不能早冲也不在一段结束后丢失', () => {
    const { scene, frame } = combat();
    scene.dashCount = 1; scene.dashNextReadyTimer = P.feedback.dashBufferSec;
    scene.requestDash(); frame(.01); expect(scene.doDash).not.toHaveBeenCalled();
    scene.dashNextReadyTimer = 0; frame(.01); frame(.01);
    expect(scene.doDash).toHaveBeenCalledTimes(1);
  });

  it('切换面板或重开后丢弃上一轮缓冲和迟到的空格松开', () => {
    const { scene, frame, key, cinematic } = combat();
    cinematic.hitStopActive = true;
    key('down'); frame(.02); scene.requestDash(); scene.requestAttack();
    mobileInput.attackHeld = true; mobileInput.attackHeld = false; resetMobileInput();
    scene.clearCombatInputs(); key('up'); cinematic.hitStopActive = false; frame(.02);
    expect(scene.attack).not.toHaveBeenCalled(); expect(scene.doDash).not.toHaveBeenCalled();
  });
});

describe('命中节奏，不改伤害次数', () => {
  it('激光空放不定格，持续贴住 Boss 多次判定只产生一次重击', () => {
    const { scene, cinematic } = combat();
    const ticks: Array<() => void> = [];
    const shape = { setDepth() { return this; }, setBlendMode() { return this; }, setOrigin() { return this; },
      setDisplaySize: vi.fn(), setRotation: vi.fn(), add: vi.fn() };
    Object.assign(scene, {
      time: { delayedCall: vi.fn(), addEvent: ({ callback }: { callback: () => void }) => ticks.push(callback) },
      add: { container: () => shape, rectangle: () => shape }
    });
    scene.laserAttack(0);
    const beam = ticks[1];
    beam(); beam(); expect(cinematic.hitStop).not.toHaveBeenCalled();
    scene.boss = { view: { x: 220, y: 120, visible: true } };
    for (let i = 0; i < 10; i++) beam();
    expect(scene.hitBoss.mock.calls.length).toBeGreaterThan(1);
    expect(cinematic.hitStop).toHaveBeenCalledExactlyOnceWith(P.feedback.heavyHitStopSec);
  });

  it('主炮发射时不定格，触及目标才给一次轻击；附加弹只结算命中', () => {
    const { scene, cinematic } = combat();
    scene.rangedAttack(18); scene.updateProjectiles(.01);
    expect(cinematic.hitStop).not.toHaveBeenCalled();
    const primary = scene.projectiles[0];
    scene.projectiles.push({ ...primary, primary: false });
    scene.boss = { view: { x: primary.x, y: primary.y, visible: true } };
    scene.updateProjectiles(.01); scene.updateProjectiles(.01);
    expect(scene.hitBoss).toHaveBeenCalledTimes(2);
    expect(cinematic.hitStop).toHaveBeenCalledExactlyOnceWith(P.feedback.lightHitStopSec);
    expect(scene.playSfx).toHaveBeenCalledWith('hit-light');
  });

  it.each([0, 1, 3])('旋斩前 %i 段挥空：命中回调不减，首次实际命中只重停一次', (misses) => {
    const { scene, cinematic } = combat();
    const scheduled: Array<() => void> = [];
    const shape = { setDepth() { return this; }, setBlendMode() { return this; }, add: vi.fn(),
      fillStyle: vi.fn(), fillRoundedRect: vi.fn(), fillCircle: vi.fn() };
    Object.assign(scene, {
      cameras: { main: { scrollX: 0, scrollY: 0, width: 800, height: 600 } },
      time: { delayedCall: (_ms: number, fn: () => void) => scheduled.push(fn), addEvent: vi.fn() },
      add: { container: () => shape, circle: () => shape, graphics: () => shape }, tweens: { add: vi.fn() }
    });
    scene.boss = { view: { x: 150, y: 120, visible: false } };
    scene.spinSlash();
    expect(scheduled).toHaveLength(3);
    scheduled.slice().forEach((fn, i) => { scene.boss!.view.visible = i >= misses; fn(); });
    expect(scene.hitBoss).toHaveBeenCalledTimes(3 - misses);
    expect(cinematic.hitStop).toHaveBeenCalledTimes(misses === 3 ? 0 : 1);
    if (misses < 3) expect(cinematic.hitStop).toHaveBeenCalledWith(P.feedback.heavyHitStopSec);
  });
});
