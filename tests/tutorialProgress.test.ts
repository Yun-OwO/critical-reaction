import { describe, expect, it } from 'vitest';
import { findSceneStep } from '../src/game/tutorial/tutorialProgress';

const steps = [{where:'lobby'}, {where:'lobby'}, {where:'battle'}, {where:'battle'}] as const;
describe('教程跨场景进度', () => {
  it('战斗进度返回大厅没有适用步骤，但不耗尽或完成战斗段', () => {
    expect(findSceneStep(steps, 2, 'lobby')).toBeNull();
    expect(findSceneStep(steps, 2, 'battle')).toBe(2);
  });
  it('直接进入战斗时仅跳过大厅段', () => {
    expect(findSceneStep(steps, 0, 'battle')).toBe(2);
    expect(findSceneStep(steps, 1, 'lobby')).toBe(1);
  });
});
