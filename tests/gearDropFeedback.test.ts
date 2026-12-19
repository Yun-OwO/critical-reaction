/**
 * 局内装备拾取与撤离战报回归（#60 正确性审查）。
 *
 * - 背包满时掉落物会贴在磁吸半径内每帧尝试拾取：提示必须按掉落物节流，
 *   不能每帧刷粒子/提示音（审查 Major）。
 * - 撤离战报必须同时呈现入库与损失装备，损失 chip 带 lost 标记（审查 Minor）。
 * 直接调用 GameScene 的真实方法，只把反馈/音效替换成计数桩。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

type GameSceneModule = typeof import('../src/game/scenes/GameScene');
let GameScene: GameSceneModule['GameScene'];

interface GearDropStub {
  x: number;
  y: number;
  deniedAt?: number;
}

interface SceneView {
  announceGearDropDenied: (drop: GearDropStub, now: number) => void;
  extractionGearReport: (settled: { lost: string[]; banked: string[] }) => {
    rows: { label: string; value: string }[];
    gears: { id: string; lost: boolean }[];
  };
  feedbackPop: (...args: unknown[]) => void;
  playTone: (...args: unknown[]) => void;
}

function makeScene(): SceneView {
  return new GameScene() as unknown as SceneView;
}

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

describe('背包已满提示节流', () => {
  it('同一掉落物 800ms 内只提示一次，冷却结束后才允许再提示', () => {
    const scene = makeScene();
    const pop = vi.fn();
    const tone = vi.fn();
    scene.feedbackPop = pop;
    scene.playTone = tone;
    const drop: GearDropStub = { x: 120, y: 240 };

    scene.announceGearDropDenied(drop, 1000);
    expect(pop).toHaveBeenCalledOnce();
    expect(tone).toHaveBeenCalledOnce();

    // 60fps 的后续帧仍在冷却内：不再产生任何粒子/音频调用
    scene.announceGearDropDenied(drop, 1016);
    scene.announceGearDropDenied(drop, 1799);
    expect(pop).toHaveBeenCalledOnce();
    expect(tone).toHaveBeenCalledOnce();

    // 跨过 1000ms 冷却（params.scene.gearDropDeniedCooldownMs）才允许第二次提示
    scene.announceGearDropDenied(drop, 2000);
    expect(pop).toHaveBeenCalledTimes(2);
    expect(tone).toHaveBeenCalledTimes(2);
  });

  it('不同掉落物各自计时，互不吞掉提示', () => {
    const scene = makeScene();
    const pop = vi.fn();
    scene.feedbackPop = pop;
    scene.playTone = vi.fn();

    scene.announceGearDropDenied({ x: 0, y: 0 }, 1000);
    scene.announceGearDropDenied({ x: 40, y: 0 }, 1000);

    expect(pop).toHaveBeenCalledTimes(2);
  });
});

describe('撤离战报的装备清单', () => {
  it('入库与损失同时列出行数，损失 chip 标记 lost=true', () => {
    const scene = makeScene();

    const report = scene.extractionGearReport({ banked: ['armor-plate', 'core-lens'], lost: ['boots-spring'] });

    expect(report.rows).toEqual([
      { label: '入库装备', value: '2 件' },
      { label: '损失装备', value: '1 件' }
    ]);
    expect(report.gears).toEqual([
      { id: 'armor-plate', lost: false },
      { id: 'core-lens', lost: false },
      { id: 'boots-spring', lost: true }
    ]);
  });

  it('没有进出装备时两行都显示占位符，清单为空', () => {
    const scene = makeScene();

    const report = scene.extractionGearReport({ banked: [], lost: [] });

    expect(report.rows).toEqual([
      { label: '入库装备', value: '—' },
      { label: '损失装备', value: '—' }
    ]);
    expect(report.gears).toEqual([]);
  });
});