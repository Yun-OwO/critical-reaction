/**
 * 撤离结算「整局一次 + 必有战报」回归（#70 审查发现的 #73）。
 *
 * 真实缺陷：撤离倒计时归零后，样本/进度/投资已在 updateExtraction 里入账，
 * 但 `settleExtractionGearOnce()` 返回 null 时原实现直接 `return`：
 * 战报被跳过（账已入、报不见），且早退路径不落 `markRunSettled()`，
 * 装备留在 wornGear/carriedGear，玩家可再按 E 触发第二轮结算。
 *
 * 这里驱动真实的 updateExtraction 完成分支，覆盖：
 *   ① 正常路径入账一次、战报一次，重复触发不再入账；
 *   ② settledGear 为 null（模拟不可达态）时仍有战报、装备区为空；
 *   ③ 正常路径的入账数值不变。
 *
 * 另含 #101：稳定化试剂在启动分支原子扣除（倒计时内新电子不被二次扣）。
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gameState, resetRun } from '../src/game/state/GameState';
import { profileState } from '../src/game/state/ProfileState';
import { defaultLoadout, emptyWornGear } from '../src/game/data/gear';
import type { RunGearItem } from '../src/game/data/gear';
import { EXTRACTION_DEFS } from '../src/game/data/rooms';
import { mobileInput, resetQueuedActions } from '../src/game/input/mobileInput';

interface SettleResult {
  lost: string[];
  banked: string[];
}

/** extractionText 的生产调用面：倒计时 setText、完成态 setAlpha、换型 setColor(...).setText(...)。 */
interface TextStub {
  setText: (s: string) => void;
  setAlpha: (a: number) => void;
  setColor: (c: string) => TextStub;
}

function textStub(): TextStub {
  const stub: TextStub = { setText: () => {}, setAlpha: () => {}, setColor: () => stub };
  return stub;
}

/** updateExtraction 完成分支会触达的生产字段；测试里按需最小桩化。 */
interface ExtractSceneView {
  runSettled: boolean;
  playerDying: boolean;
  extractionEnabled: boolean;
  extractionDef: { id: string; name: string; reagentCost: number };
  extractionPressureTimer: number;
  player: { x: number; y: number };
  interactKey: { _justDown: boolean };
  extractZone: { getBounds: () => { x: number; y: number; width: number; height: number } } | null;
  extractionText: TextStub | null;
  cameras: { main: { flash: (...args: number[]) => void } };
  settleExtractionGearOnce: () => SettleResult | null;
  showRunReport: (...args: unknown[]) => void;
  telegraphSpawn: (...args: unknown[]) => void;
  updateExtraction: (delta: number) => void;
}

let GameScene: new () => unknown;

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

const loot = (id: string): RunGearItem => ({ id, source: 'loot' });
const loadoutItem = (id: string): RunGearItem => ({ id, source: 'loadout' });

/**
 * 把场景摆到「撤离倒计时已归零、即将结算」的瞬间：
 * - player 放在判定框外，避开 `nearZone && JustDown(interactKey)`（裸场景没有 interactKey）；
 * - extracting=true + extraction=0 直接进完成分支；压力计时器拉高避免生成追击者。
 */
function armExtraction(scene: ExtractSceneView): { reportCalls: unknown[][] } {
  const reportCalls: unknown[][] = [];
  scene.playerDying = false;
  scene.extractionEnabled = true;
  scene.extractionDef = EXTRACTION_DEFS.vent;
  scene.extractionPressureTimer = 999;
  scene.player = { x: 9999, y: 9999 };
  scene.extractZone = { getBounds: () => ({ x: 0, y: 0, width: 168, height: 96 }) };
  scene.extractionText = textStub();
  scene.cameras = { main: { flash: () => {} } };
  // DOM 桩里 getElementById 返回 null，showRunReport 会静默早退；实例级替换以观察调用。
  scene.showRunReport = (...args: unknown[]) => { reportCalls.push(args); };
  gameState.currentRoomType = 'extraction';
  gameState.extracting = true;
  gameState.extraction = 0;
  return { reportCalls };
}

/**
 * 把场景摆到「站在撤离立柱内、尚未启动稳定化」的瞬间：
 * 启动条件由生产路径的 `mobileInput.interactQueued`（触屏 E 按钮的队列）满足，
 * 不在测试里直接设 `extracting=true`，以覆盖真实的启动分支。
 */
function armExtractable(
  scene: ExtractSceneView,
  electrons: number,
  def: ExtractSceneView['extractionDef'] = EXTRACTION_DEFS.vent
): { reportCalls: unknown[][] } {
  const reportCalls: unknown[][] = [];
  scene.runSettled = false;
  scene.playerDying = false;
  scene.extractionEnabled = true;
  scene.extractionDef = def;
  scene.extractionPressureTimer = 999;
  // 判定框外扩 90px 后的范围是 x:-90..258 / y:-90..186，放在框内即「可撤离」
  scene.player = { x: 40, y: 40 };
  scene.extractZone = { getBounds: () => ({ x: 0, y: 0, width: 168, height: 96 }) };
  scene.extractionText = textStub();
  scene.cameras = { main: { flash: () => {} } };
  scene.showRunReport = (...args: unknown[]) => { reportCalls.push(args); };
  // 裸场景没有 this.add：倒计时压力生成的追击者标记不是本用例的关注点，跳过生成即可
  // （启动分支会把压力计时器重置为 3s，所以这里必须在实例上桩掉）。
  scene.telegraphSpawn = () => {};
  // 裸场景没有 input.keyboard；JustDown 只读 _justDown，恒 false 即可让触屏队列成为启动源。
  scene.interactKey = { _justDown: false };
  gameState.currentRoomType = 'extraction';
  gameState.extracting = false;
  gameState.extraction = 0;
  gameState.freeElectrons = electrons;
  mobileInput.interactQueued = true;
  return { reportCalls };
}

beforeEach(() => {
  resetRun();
  resetQueuedActions();
  profileState.warehouse = { 'armor-plate': 1 };
  profileState.loadout = { ...defaultLoadout(), armor: 'armor-plate' };
  gameState.wornGear = { ...emptyWornGear(), core: loot('core-platinum') };
  gameState.carriedGear = [loot('bag-canvas')];
  gameState.disposedGear = [loadoutItem('armor-plate')];
});

describe('撤离结算整局一次 + 必有战报', () => {
  it('正常路径：装备入账一次、战报一次；重复触发不再入账也不再多出战报', () => {
    const scene = new GameScene() as ExtractSceneView;
    const { reportCalls } = armExtraction(scene);

    scene.updateExtraction(1);

    expect(scene.runSettled).toBe(true);
    expect(reportCalls).toHaveLength(1);
    // 正常路径装备入账：loot 入库、disposed 的 loadout 扣库并记损失
    expect(profileState.warehouse['core-platinum']).toBe(1);
    expect(profileState.warehouse['bag-canvas']).toBe(1);
    expect(profileState.warehouse['armor-plate']).toBeUndefined();
    expect(gameState.carriedGear).toHaveLength(0);
    expect(gameState.wornGear.core).toBeNull();

    const snapshot = { ...profileState.warehouse };
    const samplesAfter = profileState.samples;
    // 战报期间再按 E / 再次驱动 updateExtraction：顶部门闩直接返回
    scene.updateExtraction(1);
    expect(reportCalls).toHaveLength(1);
    expect(profileState.warehouse).toEqual(snapshot);
    expect(profileState.samples).toBe(samplesAfter);
  });

  it('settledGear 为 null（模拟不可达态）时仍出一份战报，装备区呈现为空', () => {
    const scene = new GameScene() as ExtractSceneView;
    const { reportCalls } = armExtraction(scene);
    // 模拟不可达态：真实路径里 settleExtractionGearOnce 只在「本局已结算过
    // （runSettled 已落）」时返回 null，而那时 updateExtraction 顶部门闩
    // （if (this.runSettled) return）已挡住，根本进不到结算分支。
    // 这里直接让桩返回 null，验证调用方的「必有战报」保证不因空结算而静默。
    scene.settleExtractionGearOnce = () => null;

    scene.updateExtraction(1);

    // 账已入（样本/进度/投资在上面入账），报必须见——不静默 return。
    expect(reportCalls).toHaveLength(1);
    // 无装备结算：战报装备区为空，渲染为「无装备进出」。
    const gears = reportCalls[0][3] as unknown[];
    expect(gears).toEqual([]);
  });

  it('正常路径的样本入账数值不变（携带 + 完成奖励，经撤离点倍率/损坏结算）', () => {
    const scene = new GameScene() as ExtractSceneView;
    armExtraction(scene);
    gameState.samples = 10;
    const walletBefore = profileState.samples;

    scene.updateExtraction(1);

    // vent: rewardMult=1、lossRate=0 → 携带样本不打折地并入入账；
    // 钱包增量与局内结算值严格一致（不再像修正前那样丢弃携带样本）。
    expect(gameState.samples).toBeGreaterThanOrEqual(10);
    expect(profileState.samples - walletBefore).toBe(gameState.samples);
  });
});

describe('稳定化试剂启动瞬间原子扣除（倒计时内状态变化不改变已选成本）', () => {
  it('1 电子启动稳定化立即归零；倒计时中新获得电子保留，结算不二次扣，样本/战报仍一次', () => {
    const scene = new GameScene() as ExtractSceneView;
    const { reportCalls } = armExtractable(scene, 1);
    gameState.samples = 7;

    // 启动：refresh 在 1 电子下选中稳定化（reagentCost=1），启动分支精确扣款 1 → 0。
    scene.updateExtraction(0.016);
    expect(scene.extractionDef.id).toBe('stabilize');
    expect(gameState.extracting).toBe(true);
    expect(gameState.freeElectrons).toBe(0);
    // GameScene.update 在 updateExtraction 之后统一复位单次动作队列（生产路径），这里照做。
    resetQueuedActions();

    // 倒计时内拾取到一颗新电子：不属于已选撤离的付款，结算时不得再被吃掉。
    gameState.freeElectrons = 1;
    const walletBefore = profileState.samples;

    scene.updateExtraction(10);
    expect(gameState.extracting).toBe(false);
    expect(gameState.freeElectrons).toBe(1);
    expect(reportCalls).toHaveLength(1);
    expect(profileState.samples - walletBefore).toBe(gameState.samples);

    // 战报期间再次驱动：顶部门闩挡住，样本/战报/电子都不再变化。
    const samplesAfter = profileState.samples;
    scene.updateExtraction(10);
    expect(reportCalls).toHaveLength(1);
    expect(profileState.samples).toBe(samplesAfter);
    expect(gameState.freeElectrons).toBe(1);
  });

  it('精确扣款：3 电子启动只扣 1 → 2；已是稳定化时（refresh 同型早退）同样扣一次', () => {
    const scene = new GameScene() as ExtractSceneView;
    armExtractable(scene, 3, EXTRACTION_DEFS.stabilize);

    scene.updateExtraction(0.016);

    expect(scene.extractionDef.id).toBe('stabilize');
    expect(gameState.extracting).toBe(true);
    expect(gameState.freeElectrons).toBe(2);
  });

  it('免试剂撤离点（通风橱）不扣电子、也不会扣成负数', () => {
    const scene = new GameScene() as ExtractSceneView;
    // 0 电子时 pickExtraction 回落到通风橱（reagentCost=0）
    armExtractable(scene, 0);

    scene.updateExtraction(0.016);

    expect(scene.extractionDef.id).toBe('vent');
    expect(gameState.extracting).toBe(true);
    expect(gameState.freeElectrons).toBe(0);
  });
});
