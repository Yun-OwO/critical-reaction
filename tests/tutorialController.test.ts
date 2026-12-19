import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type TutorialModule = typeof import('../src/game/tutorial/TutorialController');
type Controller = TutorialModule['TutorialController'];
type SceneArg = ConstructorParameters<Controller>[0];

/** 私有方法在原型上，可直接替换以隔离 Phaser UI/事件/完成副作用。 */
interface ControllerInternals {
  buildUi: () => void;
  registerEvents: () => void;
  showStep: (index: number) => void;
  complete: (skipped?: boolean) => void;
}

function stubPrivateMethods(cls: Controller) {
  const proto = cls.prototype as unknown as ControllerInternals;
  return {
    buildUi: vi.spyOn(proto, 'buildUi').mockImplementation(() => {}),
    registerEvents: vi.spyOn(proto, 'registerEvents').mockImplementation(() => {}),
    showStep: vi.spyOn(proto, 'showStep').mockImplementation(() => {}),
    complete: vi.spyOn(proto, 'complete').mockImplementation(() => {})
  };
}

let TutorialController: Controller;
let profileState: { tutorialDone: boolean };

// 该钩子要 vi.resetModules() 后动态 import TutorialController/ProfileState（连带重型依赖图），
// 全量并发下偶超 vitest 默认 10s 钩子超时（单跑 ~6s）。显式放宽到 30s，避免 flaky 掩盖真实回归。
beforeEach(async () => {
  // resumeStepIndex 是模块级状态；每个用例重置模块，从「首次进入」的真实起点开始。
  vi.resetModules();
  ({ TutorialController } = await import('../src/game/tutorial/TutorialController'));
  ({ profileState } = await import('../src/game/state/ProfileState'));
  profileState.tutorialDone = false;
}, 30000);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TutorialController 跨场景推进', () => {
  it('直接进入战斗时跳过大厅段，落到战斗段第一步', () => {
    const spies = stubPrivateMethods(TutorialController);
    const battle = new TutorialController({} as SceneArg, 'battle');

    battle.start();

    expect(spies.showStep).toHaveBeenCalledTimes(1);
    expect(spies.showStep).toHaveBeenCalledWith(3); // STEPS[0..2] 均为 lobby
    expect(spies.buildUi).toHaveBeenCalledTimes(1);
    expect(spies.registerEvents).toHaveBeenCalledTimes(1);
    expect(spies.complete).not.toHaveBeenCalled();
    expect(profileState.tutorialDone).toBe(false);
  });

  it('战斗段中途死亡回大厅 start 不完成教程；之后进战斗续接同一战斗步骤', () => {
    const spies = stubPrivateMethods(TutorialController);
    const scene = {} as SceneArg;

    // 首次进入战斗 → 大厅段被跳过，进度停在战斗段第 3 步（resumeStepIndex=3）
    new TutorialController(scene, 'battle').start();
    expect(spies.showStep).toHaveBeenLastCalledWith(3);

    spies.buildUi.mockClear();
    spies.registerEvents.mockClear();
    spies.showStep.mockClear();
    spies.complete.mockClear();

    // 死亡回大厅：大厅已无适用步骤，必须原地返回，不能顺手 complete
    new TutorialController(scene, 'lobby').start();

    expect(spies.complete).not.toHaveBeenCalled();
    expect(spies.buildUi).not.toHaveBeenCalled();
    expect(spies.registerEvents).not.toHaveBeenCalled();
    expect(spies.showStep).not.toHaveBeenCalled();
    expect(profileState.tutorialDone).toBe(false);

    // 进度未被耗尽：再进战斗能续接同一战斗步骤，而不是从头或直接完成
    new TutorialController(scene, 'battle').start();
    expect(spies.showStep).toHaveBeenCalledTimes(1);
    expect(spies.showStep).toHaveBeenCalledWith(3);
    expect(spies.complete).not.toHaveBeenCalled();
  });
});