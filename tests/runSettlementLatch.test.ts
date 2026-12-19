/**
 * 局内结算幂等（#55 / #59 correctness review Major）。
 *
 * 直接驱动 GameScene 的真实结算入口，验证「二次触发不得再 bank、再扣仓库」，
 * 以及「撤离成功后延迟死亡回调不得二次兑现」——而不是只断言某个布尔字段被赋值。
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameState, resetRun } from '../src/game/state/GameState';
import { profileState } from '../src/game/state/ProfileState';
import { defaultLoadout, emptyWornGear } from '../src/game/data/gear';
import type { RunGearItem } from '../src/game/data/gear';
import { EXTRACTION_DEFS } from '../src/game/data/rooms';

/**
 * 让 settleGearForRun 按需抛错：验证死亡路径在结算失败时是否仍落闩并清空局内装备。
 * 默认直通真实实现，不影响同文件其余用例。
 */
const settleFailure = vi.hoisted(() => ({ throwOnce: false }));

vi.mock('../src/game/state/ProfileState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/state/ProfileState')>();
  return {
    ...actual,
    settleGearForRun: (...args: Parameters<typeof actual.settleGearForRun>) => {
      if (settleFailure.throwOnce) {
        settleFailure.throwOnce = false;
        throw new Error('settle boom');
      }
      return actual.settleGearForRun(...args);
    }
  };
});

interface SettleResult {
  lost: string[];
  banked: string[];
}

interface SceneView {
  runSettled: boolean;
  settleExtractionGearOnce: () => SettleResult | null;
  settleDeathOnce: () => void;
  updateExtraction: (delta: number) => void;
}

/**
 * 死亡结算会读取的少量生产字段：
 * - extractionDef：判定是否「隐藏撤离」保护（会把局内样本二次记入钱包）；
 * - player：隐藏保护分支的反馈粒子锚点（fxKit 缺省时 feedbackPop 为 no-op）。
 * 仅用于让真实生产回调在无 Phaser 运行时的测试里跑到守卫分支。
 */
interface DeathSceneView extends SceneView {
  extractionDef: { id: string };
  player: { x: number; y: number };
}

let GameScene: new () => unknown;

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

const loot = (id: string): RunGearItem => ({ id, source: 'loot' });
const loadoutItem = (id: string): RunGearItem => ({ id, source: 'loadout' });

beforeEach(() => {
  resetRun();
  settleFailure.throwOnce = false;
  profileState.warehouse = { 'armor-plate': 1 };
  profileState.loadout = { ...defaultLoadout(), armor: 'armor-plate' };
  gameState.wornGear = { ...emptyWornGear(), core: loot('core-platinum') };
  gameState.carriedGear = [loot('bag-canvas')];
  gameState.disposedGear = [loadoutItem('armor-plate')];
});

describe('撤离结算幂等', () => {
  it('首次结算入账一次并清空局内装备，第二次触发不再 bank / 扣库', () => {
    const scene = new GameScene() as SceneView;

    const first = scene.settleExtractionGearOnce();
    expect(first).not.toBeNull();
    expect(first?.banked.sort()).toEqual(['bag-canvas', 'core-platinum']);
    expect(profileState.warehouse['core-platinum']).toBe(1);
    expect(profileState.warehouse['bag-canvas']).toBe(1);
    // disposed 的 loadout 装备在撤离时扣掉仓库副本，并如实记为损失（战报据此展示）
    expect(profileState.warehouse['armor-plate']).toBeUndefined();
    expect(first?.lost).toEqual(['armor-plate']);
    expect(first?.banked).not.toContain('armor-plate');
    expect(profileState.loadout.core).toBe('core-platinum');
    expect(gameState.carriedGear).toHaveLength(0);
    expect(gameState.disposedGear).toHaveLength(0);
    expect(gameState.wornGear.core).toBeNull();

    const second = scene.settleExtractionGearOnce();
    expect(second).toBeNull();
    expect(scene.runSettled).toBe(true);
    // 第二次之后账目完全不变（没有重复 bank、没有重复扣）
    expect(profileState.warehouse).toEqual({ 'core-platinum': 1, 'bag-canvas': 1 });
  });

  it('结算后 updateExtraction 直接返回：战报期间再按 E 不会二次结算', () => {
    const scene = new GameScene() as SceneView;
    scene.settleExtractionGearOnce();
    const snapshot = { ...profileState.warehouse };

    scene.updateExtraction(1);

    expect(profileState.warehouse).toEqual(snapshot);
  });
});

describe('死亡延迟结算守卫', () => {
  it('普通死亡首次回调照常结算：装备按死亡扣库并落闩', () => {
    const scene = new GameScene() as DeathSceneView;
    expect(scene.runSettled).toBe(false);
    gameState.samples = 10;
    gameState.kills = 3;
    const walletBefore = profileState.samples;
    const progressKillsBefore = profileState.progress.kills;

    scene.settleDeathOnce();

    expect(scene.runSettled).toBe(true);
    // loadout 来源（disposed）在死亡时扣掉仓库副本；loot 来源全部丢失、不入库
    expect(profileState.warehouse).toEqual({});
    expect(profileState.loadout.armor).toBeNull();
    // 死亡丢失携带样本（不写钱包），但击杀进度照常累加（Fail forward）
    expect(profileState.samples).toBe(walletBefore);
    expect(profileState.progress.kills).toBe(progressKillsBefore + 3);
    // 局内装备被清空，二次回调拿不到可结算实例
    expect(gameState.carriedGear).toHaveLength(0);
    expect(gameState.wornGear.core).toBeNull();
  });

  it('撤离成功后的延迟死亡回调是 no-op：不重复兑现样本/进度，也不重置战报状态', () => {    const scene = new GameScene() as DeathSceneView;
    // 撤离成功：装备入账、闩落定
    expect(scene.settleExtractionGearOnce()).not.toBeNull();

    // 撤离结算后进入战报展示的局内 / 档案状态
    gameState.samples = 42;
    gameState.kills = 7;
    const warehouseAfterExtraction = { ...profileState.warehouse };
    const walletAfterExtraction = profileState.samples;
    const killsAfterExtraction = profileState.progress.kills;
    // 隐藏撤离点：若闩失效，死亡回调会把 gameState.samples 二次记入钱包（双兑现）
    scene.extractionDef = { id: EXTRACTION_DEFS.hidden.id };
    scene.player = { x: 0, y: 0 };

    // 撤离成功 1s 后，延迟死亡回调触发
    scene.settleDeathOnce();

    expect(scene.runSettled).toBe(true);
    expect(profileState.samples).toBe(walletAfterExtraction); // 不增 profile.samples
    expect(profileState.progress.kills).toBe(killsAfterExtraction);
    expect(profileState.warehouse).toEqual(warehouseAfterExtraction); // 不重复装备结算
    expect(gameState.samples).toBe(42); // 未走 resetRun：战报期间的局内状态保留
    expect(gameState.kills).toBe(7);
  });

  it('正常死亡路径恰好出一次战报，重入回调不再出第二份', () => {
    const reportSpy = vi
      .spyOn(
        GameScene.prototype as unknown as { showRunReport: (...args: unknown[]) => void },
        'showRunReport'
      )
      .mockImplementation(() => {});
    const scene = new GameScene() as DeathSceneView;

    scene.settleDeathOnce();
    scene.settleDeathOnce();

    expect(reportSpy).toHaveBeenCalledTimes(1);
    reportSpy.mockRestore();
  });

  it('settleGearForRun 抛错时仍落闩并清空局内装备，重入回调不再重复结算', () => {
    const scene = new GameScene() as DeathSceneView;
    gameState.samples = 10;
    const warehouseBefore = { ...profileState.warehouse };

    settleFailure.throwOnce = true;
    expect(() => scene.settleDeathOnce()).toThrow('settle boom');

    // 抛错也要落闩并清场：重入路径拿不到可二次结算的实例
    expect(scene.runSettled).toBe(true);
    expect(gameState.wornGear.core).toBeNull();
    expect(gameState.carriedGear).toHaveLength(0);
    expect(gameState.disposedGear).toHaveLength(0);
    // 结算抛错：仓库未被写入（保守策略：宁可本局收益作废，也不重复扣库）
    expect(profileState.warehouse).toEqual(warehouseBefore);

    const samplesAfterFailure = profileState.samples;
    const killsAfterFailure = profileState.progress.kills;

    // 闩已落：重入回调直接返回，不再结算、不再写档案
    scene.settleDeathOnce();
    expect(profileState.warehouse).toEqual(warehouseBefore);
    expect(profileState.samples).toBe(samplesAfterFailure);
    expect(profileState.progress.kills).toBe(killsAfterFailure);
  });
});
