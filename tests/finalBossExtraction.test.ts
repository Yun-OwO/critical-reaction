/**
 * 终极 Boss 房的两条收尾路径（2026-12-12 用户上报）：
 *
 *  1. 「撤离门交互没反应」——最终 Boss 清房后会立起撤离立柱，但 `updateExtraction`
 *     当时只认 `currentRoomType === 'extraction'`，于是判定框在、文案在、按 E 什么都不发生；
 *  2. 「终极 Boss 失败保护未生效」——`hiddenProtection` 只判 `extractionDef.id === 'hidden'`，
 *     而 `pickExtraction` 按设计（m17949）永不返回 hidden，终极房又恰好走的是它，
 *     于是这段保护在真实流程里**永远不成立**（只有测试注入才能走到）。
 *
 * 这里直接驱动真实的 `updateExtraction` / `settleDeathOnce`，用最小替身补齐
 * Phaser 运行时缺失的字段（其余字段全是生产逻辑在读）。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { gameState, resetRun } from '../src/game/state/GameState';
import { profileState } from '../src/game/state/ProfileState';
import { defaultLoadout, emptyWornGear } from '../src/game/data/gear';
import { EXTRACTION_DEFS } from '../src/game/data/rooms';
import { mobileInput, resetQueuedActions } from '../src/game/input/mobileInput';

interface SceneView {
  roomDef?: { type: string };
  extractionDef: { id: string; holdSeconds: number; reagentCost: number };
  extractionEnabled: boolean;
  extractZone: { getBounds: () => Phaser.Geom.Rectangle } | null;
  extractionText: { setText: (t: string) => void; setAlpha: (a: number) => void } | null;
  extractionIcon: null;
  interactKey: { _justDown: boolean };
  player: { x: number; y: number };
  extractionPressureTimer: number;
  runSettled: boolean;
  playerDying: boolean;
  /** 参数单位是**秒**（调用点传 dt = delta / 1000）。 */
  updateExtraction: (deltaSec: number) => void;
  settleDeathOnce: () => void;
  refreshExtractionDef: () => void;
}

let GameScene: new () => unknown;

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

/** 造一个能跑 `updateExtraction` 的最小场景：玩家站在撤离点正中间，触屏交互已排队。 */
function extractionScene(roomType: string, defId: 'hidden' | 'vent' = 'hidden'): SceneView {
  const scene = new GameScene() as SceneView;
  scene.roomDef = { type: roomType };
  scene.extractionDef = EXTRACTION_DEFS[defId];
  scene.extractionEnabled = true;
  scene.extractZone = { getBounds: () => new Phaser.Geom.Rectangle(100, 100, 200, 120) };
  scene.extractionText = { setText: () => {}, setAlpha: () => {} };
  scene.extractionIcon = null;
  scene.interactKey = { _justDown: false };
  scene.player = { x: 200, y: 160 };
  scene.extractionPressureTimer = 3;
  scene.runSettled = false;
  scene.playerDying = false;
  // 最终 Boss 房固定隐藏撤离：重挑必须是 no-op（否则一交互就被换回通风橱）
  scene.refreshExtractionDef = () => {};
  return scene;
}

beforeEach(() => {
  resetRun();
  resetQueuedActions();
  gameState.currentRoomType = 'extraction';
  gameState.extracting = false;
  profileState.samples = 0;
  profileState.warehouse = { 'armor-plate': 1 };
  profileState.loadout = { ...defaultLoadout(), armor: 'armor-plate' };
  gameState.wornGear = { ...emptyWornGear() };
  gameState.carriedGear = [];
  gameState.disposedGear = [];
});

describe('撤离交互的房间判定', () => {
  it('最终 Boss 房（通关后）按 E 能开始撤离', () => {
    gameState.currentRoomType = 'finalBoss';
    const scene = extractionScene('finalBoss');
    mobileInput.interactQueued = true;

    scene.updateExtraction(0.016);

    expect(gameState.extracting, '终极房清房后撤离立柱必须可交互').toBe(true);
    expect(gameState.extraction).toBeGreaterThan(0);
  });

  it('普通撤离房照旧可交互（回归）', () => {
    gameState.currentRoomType = 'extraction';
    const scene = extractionScene('extraction', 'vent');
    mobileInput.interactQueued = true;

    scene.updateExtraction(0.016);

    expect(gameState.extracting).toBe(true);
  });

  it('战斗房即使误开了开关也不能撤离（防止越权）', () => {
    gameState.currentRoomType = 'combat';
    const scene = extractionScene('combat');
    mobileInput.interactQueued = true;

    scene.updateExtraction(0.016);

    expect(gameState.extracting).toBe(false);
  });

  it('撤离已在进行中时重复按键不再重置倒计时', () => {
    gameState.currentRoomType = 'finalBoss';
    const scene = extractionScene('finalBoss');
    mobileInput.interactQueued = true;
    scene.updateExtraction(0.016);
    const hold = gameState.extraction;

    scene.updateExtraction(0.5);
    mobileInput.interactQueued = true;
    scene.updateExtraction(0.016);

    expect(gameState.extraction).toBeLessThan(hold);
  });
});

describe('终极 Boss 失败保护', () => {
  it('在最终 Boss 房死亡：样本入库、战报写明隐藏关保护', () => {
    const report = vi
      .spyOn(
        GameScene.prototype as unknown as { showRunReport: (...args: unknown[]) => void },
        'showRunReport'
      )
      .mockImplementation(() => {});
    gameState.samples = 120;
    gameState.currentRoomType = 'finalBoss';
    const scene = extractionScene('finalBoss');
    const walletBefore = profileState.samples;

    scene.settleDeathOnce();

    expect(profileState.samples, '终极 Boss 失败保护：携带样本应入库').toBe(walletBefore + 120);
    const rows = report.mock.calls[0][2] as { label: string; value: string }[];
    expect(rows.find((r) => r.label === '丢失样本')?.value).toBe('+120（入库）');
    expect(report.mock.calls[0][4] as string).toContain('隐藏关保护生效');
    report.mockRestore();
  });

  it('普通房间死亡：样本照常丢失，没有保护', () => {
    const report = vi
      .spyOn(
        GameScene.prototype as unknown as { showRunReport: (...args: unknown[]) => void },
        'showRunReport'
      )
      .mockImplementation(() => {});
    gameState.samples = 120;
    gameState.currentRoomType = 'combat';
    const scene = extractionScene('combat', 'vent');
    const walletBefore = profileState.samples;

    scene.settleDeathOnce();

    expect(profileState.samples).toBe(walletBefore);
    const rows = report.mock.calls[0][2] as { label: string; value: string }[];
    expect(rows.find((r) => r.label === '丢失样本')?.value).toBe('-120');
    expect(report.mock.calls[0][4] as string).not.toContain('隐藏关保护');
    report.mockRestore();
  });
});
