/**
 * #101：UIScene 关闭时共享触屏状态必须整体中立化。
 *
 * 真实缺陷：UIScene 的 create 只复位 joystickPointerId/attackPointerId，
 * SHUTDOWN 只摘监听，共享的 mobileInput 仍保留 active/moveX/moveY/attackHeld
 * 与四个单次动作队列。场景切换后 LobbyScene（moveX/moveY、interactQueued）与
 * GameScene（active、attackHeld、dash/mode/weaponSwitch 队列）直接消费这些字段，
 * 于是角色在新场景里继续沿旧方向移动、持续攻击，或补发上一场景的旧动作。
 *
 * 本用例构造真实 UIScene 实例并执行真实 create()，让 SHUTDOWN 注册走生产路径；
 * 先污染全部 8 个字段，再 emit 真实 Phaser 场景 SHUTDOWN 事件，逐字段断言中立。
 * 另确认 create 对两个 pointer id 的既有复位没有被改坏。
 */
import { describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { UIScene } from '../src/game/scenes/UIScene';
import { mobileInput } from '../src/game/input/mobileInput';

/** create() 里的显示对象只需可链式调用；本用例不断言它们的绘制行为。 */
function chainable(): unknown {
  let proxy: unknown;
  const fn = (): unknown => proxy;
  proxy = new Proxy(fn, {
    get: (_target, prop) => {
      if (prop === Symbol.toPrimitive) return () => 0;
      // 避免被 Promise 同化；其余属性一律返回桩自身以支持任意链式调用。
      if (prop === 'then') return undefined;
      return proxy;
    },
    apply: () => proxy
  });
  return proxy;
}

/** create() 会触达的场景字段：这里按最小面桩化，事件用真实 Phaser 事件发射器。 */
interface UiSceneHarness {
  events: Phaser.Events.EventEmitter;
  scale: { width: number; height: number; on: () => void; off: () => void };
  add: unknown;
  textures: unknown;
  children: unknown;
  game: { events: { on: () => void; off: () => void } };
  buildTouchControls: () => void;
  setTouchControlsVisible: () => void;
  refresh: () => void;
  buildVignette: () => unknown;
  joystickPointerId: number;
  attackPointerId: number;
  create: () => void;
}

function createScene(): { scene: UIScene; view: UiSceneHarness } {
  const scene = new UIScene();
  const view = scene as unknown as UiSceneHarness;
  view.events = new Phaser.Events.EventEmitter();
  view.scale = { width: 1280, height: 720, on: () => {}, off: () => {} };
  view.add = chainable();
  view.textures = chainable();
  view.children = chainable();
  view.game = { events: { on: () => {}, off: () => {} } };
  // buildTouchControls/refresh 依赖完整渲染管线，与本缺陷无关，桩掉以隔离。
  view.buildTouchControls = () => {};
  view.setTouchControlsVisible = () => {};
  view.refresh = () => {};
  // 渐晕要烘焙纹理，与本缺陷无关，桩成链式对象。
  view.buildVignette = () => chainable();
  return { scene, view };
}

/** 模拟玩家在 UIScene 存续期间留下的全部触屏状态。 */
function polluteMobileInput(): void {
  mobileInput.active = true;
  mobileInput.moveX = -0.7;
  mobileInput.moveY = 0.4;
  mobileInput.attackHeld = true;
  mobileInput.dashQueued = true;
  mobileInput.modeQueued = true;
  mobileInput.interactQueued = true;
  mobileInput.weaponSwitchQueued = true;
}

describe('#101 UIScene SHUTDOWN 中立化共享触屏状态', () => {
  it('真实 SHUTDOWN 回调清除移动/攻击与四个单次动作队列', () => {
    const { scene, view } = createScene();
    view.create();
    polluteMobileInput();
    // 前提守卫：事件未触发前，污染值确实存在（防止断言因污染没生效而假通过）。
    // 8 个字段全部守卫：否则删掉某条污染赋值后，对应断言会因「本来就是默认值」而假通过。
    expect(mobileInput.active).toBe(true);
    expect(mobileInput.moveX).toBe(-0.7);
    expect(mobileInput.moveY).toBe(0.4);
    expect(mobileInput.attackHeld).toBe(true);
    expect(mobileInput.dashQueued).toBe(true);
    expect(mobileInput.modeQueued).toBe(true);
    expect(mobileInput.interactQueued).toBe(true);
    expect(mobileInput.weaponSwitchQueued).toBe(true);
    // 接线守卫：UIScene 注册 1 个 SHUTDOWN once，HudCache 构造时也注册 1 个，
    // 因此 create 后监听数应 ≥2；若 UIScene 漏注册，这里先失败，不靠字段断言间接兜。
    expect(view.events.listenerCount(Phaser.Scenes.Events.SHUTDOWN)).toBeGreaterThanOrEqual(2);

    scene.events.emit(Phaser.Scenes.Events.SHUTDOWN);

    expect(mobileInput.active).toBe(false);
    expect(mobileInput.moveX).toBe(0);
    expect(mobileInput.moveY).toBe(0);
    expect(mobileInput.attackHeld).toBe(false);
    expect(mobileInput.dashQueued).toBe(false);
    expect(mobileInput.modeQueued).toBe(false);
    expect(mobileInput.interactQueued).toBe(false);
    expect(mobileInput.weaponSwitchQueued).toBe(false);
  });

  it('create 仍复位两个 pointer id（既有行为未被改坏）', () => {
    const { view } = createScene();
    view.joystickPointerId = 7;
    view.attackPointerId = 9;

    view.create();

    expect(view.joystickPointerId).toBe(-1);
    expect(view.attackPointerId).toBe(-1);
  });
});