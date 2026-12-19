export type ReactionMode = 'oxidized' | 'reduced';
export type WeaponId = 'platinum-knife' | 'reaction-cannon';
export type BoonSlot =
  | 'attack'
  | 'special'
  | 'dash'
  | 'passive'
  | 'vitality'
  | 'awaken'
  | 'capacity'
  | 'might'
  | 'swift';
import type { RoomType, RunRoomState } from '../data/rooms';
import { emptyWornGear, type RunGearItem, type WornGear } from '../data/gear';
import { BASE_BAG_CAPACITY } from '../combat/load';
import { P } from '../../config/params';

export interface EquippedBoon {
  id: string;
  name: string;
  icon: string;
  slot: BoonSlot;
  school: string;
  /** 强化等级（0-2，重复祝福时 +1，最多 3 级） */
  level: number;
}

export interface DyeSlot {
  dyeId: string | null;
  purity: number;
}

export interface GameState {
  valence: number;
  maxValence: number;
  /**
   * 当前这颗价电子剩余的电荷（0..chargeCapacity）。
   * 纯电子体系下**没有独立的 HP**：生命 = 完整电子颗数 + 当前这颗的电荷。
   */
  charge: number;
  /** 单颗价电子的电荷上限（原「单电子 HP 上限」）。 */
  chargeCapacity: number;
  inner: number;
  maxInner: number;
  freeElectrons: number;
  maxFreeElectrons: number;
  oxidationState: number;
  temperature: number;
  mode: ReactionMode;
  extraction: number;
  extracting: boolean;
  samples: number;
  kills: number;
  dashCd: number;
  /**
   * 护盾电荷点数（连续值）：1 颗价电子 = CHARGE_PER_ELECTRON 点。
   * 伤害吸收精确到点，只把余量传给电荷/价电子。
   */
  shieldCharge: number;
  dyeBonus: number;
  dyeColor: number;
  bossActive: boolean;
  currentWeapon: WeaponId;
  weaponSwitchCd: number;
  /** 当前房间深度（0 起，层内计数）。 */
  roomIndex: number;
  /** 当前所在层（0-2）。 */
  layer: number;
  /** 房间状态机状态。 */
  roomState: RunRoomState;
  /** 当前房间类型（HUD 展示用）。 */
  currentRoomType: RoomType;
  /** 当前出口门的类型预览。 */
  doorChoices: RoomType[];
  /** 玩家选择的门索引（travel 过渡期消费）。 */
  chosenDoor: number;
  /** 是否进入最终 Boss 房（第 3 层 Boss 击败后选择继续）。 */
  finalBossActive: boolean;
  /** 通关标记：最终 Boss 击败后为 true。 */
  runComplete: boolean;
  /** 已装备的祝福（4 个槽位各 1 个）。 */
  equippedBoons: EquippedBoon[];
  /** 反应催化层数（电子转移累积，999 封顶；全局伤害线性加成+里程碑掉落）。 */
  reactionLayers: number;
  /** 本局禁用的祝福 id（每局随机抽样，强制换 build 防背版）。 */
  disabledBoons: string[];
  /** 觉醒「祝福槽位 +1」的可用次数（装备新祝福且槽位已满时消耗） */
  extraBoonSlots: number;
  /** 已拥有的觉醒祝福 id（每局各一次） */
  ownedSpecialBoons: string[];
  /** 进化系统：各染料的进化等级（局内染料房喂养，colorist 式属性成长） */
  dyeEvolution: Record<string, number>;
  /** 染色槽：主/副/底（100%/50%/25%效果）。 */
  dyeSlots: [DyeSlot, DyeSlot, DyeSlot];
  /** 背包容量（§4.3 负载系统）：携带样本量 / 容量 决定移速与冲刺冷却。 */
  bagCapacity: number;
  /**
   * 局内搜到的装备战利品（搜打撤的「搜」）：
   * 撤离成功写入局外仓库，死亡则全部丢失。
   */
  carriedGear: RunGearItem[];
  /** 本局被事件移出携带格的装备（卖掉/抵债）：结算时按 source 补账。 */
  disposedGear: RunGearItem[];
  /** 本局穿戴槽（局内装备的唯一事实源；替换即时生效，不入存档）。 */
  wornGear: WornGear;
  /**
   * 局内货币：**就是样本**（2026-10-17 起取消独立的「催化券」）。
   * 战斗/宝箱/事件产出，局内商店与投资消费，撤离时按 0.5 折算进局外样本。
   * 字段名沿用 `coupons` 以免波及存档，语义与展示一律是「样本」。
   * 与局外的 `ProfileState.samples` 分开——它必须**死在撤离结算那一步**，
   * 否则就变成了第二套局外货币，投资系统也就没有存在意义了。
   */
  coupons: number;
  /** 本局已投入的样本总数（撤离成功时累加进局外累计，用于解锁色谱图鉴） */
  investedThisRun: number;
  /** 本局已触发过的事件 id（供 `once` 事件与事件链判定） */
  seenEvents: string[];
}

/** 单颗价电子能容纳的电荷量。所有「点数 → 电子」的换算都以它为基准。 */
export const CHARGE_PER_ELECTRON = P.economy.chargePerElectron;

export const gameState: GameState = {
  valence: 1,
  maxValence: 1,
  investedThisRun: 0,
  charge: CHARGE_PER_ELECTRON,
  chargeCapacity: CHARGE_PER_ELECTRON,
  inner: 0,
  maxInner: 0,
  freeElectrons: 0,
  maxFreeElectrons: 5,
  oxidationState: -1,
  temperature: 20,
  mode: 'oxidized',
  extraction: 0,
  extracting: false,
  samples: 0,
  kills: 0,
  dashCd: 0,
  shieldCharge: 0,
  dyeBonus: 0,
  dyeColor: 0,
  bossActive: false,
  currentWeapon: 'platinum-knife',
  weaponSwitchCd: 0,
  roomIndex: 0,
  layer: 0,
  roomState: 'enter',
  currentRoomType: 'combat',
  doorChoices: [],
  chosenDoor: 0,
  finalBossActive: false,
  runComplete: false,
  equippedBoons: [],
  /** 反应催化层数（电子转移累积，999 封顶；全局伤害线性加成+里程碑） */
  reactionLayers: 0,
  /** 本局禁用的祝福 id（每局随机抽样，强制换 build 防背版） */
  disabledBoons: [] as string[],
  dyeSlots: [{ dyeId: null, purity: 1 }, { dyeId: null, purity: 0.5 }, { dyeId: null, purity: 0.25 }],
  bagCapacity: BASE_BAG_CAPACITY,
  carriedGear: [],
  disposedGear: [],
  wornGear: emptyWornGear(),
  /** 觉醒「祝福槽位 +1」的可用次数 */
  extraBoonSlots: 0,
  /** 已拥有的觉醒祝福 id（每局各一次） */
  ownedSpecialBoons: [],
  /** 进化等级（染料 id → 等级） */
  dyeEvolution: {},
  /** 局内样本（见接口注释；字段名沿用 coupons，避免波及存档） */
  coupons: 0,
  /** 本局已触发过的事件 id */
  seenEvents: []
};

/** 获得自由电子，自动封顶。 */
export function gainFreeElectrons(amount: number): void {
  gameState.freeElectrons = Math.min(gameState.maxFreeElectrons, gameState.freeElectrons + amount);
}

export interface PlayerDamageResult {
  /** 是否有价电子被击碎。 */
  lostElectron: boolean;
  /** 是否死亡（全部价电子耗尽）。 */
  died: boolean;
  /** 本次结算被护盾吸收的伤害点数（0 表示伤害全额落到电子上）。 */
  absorbed: number;
}

/** 玩家当前总电荷：完整电子按满额计，加上当前这颗的剩余电荷。 */
export function playerTotalCharge(): number {
  return Math.max(0, gameState.valence - 1) * gameState.chargeCapacity + gameState.charge;
}

/** 电子生命比例（0..1）：用于血条/轨道亮度等表现层读数。 */
export function playerEnergyRatio(): number {
  const max = Math.max(1, gameState.maxValence) * Math.max(1, gameState.chargeCapacity);
  return Math.max(0, Math.min(1, playerTotalCharge() / max));
}

export interface PlayerDamageOptions {
  /** 自损（过载/形态税这类高输出代价）绕开护盾，直接吃到电荷/价电子上。 */
  bypassShield?: boolean;
  /** 玻璃大炮（h-pass-glass）：这一击真正落到玩家身上时额外击碎的价电子数。 */
  glassCannonPenalty?: number;
}

/**
 * 玩家受伤结算：护盾电荷点数 → 当前电子电荷 → 击碎一颗价电子并溢出到下一颗。
 *
 * 纯电子体系下生命就是电子：`charge` 是当前这颗电子的剩余电荷，
 * `valence` 是它背后还有几颗满电子。所有价电子耗尽即死亡。
 *
 * 护盾按**连续点数**结算：精确吸收 amount 中的可用部分，仅把余量传给电荷，
 * 不再整颗吞掉不足/溢出。传 `bypassShield` 时自损绕开护盾。
 *
 * 玻璃大炮代价也在这里结算：只有护盾没全额吸收（伤害真正落地）时才额外扣电子，
 * 完全吸收则分文不取（用户拍板）。剩余那颗电子按满电荷继续（旧版等价于回满 HP）。
 */
export function damagePlayerState(amount: number, opts?: PlayerDamageOptions): PlayerDamageResult {
  if (amount <= 0) return { lostElectron: false, died: gameState.valence <= 0, absorbed: 0 };
  let remaining = amount;
  let absorbed = 0;
  if (!opts?.bypassShield) {
    // 护盾优先吸收：连续点数精确吃掉可用部分，仅余量进入电荷。
    // 防御：shieldCharge 若被外部写成负数，先夹回 0 —— 否则吸收量变负、伤害反而放大。
    const shield = Math.max(0, gameState.shieldCharge);
    gameState.shieldCharge = shield;
    if (shield > 0) {
      absorbed = Math.min(shield, remaining);
      gameState.shieldCharge = shield - absorbed;
      remaining -= absorbed;
    }
    if (remaining <= 0) return { lostElectron: false, died: false, absorbed };
  }
  gameState.charge -= remaining;
  let lostElectron = false;
  while (gameState.charge <= 0 && gameState.valence > 0) {
    gameState.valence -= 1;
    gameState.charge += gameState.chargeCapacity;
    lostElectron = true;
  }
  if (gameState.valence <= 0) {
    gameState.charge = 0;
    return { lostElectron, died: true, absorbed };
  }
  const penalty = Math.max(0, opts?.glassCannonPenalty ?? 0);
  if (penalty > 0 && absorbed < amount) {
    gameState.valence -= penalty;
    if (gameState.valence <= 0) {
      gameState.valence = 0;
      gameState.charge = 0;
      return { lostElectron, died: true, absorbed };
    }
    gameState.charge = gameState.chargeCapacity;
  }
  return { lostElectron, died: false, absorbed };
}

/** 恢复电荷（祝福/遗物回血）：只补当前这颗电子，不凭空长出新的价电子。 */
export function restorePlayerCharge(amount: number): void {
  if (!(amount > 0)) return;
  gameState.charge = Math.min(gameState.chargeCapacity, gameState.charge + amount);
}

/** 完全恢复能量：价电子回满、当前电子充满（护盾点数不在此列）。 */
export function restorePlayerEnergyFull(): void {
  gameState.valence = gameState.maxValence;
  gameState.charge = gameState.chargeCapacity;
}

export function resetRun(): void {
  Object.assign(gameState, {
    valence: 1,
    maxValence: 1,
    charge: CHARGE_PER_ELECTRON,
    chargeCapacity: CHARGE_PER_ELECTRON,
    freeElectrons: 0,
    maxFreeElectrons: 5,
    oxidationState: -1,
    temperature: 20,
    mode: 'oxidized',
    extraction: 0,
    extracting: false,
    samples: 0,
    kills: 0,
    dashCd: 0,
    shieldCharge: 0,
    dyeBonus: 0,
    dyeColor: 0,
    bossActive: false,
    currentWeapon: 'platinum-knife',
    weaponSwitchCd: 0,
    roomIndex: 0,
    layer: 0,
    roomState: 'enter',
    currentRoomType: 'combat',
    doorChoices: [],
    chosenDoor: 0,
    finalBossActive: false,
    runComplete: false,
    equippedBoons: [],
    reactionLayers: 0,
    disabledBoons: [],
    extraBoonSlots: 0,
    ownedSpecialBoons: [],
    dyeEvolution: {},
    dyeSlots: [{ dyeId: null, purity: 1 }, { dyeId: null, purity: 0.5 }, { dyeId: null, purity: 0.25 }],
    bagCapacity: BASE_BAG_CAPACITY,
    carriedGear: [],
    disposedGear: [],
    wornGear: emptyWornGear(),
    coupons: 0,
    investedThisRun: 0,
    seenEvents: []
  });
}
