import Phaser from 'phaser';
import { emit } from '../events/EventBus';
import { getReaction } from '../data/reactions';
import { getWeapon, resolveWeaponModifiers } from '../data/weapons';
import { getWeaponForm, getWeaponLevel } from '../state/ProfileState';
import { getGear, pickGearDrop, aggregateGearEffects, wornGearFromLoadout, wornGearIds, wearFromCarried, unwearToCarried, emptyWornGear, hasCarriedGearRoom, GEAR_RARITY_META, GEAR_SLOTS, GEAR_SLOT_META, CARRIED_GEAR_CAPACITY } from '../data/gear';
import type { GearSlot, RunGearItem } from '../data/gear';
import { COMBAT_POOL, EXTRACTION_DEFS, ROOM_ICON_SIZE, ROOM_THEMES, buildComposition, generateRoomDoors, generateStartRoom, makeCombatWaves, getLayerName, getLayerProgress, getLayerHpScale, getLayerSpeedScale, createFinalBossRoom, pickExtraction, settleExtractionSamples } from '../data/rooms';
import type { EnemyKind, ExtractionDef, ExtractionKind, InstrumentOffer, RoomDef, RoomEnemyDef, RoomReward, RoomType } from '../data/rooms';
import { availableEvents, optionAvailable, rollEvent, type EventContext, type EventDef, type EventOption, type EventOutcome } from '../data/events';
import {
  computeChargeCapacity,
  planInvestment,
  projectedInvestment,
  settleInvestment,
  unlockedDelta
} from '../combat/derivedStats';
import { enemyElectronCount } from '../combat/enemyElectrons';
import { contactShadow } from '../visual/AoBaker';
import { CAMERA_ZOOM_IN, cameraZoomFor } from '../visual/cameraZoom';
import { DESIGN_LONG_EDGE } from '../ui/uiScale';
import { sleepRenderGate } from '../../ui/renderGate';
import { MOTION, SCENE_TRANSITION, clearMotion, playOut, restartStaticAnimations } from '../../ui/motion';
import { StatusPanelView, type StatusSnapshot } from '../../ui/statusPanelView';
import { EventPanelView } from '../../ui/eventPanelView';
import { ReportPanelView, type ReportGearView } from '../../ui/reportPanelView';
import { UpgradePanelView, type UpgradeCardView } from '../../ui/upgradePanelView';
import { curtainDown } from '../../ui/sceneCurtain';
import { releaseRenderGate } from '../../ui/renderGate';
import { HexHalo, DEFAULT_HEX_HALO, DEFAULT_PLAYER_HEX_HALO } from '../visual/HexHalo';
import { LightPool, PLAYER_LIGHT_POOL, createLightPoolTexture } from '../visual/LightPool';
import { createBoonBeamTexture } from '../visual/lightBeam';

import { WorldPostFx } from '../visual/WorldPostFx';
import { iconSvg, resolveIconName, type IconName } from '../visual/iconPaths';
import { canSpend, couponsForChest, couponsForRoom, nextSpectrumGoal, rollShop, settleCoupons, spendCoupons, unlockedSpectrum, type ShopSlot } from '../data/shop';
import { computeEvolutionStats, describeEvolution, NEUTRAL_EVOLUTION_STATS, type EvolutionStats } from '../data/evolution';

/**
 * 诡商摊位（局内商店）。
 *
 * 从「一个样本价的单件商品」升级为「4 格货架」。
 * 2026-10-17：取消独立的「催化券」，直接花样本（用户要求）。
 * 花掉的样本就是放弃的撤离收益（撤离按 0.5 折算），取舍因此更直观。
 *   两者构成一个清晰的抉择：**带出去，还是现在换成战力**。
 * - 货架按层数推进内容，且每层保底稀有，详见 data/shop.ts 的注释。
 */
interface MerchantStall {
  /** 柜台构件（宽台面 + 后立招牌板 + 台面货箱）。 */
  station: StationView;
  stands: MerchantStand[];
  /** 定向投资台（与货架分开的第 5 个交互物） */
  investStand?: { station: StationView };
}

interface MerchantStand {
  slot: ShopSlot;
  station: StationView;
  bought: boolean;
}
import { getBossConfigForLayer } from '../data/bosses';
import { pacingHeatRise } from '../data/balance';
import { dashExitSpeed, dashRampSpeed, dashStartSpeed } from '../combat/dashProfile';
import { planModeShards } from '../visual/modeShards';
import { ATTACK_BUFFER_SEC, DASH_BUFFER_SEC, HEAVY_HIT_STOP, LIGHT_HIT_STOP, hitTierFor, pitchJitter, resolveAttackPhase, squashCurve, stretchCurve } from '../visual/feedback';
import type { FeedbackTier } from '../visual/feedback';
import { describeElectronState, overloadTick } from '../combat/electronState';
import type { ElectronState } from '../combat/electronState';
import { BAG_UPGRADE_AMOUNT, BAG_UPGRADE_COST, loadDashCdMult, loadSpeedMult, describeLoad } from '../combat/load';
import { rollPressureFraction } from '../combat/electronPressure';
import { applyShieldDecay, applyShieldGain, clampShieldToCap, computeShieldCap } from '../combat/shield';
import { pickBoons, getBoonDef, sampleDisabledBoons, rollSpecialChoices, BOON_POOL, SPECIAL_BOONS, boonRarityValue } from '../data/upgrades';
import { linkKeywords } from '../data/keywords';
import type { BoonDef } from '../data/upgrades';
import { SCHOOL_COLORS, RARITY_COLORS, RARITY_LABELS, SCHOOL_NAMES, SCHOOL_SYMBOLS, SLOT_ICONS, SLOT_NAMES, formatBoonDesc } from '../data/upgrades';
import { gameState } from '../state/GameState';
import type { ReactionMode } from '../state/GameState';
import {
  damagePlayerState,
  gainFreeElectrons,
  playerEnergyRatio,
  resetRun,
  restorePlayerCharge,
  restorePlayerEnergyFull
} from '../state/GameState';
import {
  profileState, saveProfile, applyProgress,
  getActiveRelicDefs, getRelicLevel, settleGearForRun
} from '../state/ProfileState';
import { activeRelicSets } from '../data/relics';
import { dyes, getDye, resolveMix, DYE_SLOT_MULTIPLIERS } from '../data/dyes';
import type { DyeEffectType } from '../data/dyes';
import { relicDefs } from '../data/relics';
import { mobileInput, resetQueuedActions } from '../input/mobileInput';
import { hapticStrike } from '../utils/haptic';
import {
  CAPTURE_ANIM,
  ELECTRON_PAIR_ANIM,
  ELECTRON_PAIR_LIFETIME,
  ORBIT_CAPACITY,
  annihilatePair,
  captureElectron,
  createOrbit,
  MIN_ENEMY_ELECTRONS,
  orbitVisualParams,
  pickSlotToward
} from '../combat/orbit';
import type { OrbitState, OrbitVisualState } from '../combat/orbit';
import { diamondS as computeDiamondS, projectInside } from '../utils/diamond';
import type { Diamond } from '../utils/diamond';
import { getVisualProfile } from '../visual/quality';
import { entityGlow, playerGlow } from '../visual/glowBalance';
import { depthFromXZ, projectXZ } from '../utils/projection';
import { getSettings } from '../state/SettingsState';
import { computeFontScale, computeUiScale, currentViewportMetrics, isTouchDevice } from '../ui/uiScale';
import { RunRng } from '../utils/RunRng';
import { FxRng, DualClock } from '../visual/visualEvent';
import type { VisualKind } from '../visual/visualEvent';
import { AudioDirector, buildSfxRequest } from '../audio/AudioDirector';
import { castRampVolume, resolveSfxCue, type SfxCueId } from '../audio/SfxCues';
import { BgmManager } from '../utils/BgmManager';
import { SfxLimiter } from '../utils/SfxLimiter';
import { FxPool, FX_TEX } from '../utils/Fx';
import { FxKit, type AfterimageSource } from '../fx/kit';
import { toFxPoint } from '../fx/kit/point';
import { ArcBatch } from '../fx/ArcBatch';
import { DeathResidue } from '../fx/DeathResidue';
import { EphemeralSweep } from '../fx/EphemeralSweep';
import { WorldLayer, bakeWorldAtlas, ENEMY_ATLAS_KEYS, WL_TEX, MemberSprite, DISC_FRAME_PX, DISC_CONTENT_R, type EnemyViewLike } from '../fx/WorldLayer';
import { ShapeBatch } from '../fx/ShapeBatch';
import { iconTextureKey } from '../visual/IconBaker';
import { createStation } from '../visual/Stations';
import type { StationView } from '../visual/Stations';
import { planIdleSway } from '../fx/presentation';
import { LoadMonitor } from '../utils/Quality';
import { BoonSpawnScheduler } from '../utils/BoonSpawnScheduler';
import { generateTerrain } from '../world/biomes';
import { addLayers, claimMilestones, isRunawayCancel, reactionDamageMult } from '../combat/reaction';
import { TutorialController } from '../tutorial/TutorialController';
import { FONT_STACK } from '../visual/fontStack';
import { hudStackedLineY } from '../visual/hudSpace';
import { P } from '../../config/params';

interface RuntimeEnemy {
  // 普通敌人 = MemberSprite 成员位（零显示对象）；精英 = 真 Image（Glow 滤镜需要）。
  // 两者都满足 EnemyViewLike（见 fx/WorldLayer.ts 的接口说明）。
  view: EnemyViewLike;
  aura: EnemyViewLike;
  glow: EnemyViewLike;
  /**
   * 当前电子数 —— 敌人唯一的生命值。派生自 `orbit.count`，不单独存一份，
   * 否则氧化/还原改了一边、另一边没改，生命读数就会与轨道画面脱节。
   */
  readonly electrons: number;
  /** 电子容量（唯一生命上限），派生自 `orbit.capacity`。 */
  readonly electronCapacity: number;
  speed: number;
  kind: EnemyKind;
  /** 多层电子可视圆点：剩余层数 = 未被打空的层，打空一层就销毁一颗。 */
  layerPips: MemberSprite[];
  /** 剩余层数（含当前正在打的那层）；归零即死。 */
  layersLeft: number;
  /** 每层的电子段大小（总电子数按层均分，层尽才死 —— m18101）。 */
  layerSize: number;
  /** 敌人光晕色（击杀残渣/碎屑取色用；原先读 glow.fillColor，成员位后改走这里）。 */
  glowTint: number;
  attackTimer: number;
  shotTimer: number;
  stunTimer: number;
  pushX: number;
  pushY: number;
  orbit: OrbitState;
  enteredCombat: boolean;
  orbitAngle: number;
  orbitArcs: Phaser.GameObjects.Arc[];
  chargeTimer: number;
  chargeActive: boolean;
  /** 坦克冲撞前摇：剩余秒数 / 指向线（>0 时钉在原地蓄势，不开新动作）。 */
  chargeWindup: number;
  /** 蓄力前摇总时长（秒，用于推导收束进度；mark 本体已数据化走 markBatch）。 */
  chargeTotal: number;
  /** 近战攻击前摇：剩余秒数 / 判定半径 / 预警圈（>0 时该敌人停在蓄力中）。 */
  windupTimer: number;
  windupRange: number;
  /** 近战前摇总时长（秒，同上）。 */
  windupTotal: number;
  /** DoT 视觉状态（点燃/酸蚀）：效果存续期与颜色（updateEnemies 据此发粒子）。 */
  dotFxUntil: number;
  dotFxColor: number;
  /** DoT 粒子发射累加器（毫秒）。 */
  dotFxAcc: number;
  /** 燃烧/腐蚀 DoT：剩余秒数、每跳伤害、特效色。 */
  dotTimer: number;
  dotTick: number;
  dotDamage: number;
  dotColor: number;
  /** 移速倍率（减速效果）。 */
  slowMult: number;
  /** 光谱弱点染料 ID（攻击该染料克制颜色+30%伤害）。 */
  weaknessDyeId: string | null;
  /** 是否已死亡（防止同一帧内多次结算导致重复计数）。 */
  dead: boolean;
  /** 命中反馈合并窗口：窗口内多跳累加成一次碎片迸发（见 addHitFeedback）。 */
  pendingDamage: number;
  damageColor: string;
  /** 窗口关闭时刻（ms，this.time.now 基准）；0 = 当前无待吐出的累加。 */
  damageFlushAt: number;
  /** 精英怪：金色标识环 + 属性强化（精英房专属）。 */
  isElite: boolean;
  eliteRing: Phaser.GameObjects.Rectangle | null;
}

/** 伤害数字合并窗口（ms）：窗口内对同一敌人的多跳伤害累加成一条浮字吐出。 */
const DAMAGE_FEEDBACK_WINDOW_MS = P.scene.damageFeedbackWindowMs;

/** 背包已满提示的最小间隔（ms）：掉落物贴身后每帧都会尝试拾取，提示不能跟着每帧刷新。 */
const GEAR_DROP_DENIED_COOLDOWN_MS = P.scene.gearDropDeniedCooldownMs;

/** 仪器图标的展示尺寸与配色：图标本体走烘焙勾线纹理（`icon:<name>`），颜色只在此一处维护。 */
const INSTRUMENT_ICON_SIZE = P.scene.instrumentIconSize;
const INSTRUMENT_ICON_COLOR: Partial<Record<IconName, number>> = {
  burner: 0xff6b35,
  icebath: 0x4ecdc4,
  still: 0xc084fc,
  electrolytic: 0xfde047,
  reactor: 0x5cffb1,
};

/**
 * 玩家弹体（B2-2b 数据化）：纯数据记录，无显示对象——由 shotBatch（ShapeBatch）
 * 在 updateProjectiles 里逐帧 SDF 绘制。光晕/脉冲的有效透明度按旧版
 * 「fillAlpha × alpha 属性」的乘积语义复刻（见 updateProjectiles 内的算式）。
 */
interface RuntimeProjectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  target?: RuntimeEnemy | null;
  bossTarget?: boolean;
  boost?: number;
  /** B2-2b 视觉参数 */
  /** 中层光晕色（= 模式色）。 */
  color: number;
  /** 外层大光晕半径；0 = 无。 */
  glow2R: number;
  /** 外层光晕描边宽；0 = 无。 */
  glow2StrokeW: number;
  /** 中层光晕半径。 */
  glowR: number;
  /** 主体半径。 */
  r: number;
  /** 主体填充色（主武器黄 / 多重紫）。 */
  bodyColor: number;
  /** 主体描边宽。 */
  strokeW: number;
  /** 主体描边色。 */
  strokeColor: number;
}

/**
 * 敌方弹体（B2-2a 数据化）：纯数据记录，无显示对象——由 shotBatch（ShapeBatch）
 * 在 updateEnemyProjectiles 里逐帧 SDF 绘制（填充圆 + 描边圆 + 光晕圆）。
 * 每颗弹体从 2 个 ADD Arc 对象 → 0（密集弹幕下最多省 ~90 个瞬态对象）。
 */
interface RuntimeEnemyProjectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 弹体填充色。 */
  color: number;
  /** 弹体半径（px）。 */
  r: number;
  /** 描边宽度（px）。 */
  strokeW: number;
  /** 描边色。 */
  strokeColor: number;
  /** 光晕半径（px）。 */
  glowR: number;
  /** 光晕 alpha。 */
  glowA: number;
}

interface RoomDoor {
  x: number;
  y: number;
  target: RoomDef;
  /**
   * 门构件（两根门柱 + 过梁 + 门内光幕 + 门槛）。
   *
   * 用户 m03429：觉得「扁」的是**前往下一个房间的交互点**，不是房间地形 ——
   * 原实现是 `add.ellipse(150, 70)` 的 ADD 地台，读作「地上摊了一张贴图」。
   * 用户 m07910 进一步指出：即使立起来了，它仍是「一个圆顶矩形 + 一圈描边」，
   * 和已经换成棱柱语言的装置不是同一种东西。现在走 `shape:'gate'`：
   * 柱子有顶面/左面/右面三段明暗，过梁压在柱顶上，门洞里的光幕是「墙后的一束光」，
   * 门槛把门钉在地上。
   */
  station: StationView;
}

/** 已脱离轨道的电子对：互绕漂浮，存在时间结束后自动破碎。 */
interface ReactionPair {
  x: number;
  y: number;
  angle: number;
  spin: number;
  life: number;
  mine: Phaser.GameObjects.Arc;
  theirs: Phaser.GameObjects.Arc;
}

/**
 * 酸池 / 毒雾。
 *
 * 旧实现是「两个 ADD 圆 + 一个描边环」——正是用户 m03170 明确不要的
 * 「单纯圆形环的缩放、平移类特效」，而且 ADD 圆会把地面点亮，读作「发光的地毯」。
 * 现在它改成**雾气**：落点撒一团绿雾，存活期间持续补撒，伤害判定仍按
 * `radius` 走（雾是表现，判定不变）。
 */
interface AcidPool {
  x: number;
  y: number;
  radius: number;
  ttl: number;
  tick: number;
}

/** 击杀掉落的自由电子：接触拾取 +1，是特殊攻击的强化资源（可囤积在地面）。 */
interface ElectronDrop {
  view: MemberSprite;
  halo: MemberSprite;
  /** 电子已满时提示的冷却（秒）。 */
  fullHintCd: number;
}

/** 投掷炸弹：抛向落点，到达后 AoE 爆炸伤害玩家。 */
interface ThrownBomb {
  view: Phaser.GameObjects.Arc;
  fromX: number; fromY: number;
  toX: number; toY: number;
  ttl: number; // 剩余飞行时间
  total: number;
  radius: number;
}

/** 烟雾云：在地图某处产生，模糊玩家视野（深色遮罩，非 ADD）。 */
interface SmokeCloud {
  view: Phaser.GameObjects.Arc;
  ttl: number;
  maxTtl: number;
}

interface RuntimeBoss {
  view: Phaser.GameObjects.Image;
  aura: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Arc;
  config: import('../data/bosses').BossConfig;
  phase: 1 | 2 | 3;
  slamTimer: number;
  slamTelegraph: Phaser.GameObjects.Arc | null;
  orbits: OrbitState[];
  orbitArcs: Phaser.GameObjects.Arc[][];
  orbitRings: Phaser.GameObjects.Ellipse[];
  orbitAngle: number;
  shotTimer: number;
  aoeTimer: number;
  /** 链式反应母体：分裂小怪计时器 */
  splitTimer: number;
  /** 氧化之主：温度熔毁倒计时 */
  meltdownTimer: number;
  /** 电解领主：麻痹效果计时器 */
  stunTimer: number;
  /** 各 Boss 专属攻击（射线/投弹/酸雾/烟雾）计时器 */
  specialtyTimer: number;
  /** Boss 所属层 */
  layer: number;
}

const BOSS_ORBIT_RADII = [118, 150, 182, 214, 246, 278, 310, 342];
const BOSS_ORBIT_COLORS = [0xff8a4c, 0xffa34c, 0xfde047, 0xc6f15a, 0x67e8f9, 0x5cd6f2, 0x9d8cff, 0xff5c7a];

/** 特殊攻击长按蓄力时长（秒）。 */
const SPECIAL_CHARGE_SEC = P.combat.specialChargeSec;

/**
 * 光剑（近战）特殊攻击「旋斩」的节拍（用户 2026-11-29：特殊攻击间隔 -35%）。
 *
 * 原来三斩在 0/260/520ms 触发、每斩扫掠 320ms，整段约 840ms；间隔压到 65% 后
 * 变成 0/169/338ms、每斩 208ms，整段约 546ms。扫掠时长同比缩放，避免下一斩
 * 追上上一斩的残留刀光（两段刀光叠在同一角度会读成「卡住不走」）。
 * 无敌窗口同步缩放：原 0.42s 覆盖前两斩，现 0.42 × 0.65 ≈ 0.27s。
 */
const SPIN_SLASH_INTERVAL_MS = P.combat.spinSlashIntervalMs;
const SPIN_SLASH_SWEEP_MS = P.combat.spinSlashSweepMs;
const SPIN_SLASH_IFRAME_SEC = P.combat.spinSlashIframeSec;

/** 裂变冲击基础范围半径（像素），受 AOE 倍率影响。 */
const FISSION_RADIUS = P.world.fissionRadius;

/** 毒雾 / 酸池的持续结算间隔（秒），与描述「每秒」一致。 */
const POOL_TICK_SEC = P.world.poolTickSec;

/** 通往下一个房间的门：竖立拱门的宽高（px）。见 `RoomDoor.platform` 注释。 */
const GATE_W = P.world.gateW;
const GATE_H = P.world.gateH;

/** 撤离立柱的尺寸（比房间门更高大，因为它是单局目标的终点）。 */
const EXTRACT_W = P.world.extractW;
const EXTRACT_H = P.world.extractH;

/**
 * 用户 m18021 第 2 条：玩家卫星三轴环绕的 z 分量参数。
 * 相对轨道半径的比例、每颗卫星的相位步进（rad）、投影到屏幕 y 的系数（2:1 菱形等距）。
 */
const ORBIT_Z_RATIO = P.world.orbitZRatio;
const ORBIT_Z_PHASE_STEP = P.world.orbitZPhaseStep;
const ORBIT_Z_Y_RATIO = P.world.orbitZYRatio;

/** 装备槽在 2×2 舞台里的栅格位置（角色占中间第 2 列、跨两行）。 */
const SLOT_AREA: Record<'armor' | 'core' | 'bag' | 'boots', string> = {
  armor: '1 / 1',
  core: '1 / 3',
  bag: '2 / 1',
  boots: '2 / 3'
};

interface OrbitRing {
  radius: number;
  tiltX: number;
  spin: number;
  spinSpeed: number;
  speed: number;
  phase: number;
  /** 用户 m18021 第 2 条：轨道面的第二相位（缓慢进动）与其角速度，驱动卫星的 z 分量。 */
  tiltPhase: number;
  tiltSpeed: number;
  /**
   * 卫星沿轨道累积的行程（弧度）。必须用累加 dt 而不是 `this.time.now`：
   * 定格（update 早退）期间 dt 停走而墙钟继续前进，用 time.now 会让电子每次命中后
   * 相对轨道环跳一下，久战错位（用户 m18101「圈的旋转还没和电子同步」）。
   */
  travel: number;
}

/** 环绕卫星（自由电子的实体化）：数量实时映射 gameState.freeElectrons（上限=电子扩容上限 5）。 */
interface OrbitSatellite {
  electron: Phaser.GameObjects.Arc;
  glow: Phaser.GameObjects.Arc;
  glowLayers: Phaser.GameObjects.Arc[];
  innerHalo: Phaser.GameObjects.Arc;
  outerHalo: Phaser.GameObjects.Arc;
  /** 平滑后的透明度：获得/失去电子时淡入淡出而不是闪现消失 */
  alpha: number;
}

/** HUD 脉冲通道：UIScene 收到后只做短暂 scale/alpha 动效，不改常驻读数。 */
type HudPulseChannel = 'ehp' | 'shield' | 'electron' | 'sample' | 'temperature' | 'danger';

/** 状态面板重建前的焦点身份：槽位按槽名，携带格按装备 id（数组下标会随整理挪动）。 */
type StatusPanelFocusToken =
  | { kind: 'slot'; slot: GearSlot }
  | { kind: 'gear'; id: string };

export class GameScene extends Phaser.Scene {
  private readonly worldWidth = 4800;
  private readonly worldHeight = 2400;
  private readonly diamondCx = this.worldWidth / 2;
  private readonly diamondCy = this.worldHeight / 2;
  private readonly diamondA = this.worldWidth / 2;
  private readonly diamondB = this.worldHeight / 2;
  private orbitRings: OrbitRing[] = [];
  /**
   * 玩家电子卫星的合并绘制器。
   *
   * 真机实测每个显示对象约 0.066 ms 固定成本，而卫星是 6 槽位 ×
   * （electron + glow + glowLayers×3 + innerHalo + outerHalo）= 最多 42 个圆。
   * 它们现在全部不进显示列表，由这 2 个 Graphics 每帧画完（见 `fx/ArcBatch.ts`）。
   */
  private arcBatch: ArcBatch | null = null;
  /**
   * 世界实体批处理层（渲染重构方案-01 M1，路线 B）：自由电子掉落与击杀残渣
   * 收进 SpriteGPULayer 成员位——每带 1 个显示对象，替代「一个实体一个对象」。
   * 详见 `fx/WorldLayer.ts`；路线 A（敌人搬入）时在这里追加敌人带。
   */
  private world: WorldLayer | null = null;
  /** 环绕卫星池：长度 = 自由电子上限（商店扩容后 5），显示数量 = 当前自由电子数 */
  private orbitElectrons: OrbitSatellite[] = [];
  private static readonly ORBIT_ELECTRON_SLOTS = 6;
  private orbitColor = 0x67e8f9;
  private glowSmoothX: number[] = [];
  private glowSmoothY: number[] = [];
  private readonly diamond: Diamond = {
    cx: this.diamondCx,
    cy: this.diamondCy,
    a: this.diamondA,
    b: this.diamondB
  };
  private isTouch = false;
  private enemyProjectiles: RuntimeEnemyProjectile[] = [];
  /** 敌方弹体的 SDF 批（B2-2a）：深度 0、动态插入语义（同深度最上），全 ADD。 */
  private shotBatch: ShapeBatch | null = null;
  /** 前摇标记的 SDF 批（B2-2c）：近战预警圈 + 坦克冲撞指向线，深度 103，全 ADD。 */
  private markBatch: ShapeBatch | null = null;

  /** 弹体数据记录构造（B2-2a：无显示对象）。 */
  private enemyShotData(x: number, y: number, angle: number, speed: number, color: number, r: number, strokeW: number, strokeColor: number, glowR: number, glowA: number): RuntimeEnemyProjectile {
    return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, color, r, strokeW, strokeColor, glowR, glowA };
  }
  private acidPools: AcidPool[] = [];
  /** 击杀残渣池（搜打撤的「搜」记忆锚点）：撒一次碎屑+焦痕，全部带 TTL 与 FIFO 上限。 */
  private deathResidue!: DeathResidue;
  /**
   * 一次性表现对象的兜底清扫（见 `ephemeralFx`）。
   * 为什么要它：tween 的 `onComplete` 在被打断时永不触发，对象会永久留在显示列表里
   * （用户 2026-10-31「攻击产生的粒子有概率残留」）。不用 `time.delayedCall` 兜底，
   * 因为 Clock 靠每帧累加 delta，卡顿时反而不推进。登记与清扫统一走 `fxClock`。
   */
  private readonly ephemeral = new EphemeralSweep();
  /** 清房祝福光团的延时排程：与表现时钟同域，暂停/慢动作时冻结。 */
  private readonly boonSpawn = new BoonSpawnScheduler();
  private pendingBoonSpecial = false;
  private bombs: ThrownBomb[] = [];
  private smokeClouds: SmokeCloud[] = [];
  private reactionPairs: ReactionPair[] = [];
  private electronDrops: ElectronDrop[] = [];
  private boss: RuntimeBoss | null = null;
  private player!: Phaser.GameObjects.Image;
  private playerBody!: Phaser.Physics.Arcade.Body;
  /**
   * 地形棱柱障碍组。createAtmosphere() 在 create() 里早于玩家物理体执行，
   * 彼时 playerBody 尚未赋值，碰撞器无法在生成时注册——先存这里，
   * 等玩家物理体就绪后再由 setupTerrainCollision() 补挂。
   */
  private terrainObstacles: Phaser.Physics.Arcade.StaticGroup | null = null;
  private readonly playerBaseScale = 92 / 128;
  private attackRecoil = 0;
  private boundaryGraphics!: Phaser.GameObjects.Graphics;
  private boundaryWarning!: Phaser.GameObjects.Arc;
  private keys!: Record<'up' | 'down' | 'left' | 'right', Phaser.Input.Keyboard.Key>;
  private enemies: RuntimeEnemy[] = [];
  private projectiles: RuntimeProjectile[] = [];
  private interactKey!: Phaser.Input.Keyboard.Key;
  private attackKey!: Phaser.Input.Keyboard.Key;
  private modeKey!: Phaser.Input.Keyboard.Key;
  private weaponKey!: Phaser.Input.Keyboard.Key;
  private bgm: BgmManager | null = null;
  private attackTimer = 0;
  /** 表现事件序号：拼 `eventId` 用于 director 去重（同一判定只消费一次）。 */
  private visualSeq = 0;
  /** 表现时钟累计（随慢放缩放），供 `EphemeralSweep` 与特效 TTL 使用。 */
  private fxClockMs = 0;
  /** 定格期间是否已暂停 Arcade 物理世界（与 fxKit.cinematic 的定格计时成对恢复）。 */
  private hitStopPaused = false;
  /** 命中前冲：短促的位移冲刺（不用一次性冲量——会被 maxVelocity 与 drag 吃掉）。 */
  private lungeTimer = 0;
  private lungeDur = 0.14;
  private lungeVX = 0;
  private lungeVY = 0;
  /** 攻击输入缓冲计时：按下时攻击尚在冷却，则在窗口内自动补发。 */
  private attackBufferTimer = 0;
  /** 冲刺输入缓冲计时。 */
  private dashBufferTimer = 0;
  /** 玩家挤压拉伸动画计时（攻击/冲刺/受击的重量感）。 */
  private playerSquashTimer = 0;
  private playerSquashTotal = 0;
  private playerSquashStrength = 0.12;
  private playerSquashStretch = false;
  private attackHoldTimer = 0;
  private specialAttackReady = false;
  private prevAttackHeld = false;
  /** PC 鼠标左键是否按住（左键长按与空格一样可蓄力特殊攻击）。 */
  private mouseAttackHeld = false;
  /** 本次长按是否已在按下瞬间出过普攻，避免松开时重复攻击。 */
  private pressAttackFired = false;
  /** 蓄力满后等待释放的状态（脉冲提示"释放以触发特殊攻击"）。 */
  private specialCharged = false;
  private chargePulseSounded = false;
  /** 特殊攻击蓄力视觉：外圈 + 内圈 + 提示文字 */
  private specialChargeFx: {
    color: number;
    outer: Phaser.GameObjects.Arc;
    inner: Phaser.GameObjects.Arc;
    /** 蓄力期间显示的武器本体（剑刃/炮管）。 */
    weapon: Phaser.GameObjects.Container;
    /** 武器尖端/炮口的充能光团（蓄力动画用）。 */
    tipGlow: Phaser.GameObjects.Arc;
    tipCore: Phaser.GameObjects.Arc;
    /** 持久化的充能进度圆（不再每帧重建）。 */
    fill: Phaser.GameObjects.Arc;
  } | null = null;
  /** 祝福「分子壁垒」生成的护盾墙。 */
  private shieldWalls: { x: number; y: number; angle: number; halfW: number; halfH: number; view: Phaser.GameObjects.Rectangle; ttl: number }[] = [];
  /** 祝福「共振冲刺」：冲刺后下一次攻击强化数值。 */
  private nextAttackBoost = 0;
  /** 护盾外圈视觉。 */
  private shieldViz: Phaser.GameObjects.Arc | null = null;
  /** 祝福「氧化雾 / 腐蚀扩散」生成的持续结算场地池。 */
  private mistPools: { view: Phaser.GameObjects.Arc; halo: Phaser.GameObjects.Arc; x: number; y: number; radius: number; ttl: number; maxTtl: number; tick: number; count: number; color: number; bubbleAcc?: number }[] = [];
  // ---- 房间链状态 ----
  private roomDef: RoomDef = generateStartRoom();
  private roomDoorTargets: RoomDef[] = [];
  private roomDoors: RoomDoor[] = [];
  private roomWaveCooldown = 0;
  private roomEnterTimer = 0;
  private roomClearTimer = 0;
  private travelTimer = 0;
  private pendingSpawns = 0;
  private runWaveCounter = 0;
  private extractionEnabled = false;
  /** 本局装备/样本是否已结算（死亡或撤离成功）：防止战报界面再按 E 重复入账。 */
  private runSettled = false;  private extractionPressureTimer = 0;
  private chest: { station: StationView; reward: RoomReward; gearDrop: string | null; opened: boolean } | null = null;
  private merchant: MerchantStall | null = null;
  /** 摊位标题上一次写进去的样本数（避免每帧重建 Text 纹理）。 */
  private instrument: { view: StationView['view']; label: Phaser.GameObjects.Text; offer: InstrumentOffer; used: boolean; station: StationView } | null = null;
  private eventTerminal: { view: StationView['view']; label: Phaser.GameObjects.Text; used: boolean; station: StationView } | null = null;
  /** 染料房：染料罐 / 调色盘装置（每个 station 提供一个可吸收的染料 id） */
  private dyeStations: { x: number; y: number; dyeId: string; view: StationView['view']; label: Phaser.GameObjects.Text; station: StationView }[] = [];
  /**
   * 本房间所有装置（染料罐/事件终端/仪器），用于每帧刷新 2.5D 深度带。
   * 与 `dyeStations` 等业务表并存：业务表管交互，这张表只管遮挡排序。
   */
  private roomStations: StationView[] = [];
  /** 染料房形态：'vat' 染缸 3 选 1（填副槽/底槽），'palette' 调色盘（主+副混色填底槽） */
  /** 染料房写入的目标槽位（1 副槽 / 2 底槽） */
  /** 房间内辅助视觉对象（宝箱/商人/撤离区光效等），换房时统一销毁。 */
  private roomProps: Phaser.GameObjects.GameObject[] = [];
  /** 敌人生成预告的定时器与标记，换房时统一取消，防止旧预告在新房间落地。 */
  private spawnTelegraphs: Phaser.Time.TimerEvent[] = [];
  private telegraphMarkers: Phaser.GameObjects.Rectangle[] = [];
  private roomBannerText!: Phaser.GameObjects.Text;
  private roomTintRect!: Phaser.GameObjects.Rectangle;
  private dashCount = 0;
  private dashNextReadyTimer = 0;
  private dashWindowTimer = 0;
  private dashMotionTimer = 0;
  /**
   * 冲刺的**速度控制窗口**（秒）：= motionSec + rampInSec。
   * 与 dashMotionTimer（无敌窗口）分开，是为了让「起步加速」不额外增加无敌时间。
   */
  private dashControlTimer = 0;
  private dashControlTotal = 0;
  /** 本次冲刺的方向与速度剖面（起步值 → 峰值）。 */
  private dashDirX = 1;
  private dashDirY = 0;
  private dashStartSpeed = 0;
  private dashPeakSpeed = 0;
  /** 冲刺收尾过渡剩余时间（秒）：期间把速度线性减到常规上限，而不是一帧硬夹。 */
  private dashExitTimer = 0;
  /** 收尾过渡开始时的速度（px/s），用于线性插值。 */
  private dashExitFromSpeed = 0;
  /**
   * **本段**冲刺的收尾时长（秒）：一段 1s（滑出去再慢慢收），二段 0.05（急收）。
   * 二段按下时会把 `dashExitTimer` 清零重新计时，所以两段的减速永不叠加。
   */
  private dashExitBlendSec = P.dash.exitBlendSec;
  /**
   * **本段**的起步加速时长（秒）＝ min(rampInSec, motionSec)。
   *
   * 把 ramp 的读取改成 `this.dashRampSec` 是因为曾经把内容写成
   * 「控制窗口 = motionSec + rampInSec」，但实际窗口只按 motionSec 走，ramp 被截断。
   * 现在截断后窗口结束时恰好顶到峰值；若把 rampInSec 调回很小（0.05 之类），
   * 这里的值就是 ramp 本身。
   */
  private dashRampSec = P.dash.rampInSec;
  /**
   * 收尾减速的**目标速度**（px/s）：有方向输入 → 常规上限（滑到走路速度无缝接上）；
   * 松手 → 0（一路滑到停）。
   *
   * 说明：这个字段用于「收尾目标 = 玩家当下的意图」，避免最后一段被 drag 掐断。
   */
  private dashExitToSpeed = 0;
  /** 是否处于冲刺速度控制窗口（起步加速 / 峰值巡航）。 */
  private dashControlActive = false;
  /** 受伤后的无敌窗口剩余时间（秒），见 P.player.hurtIFrameSec */
  private playerHurtIFrameTimer = 0;
  /** 挥刀瞬间的无敌窗口（秒）：近战出手到收招之间受击无效（用户 m17949）。 */
  private playerSwingIFrameTimer = 0;
  /** 受击僵直剩余秒数：只作用于玩家本身（m17275），期间不接受移动输入。 */
  private playerStaggerTimer = 0;

  /** 高温热屑发射节流（m17399）：温度越高间隔越短、颗粒越多，让「高温」持续可读。 */
  private heatFxTimer = 0;
  private playerDying = false;
  private playerOrbitState: OrbitVisualState = 'idle';
  private playerOrbitTimer = 0;
  private lastDirection = new Phaser.Math.Vector2(1, 0);
  private extractZone: Phaser.GameObjects.Rectangle | null = null;
  private extractionText: Phaser.GameObjects.Text | null = null;
  /** 撤离点图标：与提示文字同色，贴在其左侧。 */
  private extractionIcon: Phaser.GameObjects.Image | null = null;
  /** 撤离立柱的可见本体（竖立拱门 + 光带），判定仍走 extractZone。 */
  private extractBeacon: Phaser.GameObjects.Graphics | null = null;
  /** 撤离立柱的发光层（ADD）。与实体分开：ADD 只能加亮，画不出暗面，
   *  2.5D 的明暗梯度必须由 NORMAL 层承担（见 paintExtractionBeacon 注释）。 */
  private extractGlow: Phaser.GameObjects.Graphics | null = null;
  /** 当前撤离房呈现的撤离点类型（进房时按温度/试剂/Boss 进度选定，§6.4） */
  private extractionDef: ExtractionDef = EXTRACTION_DEFS.vent;
  private roomBoundaryColor = 0x67e8f9;
  private upgradeChoices: BoonDef[] = [];
  private upgradeSelectionActive = false;
  private boonOverlayEpoch = 0;
  /**
   * 事件面板是否打开。与祝福面板共用同一套冻结约定：打开期间战斗分支整体早退，
   * 读选项的时间不该计入生存成本（事件房不会有战斗，但玩家可能在撤离空档撞上）。
   */
  private eventOverlayActive = false;
  /** 当前打开的事件定义（关闭时置 null）。 */
  private activeEvent: EventDef | null = null;
  /** 事件面板已结算完毕，等玩家关闭；期间不再重复结算。 */
  private eventResolved = false;
  private eventKeyHandler: ((ev: KeyboardEvent) => void) | null = null;
  /** 事件面板视图：懒创建一次，骨架与选项节点跨事件复用（src/ui/eventPanelView.ts）。 */
  private eventView: EventPanelView | null = null;
  /** 祝福面板的数字键快选监听（1/2/3 直选、Esc 跳过）。必须成对挂/摘，否则多次弹出会叠加。 */
  private boonKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private boonPickup: { glow: Phaser.GameObjects.Image; ring: Phaser.GameObjects.Ellipse; beam: Phaser.GameObjects.Image; label: Phaser.GameObjects.Text; choices: BoonDef[] } | null = null;
  private ambientLight!: Phaser.GameObjects.Rectangle;
  // ---- 祝福状态（电子轨道系统） ----
  /** 氧化模式额外夺取电子数（玻璃大炮、染色；过载打击见 boonOverloadPressure） */
  private boonExtraElectronOxidize = 0;
  /** 过载打击：进入氧化压制概率结算。 */
  private boonOverloadPressure = 0;
  /** 还原模式额外填充电子数（散热涂层联动） */
  private boonExtraElectronReduce = 0;
  /** 暴击时额外夺取电子数（活性位点 / 紫染·红外染） */
  private boonCritBonus = 0;
  /** 每清完房间恢复的价电子数（自修复） */
  private boonHealValencePerRoom = 0;
  /** 攻击冷却缩减%（催化加速） */
  private boonCdReduction = 0;
  /** 移动速度加成%（降低活化能） */
  private boonMoveSpeedBonus = 0;
  /** 裂变冲击：特殊攻击范围夺取数量 */
  private boonFissionCount = 0;
  /** 链式反应：弹射夺取最近敌人的电子数 */
  private boonChainCount = 0;
  /** 核聚变：特殊攻击夺取电子倍率 */
  private boonSpecialElectronMult = 1;
  /** AOE 范围倍率（橙染 / 等离子体） */
  private boonAoeMult = 1;
  /** 特殊攻击专用 AOE 倍率（v0.2.2：与 boonAoeMult 分离，避免「特殊范围+50%」误作用于普通攻击） */
  private boonSpecialAoeMult = 1;
  /** 引爆冲刺：冲刺爆炸夺取数量 */
  private boonDetonateCount = 0;
  /** 玻璃大炮：受伤额外失去价电子数 */
  private boonGlassCannonPenalty = 0;
  /** 点燃DOT：攻击附加燃烧秒数 */
  private boonIgniteDuration = 0;
  /** 酸蚀：攻击减速+DOT秒数 */
  private boonAcidDuration = 0;
  /** 腐蚀扩散：酸池每秒夺取电子数 */
  private boonCorrodeDps = 0;
  /** 等离子体：额外夺取电子数 */
  private boonPlasmaBonus = 0;
  /** 氧化雾：毒雾每秒夺取电子数 */
  private boonMistDps = 0;
  /** 散热涂层：温度上升减速% */
  private boonHeatReduction = 0;
  /** 碳键护甲：攻击命中生成护盾点数 */
  private boonShieldHeal = 0;
  /** 晶格冲击：眩晕额外夺取电子数 */
  private boonLatticeBonus = 0;
  /** 分子壁垒：护盾墙持续秒数 */
  /** 碳纤冲刺：冲刺获得的护盾值 */
  private boonDashShield = 0;
  /** 活性位点：暴击概率 */
  private boonCritChanceVal = 0;
  /** 共振冲刺：下一次攻击电子倍率 */
  private boonEchoMult = 1;

  // 遗物效果字段
  private relicHealOnKill = 0;
  private relicAtkSpeedBonus = 0;
  private relicCdReduction = 0;
  private relicMaxShield = 0;
  private relicMoveSpeedBonus = 0;
  private relicOxidizeBonus = 0;
  private relicReduceBonus = 0;
  private relicCritChance = 0;
  private relicThornsChance = 0;
  /** 反伤比例（%）：来自遗物档位的 reflectPct，配合 relicThornsChance 决定「反弹多少伤害」。 */
  private relicThornsReflectPct = 0;
  /** 反伤伤害累计器：敌人伤害以「电子」为血量单位，累计满一个电子的伤害再抵消一颗。 */
  private relicThornsPools = new Map<RuntimeEnemy, number>();
  private relicMaxValence = 0;
  /** 遗物「活化电极」：自由电子上限加成 */
  private relicMaxElectron = 0;
  /** 遗物「隔膜电解槽」：背包容量加成（负载更轻） */
  private relicBagCapacity = 0;
  /* ── 装备（搜打撤核心循环）：出击时由携带槽汇总，死亡丢失 ── */
  private gearDamageMult = 1;
  private gearSampleMult = 1;
  private gearMoveSpeedPct = 0;
  private gearCdReduction = 0;
  private gearMaxShield = 0;
  /** 开局（遗物/进化已结算、未含装备）的派生值快照：换装时据此重算，避免重复叠加。 */
  private gearBaseBagCapacity = 0;
  private gearBaseChargeCapacity = 0;
  /** 临时电子夺取倍率（共振冲刺等，攻击时设置，攻击后清除） */
  private electronMult = 1;
  /** 电子类祝福折算：每 +1 颗电子请求 → 0.35 压制概率（v0.2.2 平衡：+N 颗 ≈ +35%×N） */
  private static readonly ELECTRON_TO_PRESSURE = P.boon.electronToPressure;
  /** 压制软上限：约束伤害/电子态倍率折算出的压制压力（防倍率线性爆炸）；过载打击的独立加值在其之外叠加 */
  private static readonly MAX_PRESSURE_BONUS = 2.2;
  /** 单次交互的电子请求上限（失控取消之外的软保险，防极端构筑瞬杀）。 */
  private static readonly MAX_ELECTRON_REQUEST = 8;
  private playerShadowOuter!: Phaser.GameObjects.Ellipse;
  private playerShadowMid!: Phaser.GameObjects.Ellipse;
  private playerShadowInner!: Phaser.GameObjects.Ellipse;
  private playerGlow!: MemberSprite;
  private playerHexHalo!: HexHalo;
  /** 跟随模式色的地面局部补光（ADD 近似）。 */
  private playerLightPool!: LightPool;
  private worldPostFx!: WorldPostFx;
  private playerGlowOuter!: MemberSprite;
  private playerInnerGlow!: MemberSprite;
  private waveIndex = 0;
  private waveTimer = 0;
  private waveSpawnCooldown = 0;
  private bossOrbitDmgScale = 1;


  /** 地面装备掉落：稀有度光柱 + 磁吸拾取（搜打撤的「搜」可视化核心）。 */
  private gearDrops: { beam: Phaser.GameObjects.Ellipse; halo: Phaser.GameObjects.Arc; icon: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle; def: import('../data/gear').GearDef; x: number; y: number; deniedAt?: number }[] = [];

  /**
   * 结算战报面板（撤离成功 / 死亡丢失）：搜打撤的核心反馈，
   * 「带出了什么 / 丢了什么」必须在回到大厅前明明白白呈现。
   * @param title 标题（撤离成功 · XX / 实验事故）
   * @param colorHex 主题色（成功青绿 / 死亡红）
   * @param rows 明细行（label + 数值）
   * @param gears 装备清单（icon/name/rarity 色/是否丢失）
   * @param foot 底部注脚
   */
  private reportContinue: (() => void) | null = null;
  private reportContinueHandler: (() => void) | null = null;
  /** 战报键盘出口（Enter/Space/Esc）：窗口级监听，随 hide 摘除。 */
  private reportKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  /** 战报是否可见：退场动画期间 show 类还在，键盘出口靠它同步失效。 */
  private reportVisible = false;
  /** 战报视图：骨架只建一次，之后每局只 update 增量 patch（2026-12-11 归位）。 */
  private reportView: ReportPanelView | null = null;
  /** 三选一视图：卡片按 index 复用，点击/跳过共用一层委托（src/ui/upgradePanelView.ts）。 */
  private upgradeView: UpgradePanelView | null = null;

  private showRunReport(
    title: string,
    colorHex: string,
    rows: { label: string; value: string; total?: boolean }[],
    gears: { id: string; lost: boolean }[],
    foot: string,
    onContinue?: () => void
  ): void {
    const overlay = document.getElementById('report-overlay');
    const panel = document.getElementById('report-panel');
    if (!overlay || !panel) return;
    this.reportVisible = true;
    // 先睡主循环再填 DOM：与状态面板同理，避免整世界重绘压在入场动画起始帧上。
    sleepRenderGate();
    // 不再自动退出：等待玩家点「继续」（或面板外暗区）
    this.reportContinue = onContinue ?? null;
    const continueHandler = (): void => {
      // 幂等：聚焦按钮上按 Enter/Space 会同时产生 keydown 与原生 click，
      // 两条路径必须只兑现一次「继续」（否则重复淡出、重复转场）。
      if (this.reportContinueHandler !== continueHandler) return;
      this.reportContinueHandler = null;
      const cb = this.reportContinue;
      this.reportContinue = null;
      // 逻辑上立刻「已关」（键盘出口摘掉、reportVisible=false），视觉上把遮罩留到
      // 幕布全黑之后再摘——原来先 hideRunReport() 会让遮罩淡出的这 180ms 里
      // 露出明亮的战场，正是「突兀」的来源。
      this.closeRunReportLogic();
      if (cb) cb();
      else this.hideRunReport();
    };
    this.reportContinueHandler = continueHandler;
    // 装备芯片与主数值都是纯数据：id → 图标/名字/稀有度色在场景侧定好，
    // 视图只负责把字符串放到固定节点上（见 src/ui/reportPanelView.ts）。
    const gearViews: ReportGearView[] = [];
    for (const g of gears) {
      const def = getGear(g.id);
      if (!def) continue;
      const meta = GEAR_RARITY_META[def.rarity];
      gearViews.push({ iconSvg: iconSvg(resolveIconName(def.icon), 15), name: def.name, lost: g.lost, color: meta.color });
    }
    // 结算的节奏（参考 Hades/杀戮尖塔的结算页）：total 行升格成主数值，其余才是明细。
    // 原来 5 行同权重的 key-value 平铺，玩家要先读完全部才知道结果好坏。
    const totalRow = rows.find((r) => r.total);
    const detailRows = rows.filter((r) => r !== totalRow);
    // 视图只建一次：之后每局 update 增量 patch；空装备的「无装备进出」由视图给。
    if (!this.reportView) {
      this.reportView = new ReportPanelView(panel, { onContinue: () => this.reportContinueHandler?.() });
    }
    this.reportView.update({
      title,
      colorHex,
      hero: totalRow ? { label: totalRow.label, value: totalRow.value } : null,
      rows: detailRows.map((r) => ({ label: r.label, value: r.value })),
      gears: gearViews,
      foot
    });
    overlay.classList.add('show');
    overlay.classList.remove('fade-out');
    // 上一轮退场可能停在 cr-out-fade：不清掉的话 renderGate 判「已关」，遮罩期间主循环不休眠。
    clearMotion(overlay);
    // 内层 .report-panel 是静态节点，祖先 display 变化不会重播它自身的 cr-pop-in；
    // 整棵子树一起重启，保证每次战报都有面板入场的缩放淡入（用户 2026-11-29）。
    restartStaticAnimations(panel);
    this.playSfx('alert');
    overlay.onclick = (e) => {
      if (e.target === overlay) this.reportContinueHandler?.();
    };
    // 键盘出口：结算页每局必看，Enter/Space/Esc 与点「继续」走同一条路径。
    // capture 阶段先于教程等既有 window 监听，且只在战报可见时消费——
    // 战报显示时按 Esc 不会顺带把还没结束的教程标记完成。
    this.removeReportKeyHandler();
    this.reportKeyHandler = (ev: KeyboardEvent): void => {
      if (!this.reportVisible) return;
      if (ev.key !== 'Enter' && ev.key !== ' ' && ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      this.reportContinueHandler?.();
    };
    window.addEventListener('keydown', this.reportKeyHandler, true);
    // 面板显示后把焦点交给唯一主出口：键盘/读屏用户不必先 Tab 找按钮。
    document.getElementById('report-continue')?.focus({ preventScroll: true });
  }

  /** 摘掉战报键盘监听；未注册或重复调用都安全。 */
  private removeReportKeyHandler(): void {
    if (!this.reportKeyHandler) return;
    window.removeEventListener('keydown', this.reportKeyHandler, true);
    this.reportKeyHandler = null;
  }

  /** 关闭战报面板（回大厅前调用）。 */
  /** 逻辑收起（摘键盘出口、置「已关」）：视觉上遮罩可能还要留到幕布全黑。 */
  private closeRunReportLogic(): void {
    this.reportVisible = false;
    this.removeReportKeyHandler();
  }

  private hideRunReport(instant = false): void {
    this.closeRunReportLogic();
    const overlay = document.getElementById('report-overlay');
    if (!overlay) return;
    if (instant) {
      // 幕布已经全黑：直接摘掉，别让 180ms 的淡出在黑色里「先露出一角战场」。
      clearMotion(overlay);
      overlay.classList.remove('show', 'fade-out', 'cr-out-fade');
      return;
    }
    this.playSfx('release');
    overlay.classList.add('fade-out');
    // 统一走动效系统：动画结束才摘 show（时长 MOTION.exit，与 CSS 同源）。
    void playOut(overlay, 'fade').then(() => overlay.classList.remove('show', 'fade-out', 'cr-out-fade'));
  }

  /** 状态面板开关（TAB / ☰ 按钮）：打开即暂停游戏，快照当前祝福/装备/属性。 */
  private statusPanelOpen = false;
  /** 关闭淡出的世代号：淡出途中重开会 +1，旧 playOut 回调据此放弃摘 show，
   *  否则 180ms 内的重开会被上一轮的 then 立刻关掉。 */
  private statusPanelEpoch = 0;
  /** 打开前的焦点元素：关闭退场结束后还原（`isConnected` 兜住已被重建移除的节点）。 */
  private statusPanelReturnFocus: HTMLElement | null = null;
  private readonly onStatusBackdropClick = (event: MouseEvent): void => {
    if (event.target === event.currentTarget) this.closeStatusPanel();
  };
  /** 面板内的「关闭」按钮：移动端没有 TAB/Esc，这是唯一可点的出口。
   *  面板已全屏化，遮罩空白处被铺满，backdrop 点击不能作为移动端依赖。 */
  private readonly onStatusCloseClick = (event: MouseEvent): void => {
    event.stopPropagation();
    this.closeStatusPanel();
  };
  private onStatusPanelKey = (e: KeyboardEvent): void => {
    // 关闭时 Tab 是打开快捷键；打开后 Tab 在面板控件内环绕，焦点不逃出面板
    //（Phaser 的 TAB capture 也在打开时解除，否则浏览器默认焦点遍历会被吃掉）。
    if (e.key === 'Tab') {
      if (this.statusPanelOpen) {
        this.trapStatusPanelFocus(e);
        return;
      }
      e.preventDefault();
      this.toggleStatusPanel();
      return;
    }
    // PC 快捷出口：面板打开时 Esc 直接关闭（与事件/祝福面板的肌肉记忆一致）
    if (e.key === 'Escape' && this.statusPanelOpen) {
      e.preventDefault();
      // 同窗口还挂着教程的 Esc 监听：面板打开时由面板独占，避免一按 Esc 顺手完成教程
      e.stopImmediatePropagation();
      this.closeStatusPanel();
    }
  };

  /** 面板打开期间的 Tab 焦点环：只在面板控件之间移动，首尾环绕。 */
  private trapStatusPanelFocus(e: KeyboardEvent): void {
    e.preventDefault();
    const overlay = document.getElementById('status-overlay');
    if (!overlay) return;
    const controls = Array.from(overlay.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ));
    if (controls.length === 0) return;
    const active = document.activeElement as HTMLElement | null;
    const current = active ? controls.indexOf(active) : -1;
    const next = e.shiftKey
      ? (current <= 0 ? controls.length - 1 : current - 1)
      : (current === -1 || current === controls.length - 1 ? 0 : current + 1);
    controls[next]?.focus();
  }

  public toggleStatusPanel(): void {
    // 状态面板走 HTML（用户 2026-10-31：Phaser 版文字/图标重叠错位且没有动画，
    // 改回 DOM 面板——入场/错峰淡入交给 CSS，读数由 buildStatusPanel 填充）
    if (this.statusPanelOpen) {
      this.closeStatusPanel();
      return;
    }
    if (this.playerDying || this.upgradeSelectionActive) return;
    // 其它 DOM 面板（设置/染色/遗物/装备库）打开时不叠加
    // 关闭态从 2026-12-11 起是 `is-closed`（visibility 隐藏、保留布局），
    // 不能再按 `[hidden]` 判断——那会把「已关闭」的面板也当成打开着。
    if (document.querySelector('.ui-panel:not(.is-closed):not([hidden])')) return;
    // 先睡主循环，再改 DOM：observer 的微任务赶不上这一帧，
    // 那一帧仍会跑完整世界重绘并压在入场动画的起始帧上（用户 m06529 的卡顿）。
    sleepRenderGate();
    // 打开前先记焦点来源：buildStatusPanel() 会重建 innerHTML 并把焦点拽进面板，
    // 之后再读 activeElement 只能拿到面板内部节点或 body，真实 opener 就丢了。
    // body 不是有意义的来源（关掉面板把焦点还给 body 等于丢焦点），故排除。
    const overlay = document.getElementById('status-overlay');
    const opener = document.activeElement as HTMLElement | null;
    const openerInPanel = Boolean(opener && overlay?.contains?.(opener));
    // 退场途中重开（#91）：遮罩的 show 还没摘，这是同一次打开会话的延续，
    // 沿用首次打开前记下的 opener —— 此时 activeElement 已被拽进面板，
    // 用「在面板内」去判空会把真实 opener 丢掉。
    const reopening = Boolean(overlay?.classList.contains('show'));
    if (!reopening) {
      if (opener && opener !== document.body && typeof opener.focus === 'function' && !openerInPanel) {
        this.statusPanelReturnFocus = opener;
      } else {
        // 没有可用的 opener（body / 面板内部节点）：必须显式清空，否则关闭时会把焦点
        // 还原到上一轮遗留的元素上（#94）。
        this.statusPanelReturnFocus = null;
      }
    }
    this.buildStatusPanel();
    overlay?.classList.add('show');
    // 上一次淡出还没走完时重开：清掉 cr-out-fade，入场动画从头播（否则会停在 opacity 0）。
    if (overlay) {
      clearMotion(overlay);
      // 外层遮罩靠 display 开关重播；内层 .status-panel 是静态节点，祖先 display
      // 变化不会让它重播 cr-pop-in（用户 2026-11-29「仍有概率无过渡动画」）。
      // 显式重启一次，保证每次打开都有面板自身的缩放淡入，而不只是遮罩变亮。
      // 可选调用：焦点/世代号测试用的是最小 DOM stub（只有 classList/setAttribute），
      // 没有 querySelector —— 缺失时跳过重启即可，不影响逻辑正确性。
      // 整棵子树重启：状态面板里还有 .status-col / 祝福芯片这些静态动画节点，
      // 只点 .status-panel 会漏掉它们（列会以终态直接出现）。
      restartStaticAnimations(overlay);
    }
    // 作废仍在飞行中的关闭回调（见 statusPanelEpoch 注释）。
    this.statusPanelEpoch++;
    // 面板打开后 Tab 归浏览器：解除 Phaser 对 TAB 的 preventDefault 捕获，
    // 并把焦点移入面板，Tab 从「关闭」开始遍历槽位/携带格按钮。
    this.input.keyboard?.removeCapture('TAB');
    // 遮罩/关闭按钮的关闭走 closeStatusPanel（恢复场景），否则永久 pause = 卡死
    this.statusPanelOpen = true;
    // 状态面板 = 世界的「背景层」：BGM 低通后，面板读数成为听觉前景（用户 2026-11-28）。
    // 放在 pause 之前：滤波器渐变由 AudioContext 时钟驱动，不依赖暂停中的场景 update。
    this.bgm?.setLowPass(true);
    document.getElementById('status-close')?.focus();
    this.tutorial?.notifyStatusPanel();
    this.playSfx('panel-open');
    this.scene.pause();
  }

  private closeStatusPanel(): void {
    if (!this.statusPanelOpen) return;
    const overlay = document.getElementById('status-overlay');
    // 逻辑状态即时收起：Esc/Tab/背板立刻按「已关闭」处理（可重开、可恢复场景）。
    this.statusPanelOpen = false;
    // 与开面板的低通对称：这里先恢复 BGM，再做面板淡出，关门时音乐先「回来」。
    this.bgm?.setLowPass(false);
    this.input.keyboard?.addCapture('TAB');
    this.playSfx('collapse');
    this.scene.resume();
    if (!overlay) return;
    // 视觉延迟摘 show：入场是 cr-fade-in/cr-pop-in，出口若同步摘类就是瞬消（与其它遮罩不一致）。
    const epoch = ++this.statusPanelEpoch;
    void playOut(overlay, 'fade').then(() => {
      if (epoch !== this.statusPanelEpoch) return; // 淡出途中已重开，别摘新面板
      if (!this.statusPanelOpen) {
        const restore = this.statusPanelReturnFocus;
        if (restore && restore.isConnected) restore.focus({ preventScroll: true });
        // 记录是一次性的：还原（或还原失败）后立刻作废，避免下一轮沿用陈旧元素（#94）。
        this.statusPanelReturnFocus = null;
      }
      overlay.classList.remove('show', 'fade-out', 'cr-out-fade');
    });
  }

  /**
   * 构建背包/状态面板：HTML 复刻原 Phaser `InventoryUI` 的布局。
   *
   * 左区 = 角色 + 四个装备槽（2×2 环绕）+ 属性汇总；右区 = 携带物品格（4 列）+ 货币条
   * + 状态网格 + 祝福。信息分组与旧 Canvas 版一一对应，只把绘制方式换成 DOM：
   * 于是能复用 CSS 的 flex/grid 与过渡动画，且不再为面板创建任何 Phaser 对象。
   *
   * 交互：点「携带格 → 对应槽位」或直接拖放即换装，属性立即按差值重算；
   * 点穿戴槽再点携带格可卸下。槽位不匹配 / 背包满会拒绝并提示，状态保持不变。
   */
  /** 状态面板视图（构建一次、增量 patch）；null 表示尚未创建。 */
  private statusView: StatusPanelView | null = null;
  /** 面板内选中态（携带格序号 ↔ 槽位互斥），跨重建保留。 */
  private statusSelection: { item: number | null; slot: GearSlot | null } = { item: null, slot: null };

  /**
   * 构建背包/状态面板：HTML 复刻原 Phaser `InventoryUI` 的布局。
   *
   * 左区 = 角色 + 四个装备槽（2×2 环绕）+ 属性汇总；右区 = 携带物品格（4 列）+ 货币条
   * + 状态网格 + 祝福。
   *
   * 2026-12-11 归位：**标记与交互都搬到 `src/ui/statusPanelView.ts`**，
   * 这里只负责「读状态 → 出快照」和「交互回调 → 改状态」。
   * 改动前每次重建都要重拼 ~200 节点并重挂约 40 个监听（按 Tab 卡一下的来源），
   * 现在节点按 key 复用、监听只有一层委托。
   */
  private buildStatusPanel(): void {
    const body = document.getElementById('status-panel-body');
    if (!body) return;
    const focusToken = this.statusPanelOpen ? this.statusPanelFocusToken() : null;
    if (!this.statusView) {
      this.statusView = new StatusPanelView(body, {
        onCellClick: (index) => this.onStatusCellClick(index),
        onSlotClick: (slot) => this.onStatusSlotClick(slot),
        onGridClick: () => {
          if (this.statusSelection.slot !== null) this.unwearStatusSlot(this.statusSelection.slot);
        },
        onDropItemOnSlot: (index, slot) => this.wearStatusItem(index, slot),
        onDropSlotOnGrid: (slot) => this.unwearStatusSlot(slot)
      });
    }
    this.statusView.update(this.buildStatusSnapshot());
    this.statusView.setSelection(this.statusSelection.item, this.statusSelection.slot);
    this.focusStatusPanelControl(body, focusToken);
  }

  /** 读游戏状态 → 面板快照（纯数据，视图不认识 gameState）。 */
  private buildStatusSnapshot(): StatusSnapshot {
    const st = this.electronState;
    const pressure = 1 + this.electronPressureBonus(gameState.mode);
    const moveBonus = Math.round(this.boonMoveSpeedBonus + this.relicMoveSpeedBonus + this.gearMoveSpeedPct + st.moveSpeedBonus);
    const cdRed = Math.min(80, Math.round(this.boonCdReduction + this.relicCdReduction + this.gearCdReduction * 100 + st.cdReduction));
    const critPct = Math.round((this.boonCritChanceVal + this.relicCritChance / 100) * 100);
    const damageMult = (st.damageMult * this.evolutionStats.damageMult * this.gearDamageMult * this.weaponMods.damageMult).toFixed(2);

    const slots = GEAR_SLOTS.map((slot) => {
      const item = gameState.wornGear[slot];
      const def = item ? getGear(item.id) : null;
      const meta = GEAR_SLOT_META[slot];
      const rarity = def ? GEAR_RARITY_META[def.rarity] : null;
      return {
        slot,
        area: SLOT_AREA[slot],
        name: def ? def.name : meta.name,
        rarity: def ? def.rarity : null,
        rarityColor: rarity ? rarity.color : '',
        rarityName: rarity ? rarity.name : '空',
        iconSvg: iconSvg(resolveIconName(meta.icon)),
        itemId: item ? item.id : null
      };
    });

    const carried = gameState.carriedGear.map((item, index) => {
      const def = getGear(item.id);
      return {
        index,
        gearId: def ? def.id : null,
        rarity: def ? def.rarity : null,
        name: def ? def.name : '',
        iconSvg: def ? iconSvg(resolveIconName(def.icon)) : ''
      };
    });

    return {
      slots,
      primary: [
        { label: '伤害倍率', value: `×${damageMult}`, tone: 'attack' },
        { label: '暴击率', value: `${(critPct + this.evolutionStats.critRateBonus * 100).toFixed(0)}%`, tone: 'crit' },
        { label: '移速', value: `+${moveBonus}%`, tone: 'move' }
      ],
      attrs: [
        { label: '电子', value: `${gameState.valence} / ${gameState.maxValence}` },
        { label: '电荷', value: `${Math.ceil(gameState.charge)} / ${gameState.chargeCapacity}` },
        { label: '护盾', value: `${Math.ceil(gameState.shieldCharge)} 点` },
        { label: '冲刺冷却', value: `-${cdRed}%` },
        { label: '背包容量', value: `${gameState.bagCapacity}` },
        { label: '氧化态', value: `${gameState.oxidationState}` },
        { label: '伤害压制', value: `×${pressure.toFixed(2)}` },
        { label: '催化层数', value: `${gameState.reactionLayers}/${P.reaction.layerCap}` }
      ],
      carried,
      carriedCapacity: CARRIED_GEAR_CAPACITY,
      boons: gameState.equippedBoons.map((b) => ({
        iconSvg: iconSvg(resolveIconName(b.icon)),
        name: b.name,
        level: b.level + 1
      })),
      boonCapacity: 4,
      disabledNote: `本局禁用${gameState.disabledBoons.map((id) => getBoonDef(id)?.name ?? id).join('、') || '无'}`,
      detail: '点击装备或物品后选择目的地，也可直接拖放'
    };
  }

  /** 清空选中态（携带格 / 槽位）。 */
  private clearStatusSelection(): void {
    this.statusSelection = { item: null, slot: null };
    this.statusView?.setSelection(null, null);
  }

  private onStatusSlotClick(slot: GearSlot): void {
    if (this.statusSelection.item !== null) {
      this.wearStatusItem(this.statusSelection.item, slot);
      return;
    }
    const worn = gameState.wornGear[slot];
    const def = worn ? getGear(worn.id) : undefined;
    const meta = GEAR_SLOT_META[slot];
    this.clearStatusSelection();
    if (def) {
      this.statusSelection = { item: null, slot };
      this.statusView?.setSelection(null, slot);
      this.statusView?.setDetail(
        `${meta.name} · ${def.name}（${GEAR_RARITY_META[def.rarity].name}）— ${def.desc} · 再点携带格卸下`
      );
    } else {
      this.statusView?.setDetail(`${meta.name} · 空槽（把携带格中的对应装备拖到这里）`);
    }
  }

  private onStatusCellClick(index: number): void {
    // 先点穿戴槽、再点携带格 = 卸下；否则选中这件携带物品。
    if (this.statusSelection.slot !== null) {
      this.unwearStatusSlot(this.statusSelection.slot);
      return;
    }
    const item = gameState.carriedGear[index];
    const def = item ? getGear(item.id) : undefined;
    this.clearStatusSelection();
    this.statusSelection = { item: index, slot: null };
    this.statusView?.setSelection(index, null);
    this.statusView?.setDetail(
      def ? `${def.name}（${GEAR_RARITY_META[def.rarity].name}）— ${def.desc} · 点击对应槽位穿戴` : '未知装备'
    );
  }

  /** 把携带格 index 的装备穿到 slot（点击与拖放共用）。 */
  private wearStatusItem(index: number, slot: GearSlot): void {
    const item = gameState.carriedGear[index];
    const def = item ? getGear(item.id) : undefined;
    const res = wearFromCarried(gameState.wornGear, gameState.carriedGear, index, slot);
    if (!res.ok) {
      this.statusView?.setDetail(
        res.reason === 'slot-mismatch' && def
          ? `槽位不匹配：${def.name} 只能放进「${GEAR_SLOT_META[def.slot].name}」槽`
          : '无法穿戴这件装备'
      );
      return;
    }
    gameState.wornGear = res.worn;
    gameState.carriedGear = res.carried;
    this.clearStatusSelection();
    this.refreshWornGear(`已穿戴 ${def?.name ?? ''}，本局属性已重算`);
  }

  /** 把槽位上的装备卸到携带区（点击与拖放共用）。 */
  private unwearStatusSlot(slot: GearSlot): void {
    const item = gameState.wornGear[slot];
    const def = item ? getGear(item.id) : undefined;
    // 携带格上限是装备件数（固定 8 格），不是样本容量；背包装备的 bagCapacity
    // 加成只影响样本负载，不能改变能放几件装备。
    const res = unwearToCarried(gameState.wornGear, gameState.carriedGear, slot, CARRIED_GEAR_CAPACITY);
    if (!res.ok) {
      this.statusView?.setDetail(res.reason === 'bag-full' ? '背包已满，无法卸下装备' : '该槽没有可卸下的装备');
      return;
    }
    gameState.wornGear = res.worn;
    gameState.carriedGear = res.carried;
    this.clearStatusSelection();
    this.refreshWornGear(`已卸下 ${def?.name ?? ''} 到携带格`);
  }

  /** 重建前记录焦点控件：槽位/携带格各记稳定身份，焦点不在面板控件上时返回 null。 */
  private statusPanelFocusToken(): StatusPanelFocusToken | null {
    const el = document.activeElement as HTMLElement | null;
    const slot = el?.dataset?.slot;
    if (slot) return { kind: 'slot', slot: slot as GearSlot };
    const gearId = el?.dataset?.gearId;
    if (gearId) return { kind: 'gear', id: gearId };
    return null;
  }

  /** 重建后把焦点还给同一控件；原控件已消失（如穿戴后携带格被移除）时回到关闭按钮。 */
  private focusStatusPanelControl(body: HTMLElement, token: StatusPanelFocusToken | null): void {
    if (!this.statusPanelOpen) return;
    // 视图按稳定身份找回控件（槽位 / 装备 id）
    if (token && this.statusView?.focusControl(token)) return;
    // 视图尚未创建（最小 DOM 桩/测试路径）：退回按 dataset 遍历查找，
    // 而不是把装备 id 拼进 CSS 选择器（id 里的特殊字符会改变选择器语义）。
    const target = token
      ? Array.from(body.querySelectorAll<HTMLElement>('button')).find((el) =>
          token.kind === 'slot' ? el.dataset.slot === token.slot : el.dataset.gearId === token.id
        ) ?? null
      : null;
    (target ?? document.getElementById('status-close'))?.focus();
  }
  /** UI 缩放因子（1920 设计稿基准）：内部分辨率缩小时等比缩放浮字/提示字号，保持屏幕观感。 */
  private uiScale = 1;
  /**
   * 目标 CSS 像素 → 设计单位字号。
   *
   * 与 uiScale 分离：本函数只定文字大小，uiScale 定布局几何。
   * 改成从目标 CSS 像素反推，因为「设计稿字号 × 补偿乘数」会被 FIT 缩放
   * 整个吃掉（真机实测 HUD 血量只有 11.7 CSS px）。
   */
  /** 字号缩放因子（只作用于文字，与 uiScale 分离；见 uiScale.computeFontScale）。 */
  private fontScale = 1;

  /** 熔毁倒计时（温度 ≥95 时 15s 一轮，到期重创玩家；设计文档 §6.1）。 */
  private meltdownTimer = 15;
  /**
   * 熔毁剩余秒数，给 HUD 读秒用（Hades 复盘 P1-8）。温度 <95 时上面的逻辑会把
   * meltdownTimer 重置为满值 15，UI 据此能区分「在倒计时」和「暂时安全」。
   */
  public get meltdownSecondsLeft(): number {
    return this.meltdownTimer;
  }
  /** 撤离立柱位置（HUD 屏外指示器用）：没有撤离点时 null，换房时随 extractZone 一起清空。 */
  public get extractZonePoint(): { x: number; y: number } | null {
    return this.extractZone ? { x: this.extractZone.x, y: this.extractZone.y } : null;
  }
  /** 地面装备掉落位置（HUD 屏外指示器用）：返回新数组，调用方拿不到内部对象。 */
  public get gearDropPoints(): ReadonlyArray<{ x: number; y: number }> {
    return this.gearDrops.map((d) => ({ x: d.x, y: d.y }));
  }
  /** 临界温度（≥80）的周期性震屏计时器。 */
  private heatShakeTimer = 0;
  /** 特殊攻击"电子不足"提示的节流计时器。 */
  private specialDenyHintTimer = 0;
  /** 过载警告去重（本次过载episode只提示一次）。 */
  private overloadWasActive = false;
  /** 离屏裁剪登记表：装饰/雾气等与世界无关观感的对象，出视野后跳过渲染提交。 */
  private cullables: { obj: Phaser.GameObjects.GameObject; factor: number; pad: number }[] = [];
  /** 命中定格期间的输入缓冲（攻击/冲刺各一条，定格结束立即执行）。 */
  private pendingAttackBuffered = false;
  private pendingDashBuffered = false;

  public constructor() {
    super('GameScene');
  }

  public create(): void {
    this.input.mouse?.disableContextMenu();
    // 【帧率策略 2026-11-28 修订（用户指令）】战斗帧上限直接用 Phaser 原生限帧：
    // targetFps 只是诊断目标、不会限帧（且已不再设置，不假设面板刷新率）；
    // 真正生效的是 TimeStep 的 fpsLimit（`setFPSLimit(0)` = 无上限）。
    // 大厅不调用本方法，保持无上限。
    this.game.loop.setFPSLimit(getSettings().frameCap);
    // 运动模糊（用户 2026-10-25）：不清屏 + 相机透明 + 每帧衰减遮罩 = 帧残影，
    // 弥补低帧的运动闪烁/抽搐感。仅战斗场景生效（大厅保持清晰）。
    // 共享粒子池：一次性特效（命中/爆发/模式切换）统一走这里，不再逐次新建对象+tween
    this.fx = new FxPool(this);
    // 表现随机接入共享池：粒子形态可复现，且不触碰战斗 RunRng（规格 §D）
    this.fx.setPresentationRng(this.fxRng);
    // 击杀残渣：地面贴花层（depth <= 13），随机走表现源 fxRng。
    // 圆盘渲染走 WorldLayer 地面带（成员位），这里只注入接缝。
    this.deathResidue = new DeathResidue({
      createDisc: (x, y, radius, tint, alpha, depth) =>
        (this.world ?? null)?.spawnDisc('ground', x, y, radius, tint, alpha, depth) ?? MemberSprite.DEAD
    }, this.fxRng, 12);
    const fxProfile = getVisualProfile();
    this.fx.setBudget(fxProfile.maxParticles, fxProfile.particleScale);
    // 特效组件库装配：sink 依赖在此一次性接好，之后本场景只调用 kit.*
    this.fxKit = new FxKit({
      scene: this,
      sweep: this.ephemeral,
      now: () => this.fxClock(),
      rng: this.fxRng,
      fxPool: this.fx,
      camera: () => this.cameras.main ?? null,
      baseZoom: () => this.baseZoom,
      shakeEnabled: () => getSettings().shakeEnabled
    });
    // 共享 AO 合成层（T07）。地面材质默认走 §C3 的「地面金属」参数。
    resetRun();
    this.runSettled = false;
    // 本局禁用祝福（卫戍协议「每局禁用盟约」简化版）：强制换 build 防背版
    gameState.disabledBoons = sampleDisabledBoons(BOON_POOL, P.boon.runDisabledCount);
    this.resetBoonState();
    // 状态面板：TAB 开关（窗口级监听，场景暂停时依然可用），遮罩点击空白处关闭
    this.input.keyboard?.addCapture('TAB');
    window.addEventListener('keydown', this.onStatusPanelKey);
    document.getElementById('status-overlay')?.addEventListener('click', this.onStatusBackdropClick);
    document.getElementById('status-close')?.addEventListener('click', this.onStatusCloseClick);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      // 离屏裁剪表必须清空：GameScene 每次启动都重新注册，
      // 不清的话重启 N 次后这张表就是 N 倍悬挂引用，
      // cullOffscreen 每帧遍历的全是已销毁对象（实测 28.8 万条）。
      this.cullables.length = 0;
      // 残渣/脉冲是场景级常驻对象：场景关闭时必须显式销毁，否则 restart 后悬挂
      this.deathResidue?.clear();
      // 一次性特效的看守表同理：对象随场景一起回收，这里只清登记，避免 restart 后悬挂
      this.ephemeral.clear();
      // 未触发的清房祝福排程必须取消：restart 后旧场景的定时器不该再生成光团
      this.boonSpawn.invalidate();
      this.pendingBoonSpecial = false;
      // 表现组件（残影/循环母题/事件门）必须随场景释放：门内去重表与
      // 循环母题的 tween 都会持有对象引用，restart 后不清就是悬挂源。
      this.fxKit?.clearRoom();
      // 音频声部与监听必须随场景释放，否则 restart 后旧声部继续占用预算
      this.audio?.destroy();
      this.audio = null;
      // 若在状态面板打开时离场（restart/退出），低通必须复位，否则会带到下一场景。
      this.bgm?.setLowPass(false);
      window.removeEventListener('keydown', this.onStatusPanelKey);
      document.getElementById('status-overlay')?.removeEventListener('click', this.onStatusBackdropClick);
      document.getElementById('status-close')?.removeEventListener('click', this.onStatusCloseClick);
      this.removeBoonKeyHandler();
      this.removeReportKeyHandler();
      // 战报状态复位：场景关闭后，若上一局战报还在退场收口，旧回调仍持有引用，
      // 重开新场景时可能误触「继续」并泄漏监听；遮罩类也一并摘掉，与其它遮罩收口一致。
      this.reportVisible = false;
      this.reportContinueHandler = null;
      this.reportContinue = null;
      document.getElementById('report-overlay')?.classList.remove('show', 'fade-out', 'cr-out-fade');
      // 视图持有常驻节点上的委托监听：不摘的话下一局会在同一块面板上叠加闭包。
      // 放在类复位之后，保持「复位顺序」与既有源码守卫一致。
      this.reportView?.destroy();
      this.reportView = null;
      this.upgradeView?.destroy();
      this.upgradeView = null;
      this.statusView?.destroy();
      this.statusView = null;
      this.boonOverlayEpoch += 1;
      document.getElementById('upgrade-overlay')?.classList.remove('show', 'fade-out');
      // 无条件清理状态遮罩的三类退场类：场景销毁时即便逻辑已关，淡出可能仍未结束，
      // 残留的 show / cr-out-fade 会被下一次挂载的 renderGate 误判为「仍打开」。
      this.statusPanelOpen = false;
      document.getElementById('status-overlay')?.classList.remove('show', 'fade-out', 'cr-out-fade');
      // 场景销毁后不再持有已销毁 DOM 的引用，并作废仍在飞行中的关闭回调（#95）。
      this.statusPanelReturnFocus = null;
      this.statusPanelEpoch += 1;
      this.tutorial?.destroy();
      this.tutorial = null;
    });
    // 从 ProfileState 恢复染色工作台的染料搭配（主/副 → 混色底槽）
    const equipped = dyes.find((d) => d.id === profileState.equippedDyeId);
    if (equipped) {
      gameState.dyeSlots[0].dyeId = equipped.id;
      gameState.dyeSlots[0].purity = 1;
      const sub = dyes.find((d) => d.id === profileState.equippedDyeSubId);
      if (sub) {
        gameState.dyeSlots[1].dyeId = sub.id;
        gameState.dyeSlots[1].purity = 0.5;
        const mix = resolveMix(equipped.id, sub.id);
        if (mix) {
          gameState.dyeSlots[2].dyeId = mix.resultId;
          gameState.dyeSlots[2].purity = 0.25;
        }
      }
      gameState.dyeColor = equipped.hex;
      this.orbitColor = equipped.hex;
    }
    // 染色进化必须**先于**装备/遗物效果结算：
    // applyGearEffects() 里的 chargeCapacity 要乘 evolutionStats.hpMult，
    // 若此时 stats 还是 NEUTRAL(1.0)，该倍率会被静默丢弃。
    this.refreshEvolutionStats();
    // 应用染色槽效果（主/副/底三槽）
    this.applyDyeSlotEffects();
    // 应用遗物效果
    this.applyRelicEffects();
    // 局内装备事实源：开局把持久 loadout 实例化成本局穿戴（之后换装只动局内状态）
    gameState.wornGear = wornGearFromLoadout(profileState.loadout);
    // 装备基准快照：包含遗物/进化，不含装备，换装时据此重算派生值
    this.gearBaseBagCapacity = gameState.bagCapacity;
    this.gearBaseChargeCapacity = gameState.chargeCapacity;
    // 应用携带装备效果（搜打撤：出击前从仓库选定的 loadout）
    this.applyGearEffects(true);
    this.playerDying = false;
    this.enemies = [];
    this.projectiles = [];
    this.enemyProjectiles = [];
    this.acidPools = [];
    // 重开/重进：残留的击杀痕迹必须一起清掉，否则上一局的焦痕会出现在新房间
    this.deathResidue.clear();

    this.electronDrops = [];
    this.gearDrops = [];
    this.boss = null;
    this.orbitRings = [];
    this.reactionMilestoneBonus = 0;
    this.claimedMilestones = 0;
    this.sfxLimiter.reset();
    this.reactionPairs = [];
    this.dashCount = 0;
    this.dashNextReadyTimer = 0;
    this.dashWindowTimer = 0;
    this.dashMotionTimer = 0;
    this.dashControlTimer = 0;
    this.dashExitTimer = 0;
    this.dashControlActive = false;
    // 初始即处于氧化态（base 态已移除），轨道颜色与模式一致
    this.orbitColor = 0xff8a4c;
    // 设备判定统一走 uiScale.isTouchDevice：GameScene 原先用 device.input.touch、
    // UIScene 用 maxTouchPoints，两个场景对同一台设备可能给出不同答案，
    // 导致 HUD 与触屏控件的布局假设互相矛盾（一台"半移动端"的设备）。
    this.isTouch = isTouchDevice();
    // 音频服务：设备越弱预算越紧（计划 §5.5：移动端 8 / 桌面 12）
    this.audio = new AudioDirector({
      scene: this,
      // 不再按设备分档收紧声部上限（用户 2026-10-30：移除音效叠加上限）
      // 清单音高抖动走表现源（规格 §D）：fxRng 是字段初始化，早于 create() 可用
      rateRng: this.fxRng
    });
    // 移动端屏幕小、PPI 高：等比缩放后文字会小到不可读，需按实际 CSS 像素密度补偿放大
    const gMetrics = currentViewportMetrics(this.scale.width, this.scale.height, this.isTouch);
    this.uiScale = computeUiScale(gMetrics);
    this.fontScale = computeFontScale(gMetrics);
    this.cameras.main.setBackgroundColor('#0A0E1A');
    this.ambientLight = this.add.rectangle(this.diamondCx, this.diamondCy, this.worldWidth, this.worldHeight, 0x10253a, getVisualProfile().ambientAlpha * 1.8)
      .setBlendMode(Phaser.BlendModes.SCREEN)
      .setDepth(-3);
    this.drawGrid();
    this.runSeed = this.rng.between(1, 1073741823);
    this.rng.reseed(this.runSeed);
    this.createAtmosphere();
    this.add.ellipse(this.diamondCx, this.diamondCy, 206, 104)
      .setStrokeStyle(8, 0x06b6d4, 0.12)
      .setAngle(-12)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.player = this.add.image(this.diamondCx, this.diamondCy, 'hydrogen-core').setDisplaySize(92, 92);
    // 主体用**普通混合**而不是 ADD（计划 §4.3：实体感是第一支柱）。
    // ADD 会让整张贴图变成纯发光线条——暗面、轮廓、内部结构全部被加白吃掉，
    // 玩家看起来是个会飞的荧光符号，而不是一个有体积的核心。
    // 发光交给独立光晕层（playerGlow/playerGlowOuter/playerInnerGlow + Bloom），
    // 那些层保持 ADD：发光是辅助，不是主体本身。
    this.player.setBlendMode(Phaser.BlendModes.NORMAL);
    // 接地阴影走 MULTIPLY（T07 / AoBaker.contactShadow）。
    //
    // 真实缺陷：原先这三层用 ADD + 深色（0x003355 等）。ADD 只会**加亮**像素，
    // 所以它们从来不是阴影，而是三圈极淡的青色辉光贴在脚下——既不压暗地面，
    // 又在主体下方制造了不需要的加法色雾，正是「主体亮背景暗」被破坏的来源之一。
    // MULTIPLY 下颜色趋近黑，alpha 才等于遮蔽比例。
    const shadowAlpha = getVisualProfile().shadowAlpha;
    const cs = contactShadow(0, 92, {
      radius: 16,
      strength: 0.28,
      contactAlpha: shadowAlpha
    });
    const shade = 0x000000;
    this.playerShadowOuter = this.add.ellipse(
      this.player.x, this.player.y + cs.outer.offsetY,
      cs.outer.displayWidth, cs.outer.displayHeight, shade, cs.outer.alpha
    ).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(-1);
    this.playerShadowMid = this.add.ellipse(
      this.player.x, this.player.y + cs.inner.offsetY,
      cs.inner.displayWidth * 1.18, cs.inner.displayHeight * 1.25, shade, cs.inner.alpha * 0.55
    ).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(-1);
    this.playerShadowInner = this.add.ellipse(
      this.player.x, this.player.y + cs.inner.offsetY,
      cs.inner.displayWidth, cs.inner.displayHeight, shade, cs.inner.alpha
    ).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(-1);
    // 真实 Glow 滤镜（WebGL + 中高质量档）：在既有硬边 ADD 光晕之上再叠一层柔和外发光
    this.playerFilterGlow = this.attachGlow(this.player);
    // 光晕三件套（M3a）改在 WorldLayer 就绪后以成员位创建（见 createOrbitSystem 下方），
    // 此处不再各占一个 ADD Arc。

    // 六边形光晕（Hades 光影母题）：正圆内核 + 棱角外圈，
    // 同时覆盖 R01 的「正圆 + 棱角分明」。纯几何 + ADD，无光照计算。
    this.playerHexHalo = new HexHalo(this, this.player.x, this.player.y, DEFAULT_PLAYER_HEX_HALO);
    const poolKey = createLightPoolTexture(this);
    this.playerLightPool = new LightPool(this, poolKey, this.player.x, this.player.y + 36, {
      ...PLAYER_LIGHT_POOL,
      color: this.orbitColor,
      intensity: playerGlow(PLAYER_LIGHT_POOL.intensity)
    });

    this.physics.add.existing(this.player);
    this.playerBody = this.player.body as Phaser.Physics.Arcade.Body;
    // 2.5D 脚底碰撞盒：玩家视觉 92x92，物理体只取脚底区域（56x28，位于图像下部），
    // 与棱柱底座碰撞时符合直觉（身体可被树冠/上部遮挡，脚底才是碰撞面）
    this.playerBody.setSize(56, 28);
    this.playerBody.setOffset((92 - 56) / 2, 92 - 28);
    this.playerBody.setCollideWorldBounds(true);
    this.playerBody.setDrag(P.player.stopDrag, P.player.stopDrag);
    // 地形棱柱碰撞：障碍组在 createAtmosphere() 里已生成，但当时玩家物理体还不存在，
    // 必须等此处 playerBody 就绪后再注册，否则玩家可穿过棱柱
    this.setupTerrainCollision();
    // 基础最大速度 +15%，叠加移速加成（染料/祝福/遗物/装备）
    const baseMaxVel = Math.round(506 * (1 + (this.boonMoveSpeedBonus + this.relicMoveSpeedBonus + this.gearMoveSpeedPct) / 100));
    this.playerBody.setMaxVelocity(baseMaxVel, baseMaxVel);
    this.physics.world.setBounds(0, 0, this.worldWidth, this.worldHeight);
    // 相机跟随：roundPixels=false —— 取整跟随在非整数缩放下会产生阶梯式卡顿（角色本体不抖但镜头一顿一顿）。
    // lerp 决定镜头追赶角色的紧密程度：过小会让镜头明显滞后于转向，产生"拖沓/重"的观感
    this.cameras.main.startFollow(this.player, false, 0.1, 0.1);
    // 监听内部分辨率变化，重算相机缩放（场景停止时移除，避免跨场景残留监听）。
    // 用 cameraZoomFor 而不是「相对创建时分辨率的比值」：切换渲染分辨率后画布
    // 尺寸会变，旧写法把新分辨率除以创建时的旧分辨率，导致 1080→540 画面被放大
    // 一倍、540→2160 又缩成一半（真机反馈 2026-11-01）。
    const onResize = (gameSize: Phaser.Structs.Size): void => {
      const cam = this.cameras.main;
      if (!cam) return;
      const scale = cameraZoomFor(gameSize.width, gameSize.height);
      cam.setZoom(scale);
      this.baseZoom = scale;
    };
    this.scale.on('resize', onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off('resize', onResize);
    });
    // 初始化当前缩放（与内部分辨率挂钩，见 cameraZoomFor）
    {
      const cam = this.cameras.main;
      const scale = cameraZoomFor(this.scale.width, this.scale.height);
      cam.setZoom(scale);
      this.baseZoom = scale;
    }
    this.createWorldBoundary();
    this.createOrbitSystem();
    this.startRun();
    // 新手引导：在 startRun 之后启动（首次运行逐步骤引导，老玩家自动跳过）
    this.tutorial = new TutorialController(this, 'battle');
    this.tutorial.start();
    // 战斗 BGM：与大厅共享同一播放池（已在播则续播，不叠加）
    this.bgm = new BgmManager(this);
    this.bgm.start();
    this.keys = {
      up: this.input.keyboard!.addKey('W'),
      down: this.input.keyboard!.addKey('S'),
      left: this.input.keyboard!.addKey('A'),
      right: this.input.keyboard!.addKey('D')
    };
    this.interactKey = this.input.keyboard!.addKey('E');
    this.attackKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);
    this.modeKey = this.input.keyboard!.addKey('R');
    this.weaponKey = this.input.keyboard!.addKey('Q');
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.rightButtonDown() && !pointer.wasTouch) this.requestDash();
    });
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.leftButtonDown() || pointer.wasTouch) return;
      // 点在 HUD 交互件（左缘祝福芯片等）上时不出普攻：那一下是 UI 操作，
      // 不该顺带打出一刀（用户 2026-11-29 芯片可点击后必须分开这两个语义）。
      const uiScene = this.scene.get('UIScene');
      if (uiScene?.input && uiScene.input.hitTestPointer(pointer).length > 0) return;
      // 按下即出普攻（保证点击零延迟响应）；按住不放则转入蓄力，松开触发特殊攻击
      this.mouseAttackHeld = true;
      this.pressAttackFired = true;
      this.attack();
    });
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch) this.mouseAttackHeld = false;
    });
    this.input.on('pointerupoutside', () => { this.mouseAttackHeld = false; });
    this.roomTintRect = this.add.rectangle(this.diamondCx, this.diamondCy, this.worldWidth, this.worldHeight, 0x67e8f9, 0.05)
      .setDepth(-2).setBlendMode(Phaser.BlendModes.ADD);
    // 常驻操作说明（与 4271574^ 一致）
    const _showHints = getSettings().hintsEnabled;
    if (_showHints) {
      const _isMob = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
      const _titleText = this.add.text(40 * this.uiScale, 40 * this.uiScale, '反应釜 / 房间探索', {
        color: '#FFFFFF',
        fontFamily: FONT_STACK,
        fontSize: `${Math.round(24 * this.fontScale)}px`
      });
      // 第二行跟随第一行实际行盒（触屏 2.4× 字号不再与首行重叠），与 LobbyScene 共用 hudStackedLineY。
      this.add.text(40 * this.uiScale, hudStackedLineY(40 * this.uiScale, this.uiScale, _titleText.height), _isMob ? '摇杆移动   攻击   冲刺   R 状态   E 互动' : 'WASD 移动   左键/空格攻击   长按蓄力特殊攻击(消耗自由电子强化)   右键冲刺   R 状态   E 互动', {
        color: '#67E8F9',
        fontFamily: FONT_STACK,
        fontSize: `${Math.round(16 * this.fontScale)}px`
      });
    }
    this.scene.launch('UIScene');
    this.cameras.main.fadeIn(1200, 10, 14, 26);
    this.worldPostFx = new WorldPostFx(this, () => this.updateLighting(0));
  }

  public update(_: number, delta: number): void {
    // world 画布必须在**任何 drawWorld 之前**清空（帧的最顶部）：
    // 敌人/Boss 的轨道电子散布在 updateEnemies/updateBoss 里逐帧追加，
    // 若等到 updateOrbitSystem 再清（ArcBatch 引入时的原始位置），
    // 本帧画进去的轨道弧会被立即擦掉——敌人环绕电子因此从未上屏。
    this.arcBatch?.beginWorld();
    // 粒子预算/积分放在最前：玩家死亡或定格时也要推进，否则残余粒子会永远悬在屏幕上。
    //  - 基数与尺寸取自「光影质量」档（玩家可手动固定，auto 按设备判定）；
    //  - 负载档按实测帧率再乘一层衰减，持续掉帧时自动收紧（同一台设备也能自适应）。
    this.loadMonitor.sample(delta);
    // —— 子弹时间（慢放）的总闸 ——
    // 斜坡用**真实**毫秒推进（否则慢放会把自己也拖慢，永远回不到 1 倍速）；
    // 随后把倍率落到三个 Phaser 子系统 + 本帧 delta 上。
    // 注意：本场景的敌人/弹幕/掉落都是「手工按 delta 积分」的，所以把 delta 缩放后
    // 整个世界自动变慢，而玩家的 Arcade 物理体不会（玩家豁免时正是想要的）。
    const warp = this.fxKit?.timeWarp;
    const timeScale = warp ? warp.update(delta) : 1;
    const playerScale = warp ? warp.playerScale : 1;
    const realDelta = delta;
    this.tweens.timeScale = timeScale;
    this.anims.globalTimeScale = timeScale;
    this.time.timeScale = timeScale;
    delta *= timeScale;
    // 双时钟（规格 §I.1）：命中定格期间冻结 sim，presentation 继续。
    // 放在早退之前，保证玩家死亡 / 读卡时 UI 动效也不会僵住。
    this.clock.freezeIf(this.fxKit?.cinematic.hitStopActive ?? false);
    this.clock.advance(delta / 1000);
    const profile = getVisualProfile();
    this.fx.setBudget(profile.maxParticles, profile.particleScale);
    this.fx.setLoadLevel(this.loadMonitor.loadLevel);
    // 后处理跟着同一个负载档退让 Bloom 步数（每帧调用，内部只在档位变化时重配）
    this.worldPostFx?.setLoadLevel(this.loadMonitor.loadLevel);
    this.fx.update(delta);
    // 一次性特效的表现时钟也跟着慢放走（登记与清扫必须同域，否则慢放/暂停会错杀）
    this.fxClockMs += delta;
    // 一次性特效的兜底清扫：tween 被打断时 onComplete 不触发，靠这里回收。
    // 放在早退之前，保证死亡/读卡期间也会清（那些物件本就该走完寿命）。
    this.ephemeral.sweep(this.fxClock());
    // 击杀残渣推进：放在早退之前，玩家死亡时地上的痕迹也会按时淡出
    this.deathResidue.update(delta);
    // T07 共享 AO 合成：一帧一次纹理上传 + 一个 draw call，与场上物体数无关。
    // 深度固定在地面(0)之上、地面光池(1)之下 —— 灯芯在绘制顺序上免疫。
    // 环境光遮蔽已移除（用户 2026-10-25 指令）：AO 的暗化与 ADD 辉光在
    // 低帧 + 运动模糊场景下会累积成黑色方块，且每 2 帧一整张纹理上传的
    // 成本不再值得。玩家接地阴影（contactShadow）保留。
    if (this.playerDying) {
      this.playerBody.setAcceleration(0, 0);
      return;
    }
    // 祝福选择期间冻结战斗分支（粒子、引导仍在上面推进）：
    // 选择不一定发生在"房间已彻底清空"——Boss 房的觉醒祝福、撤离前的空档都会撞上
    // updateExtraction 每 3s 生成的追击者，玩家正读着三张卡却在挨打。
    // 连带把过载自损、DoT、温度一并停住：读卡的时间不该计入生存成本。
    if (this.upgradeSelectionActive || this.eventOverlayActive) {
      this.playerBody.setAcceleration(0, 0);
      return;
    }
    // dt = 世界时间步（已乘慢放倍率）；pdt = 玩家自己的时间步
    // （豁免慢放时 = 真实时间，玩家一起慢时 = dt）。玩家冷却/僵直/蓄力都走 pdt。
    const dt = delta / 1000;
    const pdt = (realDelta / 1000) * playerScale;
    // 新手引导：条件轮询 + 高亮动画（放在定格早退之前，冻结期间引导仍可见）
    this.tutorial?.update(dt);
    // 氧化态/还原态修正每帧重算：电子数变化立即反映到伤害、移速、冷却与护盾。
    // 过载是温度机制：超过第二阈值（过热线）即触发，与自由电子是否满仓无关
    this.electronState = describeElectronState(
      gameState.valence,
      gameState.maxValence,
      gameState.freeElectrons,
      gameState.maxFreeElectrons,
      gameState.temperature >= P.overload.tempThreshold
    );
    // 护盾持续衰减：停止获取即流失（点/秒），护盾为 0 时不衰减。
    this.decayShield(dt);
    // 过载：温度超限 → 每秒自损换取伤害强化。
    // 有宽限期供玩家反应（切还原态降温是唯一解法），触发瞬间给出明确警告。
    if (this.electronState.overloaded) {
      if (!this.overloadWasActive) {
        this.overloadWasActive = true;
        this.feedbackPop(this.player.x, this.player.y - 112, 0xFF8A4C, 2);
        this.pulseHud('danger');
        this.feedbackPop(this.player.x, this.player.y - 88, 0x94A3B8, 1);
        this.playSfx('hit-heavy');
      }
      this.overloadTickTimer += dt;
      if (overloadTick(this.overloadTickTimer - P.overload.graceSec)) {
        this.overloadTickTimer -= 1;
        const selfDamage = P.overload.selfDamagePerSec;
        // 过载是温度税：自损绕开护盾，直接吃电荷/价电子（护盾不替你交税）
        if (damagePlayerState(selfDamage, { bypassShield: true }).died && !this.playerDying) this.playerDeath();
        this.feedbackPop(this.player.x, this.player.y - 92, 0xFF8A4C, 2);
        this.pulseHud('danger');
      }
    } else {
      this.overloadWasActive = false;
      if (this.overloadTickTimer !== 0) this.overloadTickTimer = 0;
    }
    // §7 武器等级/形态修正每帧刷新（道尔顿需要当前负载比值）
    const loadRatio = gameState.bagCapacity > 0 ? gameState.samples / gameState.bagCapacity : 0;
    this.weaponMods = resolveWeaponModifiers(
      gameState.currentWeapon,
      getWeaponLevel(gameState.currentWeapon),
      getWeaponForm(gameState.currentWeapon),
      loadRatio
    );
    // 进化系统（colorist 血统，S1.4）：按当前染色槽的混合色重算属性修正。
    // 与 dyeEvolution 是两条独立的线（见 docs/roadmap-v2.md §1.2），这里是乘区叠加。
    // 只在槽位变化时重算，避免每帧做颜色混合。
    this.refreshEvolutionStats();
    // 形态自损（居里 / 核素）：把"高输出"的代价做成持续压力，而不是一次性数值
    if (this.weaponMods.selfDamagePerSec > 0) {
      this.formSelfDamageTimer += dt;      if (overloadTick(this.formSelfDamageTimer)) {
        this.formSelfDamageTimer -= 1;
        const self = this.weaponMods.selfDamagePerSec;
        // 形态高输出的代价：同样绕开护盾，直接吃电荷/价电子
        if (damagePlayerState(self, { bypassShield: true }).died && !this.playerDying) this.playerDeath();
        this.feedbackPop(this.player.x, this.player.y - 108, 0xC4B5FD, 1);
      }
    } else if (this.formSelfDamageTimer !== 0) {
      this.formSelfDamageTimer = 0;
    }
    // 屏震治理与输入缓冲必须早于定格早退推进，否则定格期间的按键会被吞掉
    this.fxKit?.cinematic.tickShake(dt);
    if (this.attackBufferTimer > 0) this.attackBufferTimer = Math.max(0, this.attackBufferTimer - pdt);
    if (this.dashBufferTimer > 0) this.dashBufferTimer = Math.max(0, this.dashBufferTimer - pdt);
    if (this.fxKit && this.fxKit.cinematic.hitStopActive) {
      this.fxKit.cinematic.tickHitStop(dt);
      // 定格期间按压冷却/蓄力仍正常推进，避免攻速祝福缩短的间隔被命中定格吞掉
      this.attackTimer -= pdt;
      // 输入缓冲（商业手感标准）：定格期间按下的攻击/冲刺在定格结束后立即执行
      if (Phaser.Input.Keyboard.JustDown(this.attackKey)) this.pendingAttackBuffered = true;
      if (mobileInput.dashQueued) {
        this.pendingDashBuffered = true;
        mobileInput.dashQueued = false;
      }
      // 真正冻结画面：光靠 update 早退不够 —— Phaser 的 Arcade 世界仍会按自身
      // 节奏做速度积分，玩家与敌人会继续滑行，定格观感被抹平（用户 m17598
      // 「击中停顿仍未生效」）。这里显式暂停物理世界，定格结束的那一帧再恢复。
      if (!this.hitStopPaused) {
        this.physics.world.pause();
        this.hitStopPaused = true;
      }
      if (this.fxKit.cinematic.hitStopActive) {
        resetQueuedActions();
        return;
      }
      // 定格刚好在本帧结束：恢复物理后继续走完这一帧，避免多丢一帧输入。
      this.physics.world.resume();
      this.hitStopPaused = false;
    } else if (this.hitStopPaused) {
      this.physics.world.resume();
      this.hitStopPaused = false;
    }
    const accelBase = gameState.mode === 'oxidized' ? P.player.accelOxidized : P.player.accelReduced;
    // §2.1 氧化态（失去价电子提速） + §4.3 负载（携带样本越多越慢）
    const speedBoon = this.boonMoveSpeedBonus + this.relicMoveSpeedBonus + this.gearMoveSpeedPct + this.electronState.moveSpeedBonus; // 移动速度加成
    const loadMult = loadSpeedMult(gameState.samples, gameState.bagCapacity);
    // 慢放时玩家也慢：位移 ∝ ∫v、v ∝ ∫a，所以「速度减半」= 加速度 ×s²、上限 ×s。
    // playerScale === 1 时（玩家豁免 / 未慢放）下面全部退化为原值。
    const pScale2 = playerScale * playerScale;
    const accel = accelBase * (1 + speedBoon / 100) * loadMult * pScale2;
    // 拖拽也按 s² 缩放，否则松手后玩家会以「真实时间」停下来，慢放里读作瞬停。
    this.playerBody.setDrag(P.player.stopDrag * pScale2, P.player.stopDrag * pScale2);
    const direction = new Phaser.Math.Vector2(
      Number(this.keys.right.isDown) - Number(this.keys.left.isDown),
      Number(this.keys.down.isDown) - Number(this.keys.up.isDown)
    );
    if (mobileInput.active) {
      direction.set(mobileInput.moveX, mobileInput.moveY);
    }
    this.playerStaggerTimer = Math.max(0, this.playerStaggerTimer - pdt);
    if (this.playerStaggerTimer <= 0 && direction.lengthSq() > 0.001) {
      if (mobileInput.active) {
        // 移动端：拖动幅度决定加速度大小，朝向始终归一化
        const mag = direction.length();
        this.lastDirection.set(direction.x / mag, direction.y / mag);
      } else {
        direction.normalize();
        this.lastDirection.copy(direction);
      }
      // 高速度时反向移动：曾额外降低 20% 加速度以抑制飘移，但会让转向明显发钝，
      // 系数改由 balance 配置（当前 1.0 = 不做惩罚），转向灵敏度优先
      const vx = this.playerBody.velocity.x;
      const vy = this.playerBody.velocity.y;
      const speedSq = vx * vx + vy * vy;
      let effAccel = accel;
      if (speedSq > 40000) {
        const dot = (vx * direction.x + vy * direction.y) / Math.sqrt(speedSq);
        if (dot < -0.2) effAccel = accel * P.player.reverseAccelFactor;
      }
      this.playerBody.setAcceleration(direction.x * effAccel, direction.y * effAccel);
    } else {
      this.playerBody.setAcceleration(0, 0);
    }
    this.attackTimer -= pdt;
    gameState.weaponSwitchCd = Math.max(0, gameState.weaponSwitchCd - pdt);
    gameState.dashCd = Math.max(0, gameState.dashCd - pdt);
    this.dashNextReadyTimer = Math.max(0, this.dashNextReadyTimer - pdt);
    this.dashWindowTimer = Math.max(0, this.dashWindowTimer - pdt);
    this.dashMotionTimer = Math.max(0, this.dashMotionTimer - pdt);
    this.dashControlTimer = Math.max(0, this.dashControlTimer - pdt);
    this.dashExitTimer = Math.max(0, this.dashExitTimer - pdt);
    this.playerHurtIFrameTimer = Math.max(0, this.playerHurtIFrameTimer - pdt);
    this.playerSwingIFrameTimer = Math.max(0, this.playerSwingIFrameTimer - pdt);
    const BASE_MAX_VEL = P.player.maxVelocity;
    // 移速加成（黄染/降低活化能/电子加速器/氧化态）与 §4.3 负载同时作用于最大速度与加速度
    const maxVel = Math.round(BASE_MAX_VEL * (1 + speedBoon / 100) * loadMult * playerScale);
    // 命中前冲：在 lungeDur 内按线性衰减覆盖速度，期间不被常规 maxVelocity 归一化打断
    if (this.lungeTimer > 0) {
      this.lungeTimer = Math.max(0, this.lungeTimer - pdt);
      const k = this.lungeDur > 0 ? this.lungeTimer / this.lungeDur : 0;
      const peak = Math.hypot(this.lungeVX, this.lungeVY) * playerScale;
      this.playerBody.setMaxVelocity(Math.max(peak, maxVel), Math.max(peak, maxVel));
      this.playerBody.setVelocity(this.lungeVX * k * playerScale, this.lungeVY * k * playerScale);
    }
    // ---- 冲刺速度剖面（用户 2026-12-11「平滑变速，略微减少顿挫感」）----
    // 起步：rampInSec 内把速度从当前值推到峰值（ease-out），而不是 0 → 峰值一步跳；
    // 收尾：控制窗口结束时不把速度硬夹回常规上限——那一下急刹正是顿挫的来源，
    //       改为保持放宽的上限，让 drag 自然把速度降到常规上限后再收权。
    if (this.dashControlActive) {
      if (this.dashMotionTimer > 0) {
        const elapsed = this.dashControlTotal - this.dashMotionTimer;
        const ramp = this.dashRampSec;
        // 峰值巡航：只在加速段覆盖速度，其余时间交给 drag（与恢复基线一致）。
        if (ramp > 0 && elapsed < ramp) {
          const speed = dashRampSpeed(elapsed, ramp, this.dashStartSpeed, this.dashPeakSpeed);
          this.playerBody.setVelocity(this.dashDirX * speed, this.dashDirY * speed);
        }
      } else {
        this.dashControlActive = false;
        // 冲刺结束：触发起爆祝福（h-dash-detonate「冲刺结束爆炸」）。
        this.dashDetonate();
        const speedNow = Math.hypot(this.playerBody.velocity.x, this.playerBody.velocity.y);
        this.dashExitFromSpeed = speedNow;
        // 收尾目标 = maxVel（冲刺收尾减到常规上限为止）
        this.dashExitToSpeed = maxVel;
        this.dashExitTimer = speedNow > maxVel ? this.dashExitBlendSec : 0;
      }
    }
    // 收尾：线性减速到常规上限（而不是一帧内从 ~690 硬夹到 506 —— 那一下就是顿挫）
    if (this.dashExitTimer > 0) {
      const blend = Math.max(0.001, this.dashExitBlendSec);
      const elapsed = blend - this.dashExitTimer;
      const speed = dashExitSpeed(elapsed, blend, this.dashExitFromSpeed, maxVel, P.dash.exitEaseExponent);
      this.playerBody.setVelocity(this.dashDirX * speed, this.dashDirY * speed);
      if (elapsed >= blend || speed <= maxVel) this.dashExitTimer = 0;
    }
    if (this.dashMotionTimer <= 0 && this.dashControlTimer <= 0 && this.dashExitTimer <= 0
      && this.lungeTimer <= 0 && this.playerBody.maxVelocity.x !== maxVel) {
      this.playerBody.setMaxVelocity(maxVel, maxVel);
      this.playerBody.setVelocity(
        Phaser.Math.Clamp(this.playerBody.velocity.x, -maxVel, maxVel),
        Phaser.Math.Clamp(this.playerBody.velocity.y, -maxVel, maxVel)
      );
    }
    if (this.dashWindowTimer <= 0 && this.dashCount === 1) {
      this.dashCount = 0;
      // §4.3 负载：携带越重，冲刺恢复越慢；装备(靴子)可缩减
      gameState.dashCd = Math.max(gameState.dashCd, this.dashCooldownSeconds());
    }
    // 长按特殊攻击：按住即蓄力渲染（无冷却，消耗自由电子作为释放资源）；
    // 满蓄后释放必触发特殊攻击。
    // PC 鼠标左键按住与空格等效；再与实时按键状态相与，松手事件丢失也不会卡在蓄力态
    const mouseHeld = this.mouseAttackHeld && this.input.mousePointer.leftButtonDown();
    const attackHeld = this.attackKey.isDown || mouseHeld || mobileInput.attackHeld;
    const attackJustDown = attackHeld && !this.prevAttackHeld;
    if (attackJustDown) {
      // 新一轮按下：重置状态
      this.attackHoldTimer = 0;
      this.specialAttackReady = false;
      this.specialCharged = false;
    }
    if (attackHeld) {
      this.attackHoldTimer += dt;
      // 自由电子不足：无法蓄力/释放特殊攻击（节流提示，与冷却期提示同一套语言）
      if (gameState.freeElectrons <= 0) {
        this.clearSpecialChargeFx(false);
        this.specialCharged = false;
        if (this.specialDenyHintTimer <= 0) {
          this.specialDenyHintTimer = 0.9;
          this.feedbackPop(this.player.x, this.player.y - 88, 0x94A3B8, 1);
          this.pulseHud('electron');
          this.playSfx('deny'); // 语义同 Chemic duong=失败/不足
          this.playTone(200, 0.05, 'sine', 0.03);
        }
      } else {
        this.specialDenyHintTimer = 0;
        const progress = Math.min(1, this.attackHoldTimer / SPECIAL_CHARGE_SEC);
        this.updateSpecialChargeFx(progress);
        if (progress >= 1) this.specialCharged = true;
        if (this.specialCharged) this.updateSpecialChargePulse();
      }
    } else {
      // 释放：满蓄必放特殊攻击，否则为普通攻击
      if (this.specialCharged) {
        this.clearSpecialChargeFx(true);
        this.specialAttack();
      } else if (!this.pressAttackFired && this.attackHoldTimer > 0) {
        // 鼠标在按下瞬间已出过普攻，此处不再补刀
        if (this.attackTimer <= 0) this.attack();
        else this.attackBufferTimer = ATTACK_BUFFER_SEC; // 冷却中：记入输入缓冲，冷却一结束立即补发
      }
      this.attackHoldTimer = 0;
      this.specialAttackReady = false;
      this.specialCharged = false;
      this.chargePulseSounded = false;
      this.pressAttackFired = false;
      this.clearSpecialChargeFx(false);
    }
    this.prevAttackHeld = attackHeld;
    // 输入缓冲补发：冷却结束后立刻兑现玩家"早一点点按"的意图（松手后才会补发，避免蓄力中途插入普攻）
    if (this.attackBufferTimer > 0 && this.attackTimer <= 0 && !attackHeld) {
      this.attackBufferTimer = 0;
      this.attack();
    }
    if (this.dashBufferTimer > 0 && gameState.dashCd <= 0 && this.dashCount === 0) {
      this.dashBufferTimer = 0;
      this.doDash();
    }
    // 消费命中定格期间的缓冲输入
    if (this.pendingAttackBuffered) {
      this.pendingAttackBuffered = false;
      this.attack();
    }
    if (this.pendingDashBuffered) {
      this.pendingDashBuffered = false;
      this.requestDash();
    }
    if (Phaser.Input.Keyboard.JustDown(this.modeKey) || mobileInput.modeQueued) this.toggleMode();
    if (Phaser.Input.Keyboard.JustDown(this.weaponKey) || mobileInput.weaponSwitchQueued) this.switchWeapon();
    if (mobileInput.dashQueued) this.requestDash();
    const speed = Math.hypot(this.playerBody.velocity.x, this.playerBody.velocity.y);
    // 冲刺期间由「实体本体残影」（AfterimageFx）接管，常驻拖尾让位，避免同一条
    // 轨迹叠两层（两层残影读起来是糊，不是快）。
    const dashing = this.dashMotionTimer > 0;
    const trailEnabled = getVisualProfile().bloomEnabled && !dashing;
    this.fxKit?.trail.update(
      dt,
      speed,
      trailEnabled ? { x: this.player.x, y: this.player.y, depth: this.player.depth, tint: this.orbitColor } : null
    );
    // 冲刺残影（用户 2026-11-14）：用玩家**自己的纹理**留影，而不是纯色贴片 ——
    // 纯色圆读作「特效」，本体残影读作「刚才那个我」，冲刺的重量感来自后者。
    this.fxKit?.afterimage.update(
      delta,
      dashing && this.player.visible ? this.playerAfterimageSource() : null,
      // 间隔 34ms（v0.2.39 是 22ms）：用户 m01892 要求「间隔大一点」——
      // 22ms 在 60fps 下每帧一张、糊成连续抹痕，读不出「一张一张的残影」。
      { intervalMs: 34, lifetimeMs: 330, alpha: 0.42, scaleTo: 0.88 }
    );
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateEnemyProjectiles(dt);
    this.updateShieldWalls(dt);
    this.updateReactionPairs(dt);
    this.updateAcidPools(dt);
    this.updateBombs(dt);
    this.updateSmokeClouds(dt);
    this.updateMistPools(dt);
    this.updateGearDrops(dt);
    this.updateElectronDrops(dt);
    this.updateBoss(dt);
    this.updateRoom(dt);
    this.updateExtraction(dt);
    resetQueuedActions();
    this.updateBoundaryFeedback();
    this.updatePlayerAnimation(dt);
    // 氢核脉冲已移除（用户 m03461「地图上仍生成雾气」）：
    // 它每 4s 在玩家脚下撒一团 GM 雾，是**常驻**雾源——即环境雾删掉之后
    // 地图上唯一还在自动冒雾的东西。脉冲本身原本是个圆形环（m03170 要求去掉），
    // 改成撒雾只是把一个不该有的特效换了个形式，所以现在整个删掉。
    this.enforceDiamondBounds();
    const heatRatio = Phaser.Math.Clamp(gameState.temperature / 100, 0, 1);
    const inCombat = this.countAliveHostiles() > 0;
    // 战斗外温度缓慢下降，战斗内温度上升
    if (inCombat) {
      const heatBoon = this.boonHeatReduction; // 散热涂层：升温速率降低 %
      // §7 本生灯形态：放热 +50%（伤害换温度压力）
      // 苍蓝通道（进化 S1.4）：控温 —— 升温速率降低，让"堆蓝"成为一种真实的降温路线，
      // 而不是只能靠还原注入
      const rise = (dt * P.temperature.riseHeatScale * heatRatio + dt * P.temperature.riseBase)
        * (1 - heatBoon / 100) * this.weaponMods.heatMult * this.evolutionStats.heatMult;
      gameState.temperature = Math.min(100, gameState.temperature + rise);
    } // 自然散热已移除（v0.2.2）：温度只升不降——还原注入/里程碑/水池是唯一降温手段
    // 高温热屑（m17399）：温度 ≥60 起，玩家身上持续冒出上升的热屑。
    // 之前只有「熔毁那一刻」有粒子，临界区（≥80）完全静默 ⇒ 「高温」读不出来。
    // 温度越高 → 间隔越短、颗粒越多越大越快向上。
    this.heatFxTimer -= dt;
    if (gameState.temperature >= 60 && this.heatFxTimer <= 0) {
      const heat = Phaser.Math.Clamp((gameState.temperature - 60) / 40, 0, 1);
      this.heatFxTimer = 0.26 - 0.16 * heat;
      // 高温热屑（用户 2026-11-07「高温的碎屑粒子太小，所以看不见」）：
      // 原来 size 只有 0.55–1.0（spark 基础 12px ⇒ 屏上 7–12px），在满屏战斗特效里
      // 直接被淹没。这里把单粒放大到 2.2–3.4（约 4 倍面积观感），并改用 shard 多边形
      // 读作「碎屑」而不是「光点」；数量降到 2–6 颗避免变成火海，靠尺寸而非数量表达。
      this.fx.burst(this.player.x, this.player.y + 8, 34 + 30 * heat, 2 + Math.round(4 * heat), 0xff7a4a, {
        tex: FX_TEX.shard, size: 2.2 + 1.2 * heat, speed: 0.7 + 1.1 * heat,
        up: 24 + 30 * heat, life: 0.5 + 0.3 * heat, g: 90, a0: 0.95, a1: 0, spin: 2.4
      });
      // 每颗热屑再叠一颗小的高亮芯，让放大后的碎屑仍有「燃烧」的亮度层次。
      this.fx.burst(this.player.x, this.player.y + 8, 26 + 22 * heat, 2 + Math.round(3 * heat), 0xffd9a0, {
        tex: FX_TEX.spark, size: 0.9 + 0.5 * heat, speed: 0.6 + 1.0 * heat,
        up: 26 + 30 * heat, life: 0.34 + 0.2 * heat, g: 80, a0: 0.8, a1: 0
      });
    }

    // 温度分级机制（设计文档 §6.1）：临界震屏预警 / 熔毁倒计时重创
    if (gameState.temperature >= 95) {
      this.meltdownTimer -= dt;
      if (this.meltdownTimer <= 0) {
        this.meltdownTimer = 15;
        // 熔毁扣血反馈（用户 2026-11-01「粒子太小 → 增大 150%，并加间歇性红闪」）：
        // 粒子按 2.5 倍量级重写（原 feedbackPop(..., 2) 只有 34 颗、尺寸 0.8），
        // 红闪改成「一次强闪 + 两次余闪」，让扣血在密集战斗里也读得到。
        this.fx.burst(this.player.x, this.player.y - 96, 150, 85, 0xff4d6d, {
          tex: FX_TEX.spark, size: 1.25, speed: 3.4, up: 30, life: 0.55, g: 420, a0: 1, a1: 0
        });
        this.fx.burst(this.player.x, this.player.y - 96, 120, 40, 0xffb3b3, {
          tex: FX_TEX.shard, size: 0.95, speed: 3.0, up: 26, life: 0.45, g: 520, a0: 1, a1: 0
        });
        this.pulseHud('danger');
        // 熔毁是致命级反馈：用专属 meltdown 而非通用 alert，音量也高于普通命中
        this.playSfx('meltdown');
        // 熔毁 3 段：一次结算总伤害，避免后两段被自己点亮的受击无敌帧吞掉（#46）
        this.damagePlayer(3);
        this.cameras.main.flash(300, 255, 70, 50);
        this.flashDamageScreen();
        for (const delay of [150, 360]) {
          this.time.delayedCall(delay, () => {
            if (this.playerDying) return;
            this.cameras.main.flash(120, 255, 60, 45);
            this.flashDamageScreen();
          });
        }
        this.cameraShake(150, 0.01);
        this.playTone(60, 0.5, 'sawtooth', 0.12);
      }
    } else {
      this.meltdownTimer = 15;
    }
    if (gameState.temperature >= 80) {
      this.heatShakeTimer -= dt;
      if (this.heatShakeTimer <= 0) {
        this.heatShakeTimer = 2.2;
        this.cameraShake(120, 0.0012);
        this.playTone(180, 0.08, 'sawtooth', 0.03);
        // 临界温区（≥80）间歇红闪：不扣血但有持续压迫感（用户 2026-11-01）。
        // 复用 UIScene 的危险 vignette，不新增 GameObject。
        this.flashDamageScreen();
      }
    } else {
      this.heatShakeTimer = 0;
    }
    this.updateOrbitSystem(dt);
    this.updateLighting(dt);
    this.updateStationDepth();
    this.cullOffscreen();
  }

  /**
   * 2.5D 遮挡：每台装置作为一个整体深度带，按「落脚点是否在玩家前方」切换。
   * 玩家 y 更小 = 站在装置上方（装置在玩家背后）→ 装置退到背后带；反之挡在玩家前面。
   * `setDepthBand` 对同一个值不重复操作，所以每帧调用不会让显示列表反复标脏。
   */
  private updateStationDepth(): void {
    if (this.roomStations.length === 0) return;
    const edge = this.player.y + 20;
    const px = this.player.x;
    const py = this.player.y;
    for (const s of this.roomStations) {
      const front = s.sortY > edge;
      s.setDepthBand(front);
      // 装置在玩家前面、且屏幕上正好压住玩家时淡化它——否则玩家会「消失」在装置后面。
      // 包围盒只缩进一点（玩家视觉 92px，脚底在 py+46），所以「盖住」按身体中心判断。
      const b = s.bounds;
      const covers = px > b.left - 24 && px < b.right + 24 && py > b.top - 10 && py < b.bottom + 46;
      s.setGhosted(front && covers);
    }
  }

  /** 离屏裁剪：视差装饰出视野后直接隐藏，跳过渲染提交（移动端有效减负）。 */
  private cullOffscreen(): void {
    if (this.cullables.length === 0) return;
    const view = this.cameras.main.worldView;
    // 惰性清扫：销毁了的对象留在这里会被每帧遍历到（该对象 visible 状态
    // 已无意义）。交换-弹出，O(n) 一趟，摊销开销极低。
    for (let i = this.cullables.length - 1; i >= 0; i -= 1) {
      const o = this.cullables[i].obj as unknown as { active?: boolean };
      if (o && o.active === false) {
        this.cullables[i] = this.cullables[this.cullables.length - 1];
        this.cullables.pop();
      }
    }
    for (const c of this.cullables) {
      const obj = c.obj as unknown as { x: number; y: number; visible: boolean; setVisible(v: boolean): unknown };
      const pad = c.pad;
      // 视差换算：屏幕位置 = obj - scroll*(1-sf)，反向推到对象坐标系判定是否出屏
      const sf = c.factor;
      const offscreen = obj.x < view.x * sf - pad || obj.x > view.right * sf + pad
        || obj.y < view.y * sf - pad || obj.y > view.bottom * sf + pad;
      const vis = !offscreen;
      if (vis !== obj.visible) obj.setVisible(vis);
    }
  }

  /** 登记可裁剪的视差装饰（factor 为 scrollFactor，pad 为余量；出视野即隐藏跳过渲染提交）。 */
  private registerCullable(obj: Phaser.GameObjects.GameObject, factor: number, pad = 320): void {
    this.cullables.push({ obj, factor, pad });
  }

  /**
   * 逐帧视觉层更新。
   *
   * @param delta 帧间隔（**秒**，与场景主循环的 dt 一致）
   */
  private updateLighting(delta: number): void {
    const profile = getVisualProfile();
    const settings = getSettings();
    const heat = Phaser.Math.Clamp((gameState.temperature - 20) / 80, 0, 1);
    const dangerRed = heat > 0.5 ? (heat - 0.5) * 2 : 0;
    const modeColor = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    const baseR = Phaser.Math.Linear(16, (modeColor >> 16) & 0xff, heat * 0.32);
    const baseG = Phaser.Math.Linear(37, (modeColor >> 8) & 0xff, heat * 0.32);
    const baseB = Phaser.Math.Linear(58, modeColor & 0xff, heat * 0.32);
    const red = Phaser.Math.Linear(baseR, 255, dangerRed * 0.4);
    const green = Phaser.Math.Linear(baseG, 40, dangerRed * 0.5);
    const blue = Phaser.Math.Linear(baseB, 30, dangerRed * 0.5);
    const ambientAlpha = settings.ambientEnabled ? profile.ambientAlpha + heat * 0.06 : 0;
    this.ambientLight.setFillStyle((Math.round(red) << 16) | (Math.round(green) << 8) | Math.round(blue), ambientAlpha);
    const shadowOn = profile.shadowsEnabled && settings.shadowEnabled;
    const sa = shadowOn ? profile.shadowAlpha : 0;
    // 阴影偏移与 alpha 沿用 AoBaker 的接地模型，保证创建时与逐帧更新一致
    // （此前两处各写一套常量，是这类「看起来没对齐」的典型来源）。
    const csNow = contactShadow(0, 92, { radius: 16, strength: 0.28, contactAlpha: sa });
    // 渲染重构 M1：玩家深度栈整体**固定**（阴影 96.4 → 光晕 97.4/98.4/98.6 →
    // 主体 100）。敌人的世界带是固定深度（back 99.4 / front 100.5），无法与
    // 「100+q」动态深度交错；固定后由 WorldLayer 按玩家 y 把敌人分进两侧，
    // 相对遮挡关系（阴影<光晕<玩家）与旧的动态公式在共屏范围内完全一致。
    const sd = 96.4;
    this.playerShadowOuter.setPosition(this.player.x, this.player.y + csNow.outer.offsetY).setAlpha(csNow.outer.alpha).setDepth(sd);
    this.playerShadowMid.setPosition(this.player.x, this.player.y + csNow.inner.offsetY).setAlpha(csNow.inner.alpha * 0.55).setDepth(sd);
    this.playerShadowInner.setPosition(this.player.x, this.player.y + csNow.inner.offsetY).setAlpha(csNow.inner.alpha).setDepth(sd);
    this.playerGlow.setPosition(this.player.x, this.player.y).setTint(this.orbitColor).setAlpha(playerGlow(0.12));
    // 六边形光晕跟随玩家，并跟随状态色（氧化/还原/染色）
    this.playerHexHalo.setPosition(this.player.x, this.player.y);
    this.playerHexHalo.setColor(this.orbitColor);
    this.playerHexHalo.setAlphaScale(settings.effectsEnabled && settings.ambientEnabled ? profile.glowAlpha : 0);
    // 注意单位：本方法收的是秒，而 HexHalo 内部按毫秒做呼吸/旋转周期
    this.playerHexHalo.update(delta * 1000);
    // 地面光池：主光源跟随玩家，强度按画质档与玩家设置收敛
    this.playerLightPool.setPosition(this.player.x, this.player.y + 36);
    this.playerLightPool.setColor(this.orbitColor);
    this.playerLightPool.setIntensityScale(profile.glowAlpha * (settings.ambientEnabled ? 1 : 0));
    this.playerInnerGlow.setPosition(this.player.x, this.player.y).setTint(this.orbitColor).setAlpha(playerGlow(0.18));
    this.playerGlowOuter.setPosition(this.player.x, this.player.y).setTint(this.orbitColor).setAlpha(playerGlow(0.06));
    this.player.setDepth(100);
    // 敌人分带锚点（PRE_RENDER flush 前的最新玩家位置）
    this.world?.setSplitAnchorY(this.player.y);
    // Glow 滤镜颜色随状态色（氧化/还原/染色）实时同步
    if (this.playerFilterGlow) this.playerFilterGlow.color = this.orbitColor;
  }

  private apply2p5D(view: Phaser.GameObjects.GameObject & { setPosition: (x: number, y: number) => unknown; setDepth: (depth: number) => unknown; setScale: (scale: number) => unknown }, x: number, z: number, layer: number, baseScale = 1): void {
    const projected = projectXZ({ x, z }, {
      originX: 0,
      originY: 0,
      axisX: 1,
      axisZ: 0.52,
      depthScale: 0.00002
    });
    view.setPosition(projected.x, projected.y);
    view.setDepth(depthFromXZ(projected.depth, layer));
    view.setScale(baseScale * projected.scale);
  }

  private applyDepthLayer(view: { setDepth: (depth: number) => unknown }, y: number, layer: number): void {
    view.setDepth(depthFromXZ(y, layer));
  }

  /**
   * 收集本帧的动态接触遮蔽体并合成 AO 层（T07）。
   *
   * 收集对象刻意只包含「贴着地面的实体」：玩家、敌人、Boss、弹体。
   * 发光主体（光池、光晕、六边形光晕）标 `emissive: true`，
   * 由 `shouldOccludeEmissive()` 在合成层统一剔除——
   * 规则只有一处，而不是每个生成点各自判断。
   */

  /**
   * 屏震请求。强度与时长分级来自 feedback.ts，并交由 ShakeGovernor 治理：
   * 更强的冲击覆盖，更弱的冲击不打断正在进行的强震（否则连击会把爆炸震感洗掉）。
   */
  private cameraShake(duration: number, intensity: number): void {
    this.fxKit?.cinematic.shake(duration, intensity);
  }

  /** 施加命中定格：时长与「至少 2 个实际帧」取较大者（防低帧率下单帧吞掉定格）。 */
  private applyHitStop(seconds: number): void {
    this.fxKit?.cinematic.hitStop(seconds);
  }

  /** 按反馈等级施加屏震 + 缩放冲击，集中入口避免各调用点自行拼数值。 */
  private applyFeedback(tier: FeedbackTier): void {
    // 教程条件：对敌伤害（排除玩家受击/熔毁的自伤反馈）
    if (tier !== 'playerHurt' && tier !== 'meltdown') this.tutorial?.notifyAttackHit();
    // 定格只在「攻击命中」那两处产生，且每次攻击只产生一次：普攻 LIGHT_HIT_STOP、特殊攻击 HEAVY_HIT_STOP。
    // 击杀 / 受击 / 熔毁 / DoT / 腐蚀池 / 荆棘 / 引爆一律不产生定格（m16968）。屏震与缩放冲击仍按档位。
    this.fxKit?.cinematic.apply(tier);
  }

  /** 当前基准缩放（随窗口尺寸/画面比例调整，zoom punch 的回弹目标）。 */
  private baseZoom = 1;

  /** 玩家核心的 Phaser 4 Filter 辉光（WebGL + 中高质量档才启用，否则为 null）。 */
  private playerFilterGlow: Phaser.Filters.Glow | null = null;
  /** 氧化态/还原态修正（§2.1）：每帧由电子账目推导，供伤害/移速/冷却/护盾/过载消费。 */
  private electronState: ElectronState = describeElectronState(1, 1, 0, 2);
  /** 反应催化：里程碑永久加成与已领进度（每局重置） */
  private reactionMilestoneBonus = 0;
  private claimedMilestones = 0;
  /** 音效四重节流（总并发/单源冷却/全局间隔/叠音上限） */
  private sfxLimiter = new SfxLimiter();
  /**
   * 音频总监（P2 音频改造的唯一入口）：语义解析 + 声部预算/抢占 + 真实播放。
   * 在 create() 里按设备档位给预算；旧 sfxLimiter 保留给未迁移的调用点过渡。
   */
  private audio: AudioDirector | null = null;
  /** 共享粒子池（见 utils/Fx.ts）：命中/爆发/模式切换等一次性特效统一走这里，不再逐次建对象 */
  private fx!: FxPool;
  /**
   * 特效组件库（见 fx/kit/）：把辉光/飞行粒子/环境动效/残影/粒子配方/镜头反馈
   * 从本场景的 100+ 处内联 tween 里收进按职责分层的组件。
   * 本场景只负责「何时发射 / 何时清场」。
   */
  private fxKit!: FxKit;
  /** 实测帧率驱动的负载档：持续掉帧时逐级收紧粒子等开销 */
  private readonly loadMonitor = new LoadMonitor();
  /** 自适应难度：本局已推进房间数 / 本房间已用秒数 / 累计房间耗时 */
  private roomsCleared = 0;
  private roomElapsed = 0;
  private totalElapsed = 0;
  /** 本局地图种子：柏林噪声群系/地形/地物的生成源（每局随机） */
  private runSeed = 1;
  /**
   * 局内随机源（联机接缝 1）。战斗层所有随机都应走这里，
   * 保证同一 runSeed 复现同一局（回放/联机/崩溃复现的前提）。
   * createAtmosphere 等纯表现层的随机可以留在 Math.random——
   * 它们不影响判定，不需要进回放。
   */
  private rng = new RunRng();
  /**
   * 表现专用随机源（规格 §D / T02）。
   *
   * 与 `rng`（战斗）严格分离：粒子寿命、余烬位置这类**只影响观感**的随机
   * 必须走这里，否则开关特效会改变后续战斗随机序列（旧版就是这么污染的）。
   *
   * 副作用（已知并接受）：迁移后同一 runSeed 下战斗随机序列会与旧版本不同，
   * 因为旧版已被表现随机消耗过若干次。因此旧回放基线不再逐位一致，
   * 需以迁移后的版本重新固定基线，并另行验证「画质/静音/VFX 开关不同、
   * 战斗结果一致」。
   */
  private readonly fxRng = new FxRng(0x5eed1e);
  /**
   * 双时钟（规格 §I.1）：`sim` 随暂停/定格冻结（危险几何用），
   * `presentation` 始终推进（DOM 动效与纯余韵用）。
   */
  private readonly clock = new DualClock();
  /** 共享 AO 合成层（T07）：一张 MULTIPLY 精灵，不逐物体加 filter。 */

  /** 反应层数全局伤害倍率 */
  private reactionDamageMult(): number {
    return reactionDamageMult(gameState.reactionLayers, P.reaction.damagePerLayer, this.reactionMilestoneBonus);
  }

  /**
   * 局内伤害加成（事件给的，如「以身试药」+12%）。与 reactionLayers 的成长是**乘区叠加**，
   * 不写进 gameState —— 它只在本次 GameScene 实例里有意义，随 run 结束自然消失。
   */
  private runDamageBonus = 0;
  /** 下一战敌人血量倍率（事件给的，如「样本盗窃」+15%），开一波后归位。 */
  private nextCombatHpMult = 1;

  /**
   * 进化属性修正（colorist 血统的 S1.4 接入）。
   * 输入是本次染色槽的染料 id 组合，输出是伤害/暴击/暴伤/升温四个乘区。
   * 与 dyeEvolution（喂同一种染料升级）是两条线，见 docs/roadmap-v2.md §1.2。
   */
  private evolutionStats: EvolutionStats = NEUTRAL_EVOLUTION_STATS;
  /** 上一次参与计算的槽位签名，用于跳过无变化的帧。 */
  private evolutionSignature = '';

  /**
   * 染色槽变化时重算进化属性。
   *
   * 进化系统有个只有接线后才暴露的问题：**属性必须能被看见**。
   * 玩家往槽里注了一瓶试剂，如果界面上没有任何数字变化，这个系统就等于不存在。
   * 所以这里在属性真正变化时打一条浮字（而不是每帧刷屏）。
   */
  private refreshEvolutionStats(): void {
    const sig = gameState.dyeSlots.map((s) => s.dyeId ?? '-').join(',');
    if (sig === this.evolutionSignature) return;
    const prev = this.evolutionStats;
    this.evolutionStats = computeEvolutionStats(gameState.dyeSlots.map((s) => s.dyeId));
    this.evolutionSignature = sig;
    // 只在"真的进化了"时提示；空槽保持沉默
    if (this.evolutionStats.filledSlots > 0) {
      const lines = describeEvolution(this.evolutionStats);
      const changed = prev.filledSlots === 0
        || Math.abs(prev.damageMult - this.evolutionStats.damageMult) > 0.005
        || Math.abs(prev.hpMult - this.evolutionStats.hpMult) > 0.005;
      // create() 早期会先算一次进化（供 applyGearEffects 读 hpMult），
      // 那时 player 还没建好 —— 没有落点就没有浮字位置，直接跳过。
      if (changed && this.player) {
        this.feedbackPop(this.player.x, this.player.y - 150, 0x67E8F9, 1);
      }
    }
  }

  /** 电子转移累积催化层数：999 封顶，里程碑按序领取并结算奖励。 */
  private gainReactionLayers(gain: number): void {
    if (gain <= 0) return;
    gameState.reactionLayers = addLayers(gameState.reactionLayers, gain, P.reaction.layerCap);
    const claim = claimMilestones(gameState.reactionLayers, this.claimedMilestones, P.reaction.milestones);
    this.claimedMilestones = claim.claimedCount;
    for (const m of claim.rewards) {
      switch (m.reward) {
        case 'samples': gameState.samples = Math.min(gameState.bagCapacity, gameState.samples + m.amount); break;
        case 'electron': gameState.freeElectrons = Math.min(gameState.maxFreeElectrons, gameState.freeElectrons + m.amount); break;
        case 'cool': gameState.temperature = Math.max(0, gameState.temperature - m.amount); break;
        case 'damage': this.reactionMilestoneBonus += m.amount; break;
      }
      this.feedbackPop(this.player.x, this.player.y - 128, 0x5CFFB1, 1);
      this.playSfx('upgrade');
    }
  }
  /** 新手引导（仅首次运行激活，完成/跳过后永久关闭） */
  private tutorial: TutorialController | null = null;
  /** 过载自损的按秒累加器。 */
  private overloadTickTimer = 0;
  /** 当前武器的等级/形态修正（每帧刷新，供射程、范围、放热、自损消费）。 */
  private weaponMods = resolveWeaponModifiers('platinum-knife', 1, null, 0);
  /** 形态自损的按秒累加器（居里/核素）。 */
  private formSelfDamageTimer = 0;

  /**
   * 挂载 Phaser 4 的 Glow 滤镜（v4 用 Filters 取代了 v3 的 postFX）。
   *
   * 为什么不是所有对象都挂：filter 会把对象重渲染到离屏纹理再叠一层 pixi 滤镜，
   * 成本明显高于 ADD 混合的假光晕。因此只给「玩家核心 / Boss / 精英怪」这类
   * 需要质感的关键对象启用，且仅在 WebGL 与中高质量档下生效。
   */
  private attachGlow(target: Phaser.GameObjects.Image): Phaser.Filters.Glow | null {
    return this.attachGlowFor(target, this.orbitColor, 3.5);
  }

  /** 同上，但可指定颜色与强度（Boss / 精英怪使用自身主题色）。 */
  private attachGlowFor(target: Phaser.GameObjects.Image, color: number, strength: number): Phaser.Filters.Glow | null {
    const rendererType = (this.sys.game.renderer as { type?: number } | undefined)?.type;
    if (rendererType !== Phaser.WEBGL) return null;
    if (getVisualProfile().glowLayers < 3) return null;
    try {
      target.enableFilters();
      return target.filters?.internal.addGlow(color, strength, 0, 1, false, 3, 14) ?? null;
    } catch {
      // 滤镜不可用时静默回退到既有的 ADD 假光晕，不影响游戏运行
      return null;
    }
  }

  /** 播放一次玩家挤压（攻击/受击）或拉伸（冲刺），给动作加上重量感。 */
  private playPlayerSquash(strength: number, duration: number, stretch = false): void {
    // 已在播放时不打断更强烈的形变
    if (this.playerSquashTimer > 0 && duration < this.playerSquashTotal) return;
    this.playerSquashStrength = strength;
    this.playerSquashTotal = duration;
    this.playerSquashTimer = duration;
    this.playerSquashStretch = stretch;
  }

  /** 由计时器推导当前形变系数（无形变时返回 1,1）。 */
  private playerImpactScale(): { x: number; y: number } {
    if (this.playerSquashTimer <= 0 || this.playerSquashTotal <= 0) return { x: 1, y: 1 };
    const elapsed = this.playerSquashTotal - this.playerSquashTimer;
    return this.playerSquashStretch
      ? stretchCurve(elapsed, this.playerSquashTotal, this.playerSquashStrength)
      : squashCurve(elapsed, this.playerSquashTotal, this.playerSquashStrength);
  }

  /**
   * 击中时玩家轻微前冲（与攻击同步），强化“我砍到了”的实体感；重击前冲更远。
   *
   * **必须是速度脉冲，不能是位移 tween**：旧实现 tween 直接写 `player.x/y`，而
   * Arcade Body 每帧 `preUpdate` 会 `updateFromGameObject()` 把 body 吸附到游戏对象位置，
   * 于是 tween 期间 body 被反复瞬移；`yoyo` 结束时再瞬移回起点，连打时多个 tween 叠在
   * 同一对属性上互相覆盖 —— 表现就是「攻击后角色完全动不了 / 位移被吃掉」（m17152）。
   * 改成给 body 加一次冲量后，玩家位置始终由物理与输入决定，任何时刻都能继续移动。
   */
  private lungePlayer(angle: number, distance: number): void {
    // 为什么不是一次性速度冲量：Arcade 会把速度钳到 maxVelocity(506)、drag 又立刻
    // 吃掉，原实现（distance*26 = 260）实测只走约 28px，用户读作「没有前冲」（m17598）。
    // 这里改为在 lungeDur 内持续覆盖速度并临时抬高 maxVelocity，位移 = peak*dur/2，可控。
    const peak = distance * 110; // 10 → 1100px/s（约 77px）；16 → 1760px/s（约 123px）
    this.lungeDur = 0.14;
    this.lungeTimer = this.lungeDur;
    this.lungeVX = Math.cos(angle) * peak;
    this.lungeVY = Math.sin(angle) * peak;
    this.playerBody.setMaxVelocity(peak, peak);
    this.playerBody.setVelocity(this.lungeVX, this.lungeVY);
  }

  /**
   * 一次性表现对象（出场即销毁的特效件）的统一出口。
   *
   * 为什么需要它：这些对象原本只靠 `tweens.add({ onComplete: () => obj.destroy() })`
   * 自毁。但 tween 会被 `killTweensOf` 打断、目标可能被别的路径提前 destroy、
   * 一次性 tween 也可能被 Phaser 直接移除 —— 三种情况都不会触发 onComplete，
   * 对象就永久留在显示列表里（用户 2026-10-31 报「攻击产生的粒子有概率残留
   * 在地图中不销毁」）。这里额外挂一个 `delayedCall` 兜底：无论 tween 的结局
   * 如何，ttl 之后必定销毁，且 `active` 守卫保证不会重复销毁。
   *
   * 泛型刻意不绑 `Phaser.GameObjects.GameObject`：`WorldLayer.MemberSprite`
   * 是纯数据成员（只暴露 `alive`/`destroy`），但同样会被一次性 tween 驱动、
   * 同样会被打断而泄漏，所以只要求「有 active 标记 + 能 destroy」这一最小面。
   *
   * 兜底计时**不用 `this.time.delayedCall`**：Clock 的到期判定靠每帧累加 delta，
   * 渲染循环被节流时 delta 不补真实时间（实测 2.7s 真实时间只推进 150ms），
   * 恰好与泄漏诱因（卡顿）负相关。改用调用方时钟驱动的清扫器，见 `EphemeralSweep`。
   * 登记与清扫都必须传同一个 `fxClock()` —— 跨时钟域比较时间戳会直接错杀或漏杀。
   */
  private ephemeralFx<T extends { active: boolean; destroy(...args: never[]): unknown }>(obj: T, ttlMs: number): T {
    return this.ephemeral.add(obj, ttlMs, this.fxClock());
  }

  /**
   * 表现时钟（毫秒）：随子弹时间缩放，场景暂停/睡眠时随 update 停走。
   *
   * `ephemeralFx` 的 TTL 与 tween 是配套的 —— tween 会被 `tweens.timeScale`
   * 拖慢，登记（FxKit `now`）/清扫（`ephemeral.sweep`）/清房祝福排程必须全部走
   * 这个累计时钟：慢放期间不提前清，暂停期间不误触发，恢复后补一次。
   */
  private fxClock(): number {
    return this.fxClockMs;
  }

  /**
   * 玩家的残影外观快照（冲刺残影用）：纹理/帧/尺寸/翻转全部取自 player 本身 ——
   * 残影必须是「同一个实体」，不能是纯色贴片，否则读作另一个特效。
   */
  private playerAfterimageSource(): AfterimageSource {
    return {
      x: this.player.x,
      y: this.player.y,
      depth: this.player.depth,
      texture: this.player.texture.key,
      frame: this.player.frame.name,
      width: this.player.displayWidth,
      height: this.player.displayHeight,
      alpha: this.player.alpha,
      rotation: this.player.rotation,
      flipX: this.player.flipX,
      flipY: this.player.flipY,
      originX: this.player.originX,
      originY: this.player.originY,
      tint: this.player.tintTopLeft
    };
  }


  /**
   * 表现事件投递口（战斗代码 → `VisualDirector` → 组件）。
   *
   * 战斗侧只说「发生了什么」（种类 + 世界坐标 + 少量数据），
   * 「画多大、几颗、多久」由 director 按档位/预算决定 —— 这正是把表现
   * 从战斗里解耦出来的意义：改特效不动战斗，改战斗不担心遗漏特效。
   */
  private emitVisual(
    kind: VisualKind,
    x: number,
    y: number,
    data?: Record<string, number | string | boolean>,
    entityId = 'world'
  ): void {
    this.fxKit?.director.emit({
      eventId: `${kind}:${this.visualSeq++}`,
      entityId,
      runId: `run-${this.runSeed}`,
      roomId: `room-${gameState.roomIndex}`,
      kind,
      phase: 'hit',
      world: toFxPoint(x, y),
      direction: 0,
      mode: gameState.mode,
      intensity: 1,
      startTime: this.clock.sim,
      duration: 0.4,
      data
    });
  }

  /** 镜头缩放冲击：击杀/Boss 事件时短暂放大后回弹（商业动作游戏打击感标准件）。 */
  private punchZoom(factor = 1.02, duration = 130): void {
    this.fxKit?.cinematic.punchZoom(factor, duration);
  }

  private drawGrid(): void {
    // 地面网格：2:1 等距菱形晶格（与 relic-grid、terrain isoBlock 同一投影语言）。
    // 光栅化到 96×48 周期贴图 + TileSprite（单四边形渲染）：此前用 Graphics
    // 每帧重描约 2600 个菱形，是移动端最大的 CPU 渲染瓶颈，这个优化必须保留。
    //
    // 【回归记录】曾一度改成「横向条带格栅板」+ 竖向接缝（正交网格），平铺后
    // 丢失 2.5D 菱形语言，与场景其余部分的等距投影冲突。格栅的「可通行」语义
    // 改由 isoBlock 的 collidable 侧壁 + 加粗描边承担，网格本身只负责投影与通透感。
    const texKey = 'grid-tile';
    if (this.textures.exists(texKey)) this.textures.remove(texKey);
    const tileW = 96;
    const tileH = 48;
    const halfW = tileW / 2;
    const halfH = tileH / 2;
    const canvasTex = this.textures.createCanvas(texKey, tileW, tileH);
    const ctx = canvasTex?.getContext();
    if (ctx && canvasTex) {
      // 菱形路径：halfW:halfH = 2:1 即等距投影；中心完整菱形 + 四角被裁切，平铺后还原完整晶格
      const centers: Array<[number, number]> = [
        [halfW, halfH], [0, 0], [tileW, 0], [0, tileH], [tileW, tileH]
      ];
      const diamondPath = (cx0: number, cy0: number): void => {
        ctx.beginPath();
        ctx.moveTo(cx0, cy0 - halfH);
        ctx.lineTo(cx0 + halfW, cy0);
        ctx.lineTo(cx0, cy0 + halfH);
        ctx.lineTo(cx0 - halfW, cy0);
        ctx.closePath();
      };
      // 格内极淡填充：地面读作"铺了半透明格栅板"而非纯线条，同时保持通透
      ctx.fillStyle = 'rgba(34, 62, 86, 0.34)';
      for (const p of centers) { diamondPath(p[0], p[1]); ctx.fill(); }
      // 双层描边：暗宽线打底 + 亮细线提亮，读作蚀刻在金属板上的晶格
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(44, 96, 128, 0.95)';
      for (const p of centers) { diamondPath(p[0], p[1]); ctx.stroke(); }
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(104, 176, 214, 0.9)';
      for (const p of centers) { diamondPath(p[0], p[1]); ctx.stroke(); }
      canvasTex!.refresh();
    }
    // alpha 0.55 → 0.72：网格同时承担「地面可见度」，压得太低时整屏只剩背景色
    const gridTile = this.add.tileSprite(this.diamondCx, this.diamondCy, this.worldWidth, this.worldHeight, texKey)
      .setAlpha(0.72);
    // 网格呼吸：6.5s 极缓明暗振荡，实验室「通电」感（不新增绘制调用）
    this.tweens.add({
      targets: gridTile, alpha: { from: 0.64, to: 0.8 },
      duration: 6500, yoyo: true, repeat: -1, ease: 'Sine.inOut'
    });
    // 交点辉光已移除：原来是 8 个 ADD 圆 + scale 0.8→1.6 的无限 tween。
    // 用户 m03170 明确「不保留单纯圆形环的缩放、平移类特效」，而且这 8 个
    // 永久对象在 alpha 0.015–0.06 的区间里几乎读不出来，纯粹是每帧的批处理成本。
  }

  private createOrbitSystem(): void {
    const profile = getVisualProfile();
    // 用户 m18021 第 2 条：每条轨道多一个 tiltPhase/tiltSpeed —— 轨道面的第二相位。
    // 卫星的 z 分量由它缓慢进动，电子因此能绕到角色「身后/身前」（三轴观感）；
    // 三条环快慢/方向各不相同，避免同拍。仍守 R25：z 只做投影，不引入自由 3D。
    const configs = [
      { radius: 96, tiltX: 0.42, spinSpeed: 0.55, speed: 1.6, phase: 0, tiltPhase: 0, tiltSpeed: 0.19, travel: 0 },
      { radius: 72, tiltX: 1.08, spinSpeed: -0.85, speed: 2.4, phase: 2.1, tiltPhase: 1.9, tiltSpeed: -0.27, travel: 0 },
      { radius: 112, tiltX: 0.78, spinSpeed: 0.32, speed: 1.05, phase: 4.3, tiltPhase: 3.7, tiltSpeed: 0.13, travel: 0 }
    ];
    // 用户 m02579：卫星电子保留（自由电子数量的实体反馈），但**不再画环线**。
    // 环只作为卫星轨道的运动学载体存在（radius/tilt/spin/travel/tiltPhase），
    // 不再创建 Graphics，也就没有每帧 clear+strokePoints 的重三角化成本。
    configs.forEach((config) => {
      this.orbitRings.push({ ...config, spin: 0 });
    });
    // 场景重启会重跑 create：销毁上一轮卫星再重建，避免池翻倍累积
    for (const sat of this.orbitElectrons) {
      sat.electron.destroy();
      sat.glow.destroy();
      sat.glowLayers.forEach((gl) => gl.destroy());
      sat.innerHalo.destroy();
      sat.outerHalo.destroy();
    }
    this.orbitElectrons = [];
    // 卫星池：6 槽位（= 商店扩容后的自由电子上限），显示数量实时跟随 gameState.freeElectrons。
    // 电子是自由电子的实体化：拾取/消耗时淡入淡出，「电子即生命」在角色身上直接可读。
    //
    // 这些圆**不进显示列表**（dataCircle），由 arcBatch 每帧合并绘制：真机实测
    // 每个显示对象约 0.066 ms，42 个圆就是 2.8 ms，而它们合起来只需要 2 个对象。
    this.arcBatch?.destroy();
    this.arcBatch = new ArcBatch(this, -4, 7, 119);
    // 敌方弹体 SDF 批（B2-2a）：深度 0 但创建得最晚 = 同深度渲染在最上
    // （等价旧「运行时动态 add 的 depth-0 对象在共深度对象之上」）
    this.shotBatch?.destroy();
    this.shotBatch = new ShapeBatch(this, 192, Phaser.BlendModes.ADD, 0);
    this.markBatch?.destroy();
    this.markBatch = new ShapeBatch(this, 24, Phaser.BlendModes.ADD, 103);
    // 世界实体批处理层（M1）：掉落物/贴花/敌人收进 SpriteGPULayer。
    // 必须在 drawGrid 之后创建：掉落带深度 0，靠创建序压在网格之上。
    // 场景重启会重跑 create：先销毁上一轮的层再重建，避免对象翻倍累积。
    bakeWorldAtlas(this, ENEMY_ATLAS_KEYS);
    this.world?.destroy();
    this.world = new WorldLayer(this, [
      // 残渣贴花（焦痕 11 < 碎屑 12，带内按 depth 排序）：上限 = ResidueBuffer 60 + 余量
      { key: 'ground', depth: 12, blend: Phaser.BlendModes.NORMAL, capacity: 64 },
      // 自由电子掉落（view+halo 同带，ADD 顺序可交换）：每颗 2 成员，囤积上限内富余
      { key: 'drops', depth: 0, blend: Phaser.BlendModes.ADD, capacity: 240 },
      // 敌人发光（aura/glow/多层电子点，全 ADD——加法可交换，单带即够）。
      // 深度 96.8：压在敌人主体带之下（aura 必须垫在自己 view 下面）、
      // 玩家接触阴影（96.4）之上——与旧的 90/89 动态层在共屏范围内等价。
      { key: 'enemyFx', depth: 96.8, blend: Phaser.BlendModes.ADD, capacity: 192 },
      // 敌人主体：虚拟带按玩家 y 把成员分进 back/front，夹住固定在 100 的玩家。
      // 容量按「全部敌人都落在同一侧」的最坏情况给满。
      { key: 'enemyBack', depth: 99.4, blend: Phaser.BlendModes.NORMAL, capacity: 48 },
      { key: 'enemyFront', depth: 100.5, blend: Phaser.BlendModes.NORMAL, capacity: 48 },
      { key: 'enemyView', depth: 0, blend: Phaser.BlendModes.NORMAL, capacity: 48, splitBack: 'enemyBack', splitFront: 'enemyFront' }
    ]);
    // 玩家光晕三件套（M3a）：3 个 ADD Arc → enemyFx 带成员（加法可交换，与敌人
    // aura/glow 同带无顺序问题）。wl-disc 白盘 × tint 等价原 fill 圆，半径按
    // r30 内容换算。depth 是带内排序键（ADD 下无视觉意义，仅保持语义）。
    const glowDisc = (r: number, alpha: number, depth: number): MemberSprite =>
      this.world!.spawn('enemyFx', WL_TEX.disc, this.player.x, this.player.y)
        .setDisplaySize(DISC_FRAME_PX * r / DISC_CONTENT_R, DISC_FRAME_PX * r / DISC_CONTENT_R)
        .setTint(this.orbitColor)
        .setAlpha(alpha)
        .setDepth(depth);
    this.playerGlowOuter = glowDisc(80, playerGlow(0.06), 97.4);
    this.playerInnerGlow = glowDisc(32, playerGlow(0.18), 98.6);
    this.playerGlow = glowDisc(56, playerGlow(0.12), 98.4);

    for (let i = 0; i < GameScene.ORBIT_ELECTRON_SLOTS; i += 1) {
      const glow = this.dataCircle(18, this.orbitColor, profile.glowAlpha * 0.35)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(6);
      const electron = this.dataCircle(6, 0xfde047)
        .setStrokeStyle(3, 0xffffff)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(6);
      const glowLayers = Array.from({ length: Math.min(profile.glowLayers, 3) }, (_, layer) =>
        this.dataCircle(18 + layer * 14, this.orbitColor, profile.glowAlpha * (0.25 - layer * 0.06))
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(6)
      );
      const innerHalo = this.dataCircle(12, this.orbitColor, 0.06)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(5);
      const outerHalo = this.dataCircle(36, this.orbitColor, 0.04)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(5);
      this.orbitElectrons.push({ electron, glow, glowLayers, innerHalo, outerHalo, alpha: 0 });
      this.glowSmoothX[i] = 0;
      this.glowSmoothY[i] = 0;
    }
    this.updateOrbitSystem(0);
  }

  /**
   * 只作数据用的圆：建好立刻移出显示列表。
   *
   * 位置/半径/颜色/透明度仍按原逻辑逐帧写入，渲染交给 `ArcBatch` 合并完成 ——
   * 显示对象数从「一颗电子一个对象」降到 2 个，视觉不变（详见 `fx/ArcBatch.ts`）。
   */
  private dataCircle(radius: number, color: number, alpha?: number): Phaser.GameObjects.Arc {
    const arc = this.add.circle(0, 0, radius, color, alpha);
    this.children.remove(arc);
    return arc;
  }

  private projectOrbit(ring: OrbitRing, angle: number): { x: number; y: number; z: number } {
    const x1 = Math.cos(angle) * ring.radius;
    const y1 = Math.sin(angle) * ring.radius * Math.cos(ring.tiltX);
    const z1 = Math.sin(angle) * ring.radius * Math.sin(ring.tiltX);
    const cosSpin = Math.cos(ring.spin);
    const sinSpin = Math.sin(ring.spin);
    this.projTmp.x = x1 * cosSpin - y1 * sinSpin;
    this.projTmp.y = x1 * sinSpin + y1 * cosSpin;
    this.projTmp.z = z1;
    return this.projTmp;
  }

  /** projectOrbit 的复用临时对象（避免每帧 ~150 次对象分配造成 GC 压力）。 */
  private projTmp = { x: 0, y: 0, z: 0 };

  private updateOrbitSystem(dt: number): void {
    const cx = this.player.x;
    const cy = this.player.y;
    this.playerOrbitTimer = Math.max(0, this.playerOrbitTimer - dt);
    const state: OrbitVisualState = this.playerOrbitTimer > 0 ? this.playerOrbitState : 'idle';
    const params = orbitVisualParams(state);
    const flicker = params.flicker && Math.floor(this.time.now / 60) % 2 === 0;
    const hpRatio = playerEnergyRatio();
    const quality = getVisualProfile();
    const electronAlpha = Phaser.Math.Clamp((0.55 + 0.45 * hpRatio) * params.electronAlpha, 0, 1);
    const jx = params.jitter > 0 ? Phaser.Math.FloatBetween(-params.jitter, params.jitter) : 0;
    const jy = params.jitter > 0 ? Phaser.Math.FloatBetween(-params.jitter, params.jitter) : 0;
    // 用户 m02579：只推进环的运动学相位，不再描线（环线已移除）。
    // 卫星的 spin/travel/tiltPhase 与环共用同一套 dt 累加（m18101）：
    // 定格期间一起停、结束后一起走，永不错位。
    this.orbitRings.forEach((ring) => {
      ring.spin += ring.spinSpeed * params.spinMultiplier * dt;
      ring.travel += ring.speed * dt;
      ring.tiltPhase += ring.tiltSpeed * dt;
    });
    // 卫星数量 = 当前自由电子数（电子即生命的实体化），获得/消耗时淡入淡出
    const visibleCount = Phaser.Math.Clamp(gameState.freeElectrons, 0, this.orbitElectrons.length);
    this.orbitElectrons.forEach((sat, satIndex) => {
      const targetAlpha = satIndex < visibleCount ? electronAlpha : 0;
      sat.alpha += (targetAlpha - sat.alpha) * Math.min(1, dt * 14);
      if (sat.alpha < 0.02) {
        sat.electron.setVisible(false);
        sat.glow.setVisible(false);
        sat.glowLayers.forEach((g) => g.setVisible(false));
        sat.innerHalo.setVisible(false);
        sat.outerHalo.setVisible(false);
        return;
      }
      const ring = this.orbitRings[satIndex % this.orbitRings.length];
      // 同环上的卫星按可见数均分相位，多颗电子不叠影
      const angle = ring.travel + ring.phase + (satIndex * Math.PI * 2) / Math.max(visibleCount, 1);
      const p = this.projectOrbit(ring, angle);
      // 用户 m18021 第 2 条：三轴环绕的 z 分量。第二相位（tiltPhase）缓慢进动 →
      // 电子能绕到角色身后/身前。z 只做「投影」：上下偏移 + 缩放 + 透明度 + 深度层级，
      // 不引入真实透视（保持 R25 的 2:1 菱形等距世界）。zN ∈ [-0.55, 0.55]。
      const zOff = Math.sin(ring.tiltPhase + satIndex * ORBIT_Z_PHASE_STEP) * ring.radius * ORBIT_Z_RATIO;
      const zN = zOff / ring.radius;
      const depthScale = (0.8 + ((p.z / ring.radius) + 1) * 0.35) * (1 + zN * 0.25);
      const targetX = cx + p.x + jx;
      const targetY = cy + p.y + jy + zOff * ORBIT_Z_Y_RATIO;
      const smooth = 0.35;
      this.glowSmoothX[satIndex] += (targetX - this.glowSmoothX[satIndex]) * smooth;
      this.glowSmoothY[satIndex] += (targetY - this.glowSmoothY[satIndex]) * smooth;
      const gx = this.glowSmoothX[satIndex];
      const gy = this.glowSmoothY[satIndex];
      // 用户 m18021 第 2 条：身后（zN<0）更淡、身前更实 —— 近实远虚的深度线索
      const a = sat.alpha * (0.75 + 0.25 * (1 + zN));
      sat.electron
        .setVisible(true)
        .setPosition(targetX, targetY)
        .setDepth(p.z + zOff > 0 ? 7 : -4)
        .setScale(depthScale * params.electronScale)
        .setAlpha(a)
        .setFillStyle(flicker ? 0xffffff : 0xfde047);
      sat.glow
        .setVisible(true)
        .setPosition(gx, gy)
        .setDepth(p.z + zOff > 0 ? 6 : -3)
        .setScale(depthScale * params.electronScale * 1.08)
        .setFillStyle(this.orbitColor, quality.glowAlpha * 0.35)
        .setAlpha(quality.bloomEnabled ? a * quality.glowAlpha * 0.6 : 0);
      sat.glowLayers.forEach((glow, index) => {
        const enabled = quality.bloomEnabled && index < quality.glowLayers;
        glow.setVisible(true)
          .setPosition(gx, gy)
          .setDepth(p.z + zOff > 0 ? 5 : -2)
          .setScale(depthScale * params.electronScale * (1.08 + index * 0.25))
          .setFillStyle(this.orbitColor, quality.glowAlpha * (0.25 - index * 0.08))
          .setAlpha(enabled ? a * quality.glowAlpha * 0.4 / (index + 1.8) : 0);
      });
      const haloPulse = 0.8 + 0.2 * Math.sin(this.time.now * 0.003 + satIndex * 2.1);
      sat.innerHalo
        .setVisible(true)
        .setPosition(gx, gy)
        .setDepth(p.z + zOff > 0 ? 5 : -2)
        .setScale(depthScale * params.electronScale * 0.85 * haloPulse)
        .setAlpha(quality.bloomEnabled ? a * 0.08 : 0);
      sat.outerHalo
        .setVisible(true)
        .setPosition(gx, gy)
        .setDepth(p.z + zOff > 0 ? 4 : -3)
        .setScale(depthScale * params.electronScale * (2.2 + 0.3 * Math.sin(this.time.now * 0.002 + satIndex)))
        .setAlpha(quality.bloomEnabled ? a * 0.05 : 0);
    });
    // 合并绘制本帧所有卫星圆：数据已在上面的循环里写好，这里只负责画。
    // 顺序 = 从外到内（加法混合下顺序不影响颜色，只影响同帧内的覆盖关系）。
    const batch = this.arcBatch;
    if (batch) {
      // beginWorld 已挪到 update() 顶部（见那里的注释）：这里只清前景/后景卫星画布
      batch.begin();
      for (const sat of this.orbitElectrons) {
        batch.draw(sat.outerHalo);
        batch.draw(sat.innerHalo);
        for (const glow of sat.glowLayers) batch.draw(glow);
        batch.draw(sat.glow);
        batch.draw(sat.electron);
      }
    }
  }

  /** 切换玩家电子轨道的战斗状态；持续时间取较长者，避免弱反馈覆盖强反馈。 */
  private setPlayerOrbitState(state: OrbitVisualState, duration: number): void {
    this.playerOrbitState = state;
    this.playerOrbitTimer = Math.max(this.playerOrbitTimer, duration);
  }

  private diamondS(x: number, y: number): number {
    return Math.abs(x - this.diamondCx) / this.diamondA + Math.abs(y - this.diamondCy) / this.diamondB;
  }

  private clampToPlayArea(x: number, y: number, maxS = 0.85): { x: number; y: number } {
    const s = this.diamondS(x, y);
    if (s > maxS) {
      const k = maxS / s;
      const clampedX = this.diamondCx + (x - this.diamondCx) * k;
      const clampedY = this.diamondCy + (y - this.diamondCy) * k;
      console.warn(`[Boundary] 生成坐标 (${x}, ${y}) 超出菱形网格边界 (s=${s.toFixed(2)})，已修正为 (${clampedX.toFixed(0)}, ${clampedY.toFixed(0)})`);
      return { x: clampedX, y: clampedY };
    }
    return { x, y };
  }

  private enforceDiamondBounds(): void {
    const dx = this.player.x - this.diamondCx;
    const dy = this.player.y - this.diamondCy;
    const s = Math.abs(dx) / this.diamondA + Math.abs(dy) / this.diamondB;
    if (s >= 0.995) {
      const k = 0.985 / s;
      this.player.x = this.diamondCx + dx * k;
      this.player.y = this.diamondCy + dy * k;
      this.playerBody.velocity.scale(0.35);
    }
  }

  private spawnEnemy(key: string, x: number, y: number, kind: EnemyKind, hp: number, speed: number, layer: number = this.roomDef.layer, isElite = false): void {
    const pos = this.clampToPlayArea(x, y);
    // 层数（m18386）：楼层 +1 是基础，装甲类（tank/shielder）与精英各 +1，上限 3。
    // 为什么要把「装甲类 +1」写进来：原先层数只由楼层决定，第一层全是单层怪，
    // 玩家在第一层根本看不到多层机制，读作「层数未生效」。
    const armored = kind === 'tank' || kind === 'shielder';
    const layers = Math.min(3, Math.max(1, layer + 1 + (armored ? 1 : 0) + (isElite ? 1 : 0)));
    // **每层电子数相等**：先按层数算出每层份额，轨道当前只显示「这一层」的电子，
    // 打空即破层并回满同样多（总生命 = perLayer × layers）。
    // 旧实现让第一层吃掉全部初始电子、后续层只有 ceil(total/layers) 份，
    // 结果是「第一层特别厚、后面两层很薄」，玩家读作「破一层就快死了」。
    const perLayer = Math.max(1, Math.ceil(enemyElectronCount(kind, hp, layers, isElite) / layers));
    const orbit = createOrbit(perLayer, ORBIT_CAPACITY);
    const size = key === 'polymer' ? 132 : 116;
    const eliteScale = isElite ? 1.16 : 1;
    const glowColor = isElite
      ? 0xffb020
      : kind === 'chaser' ? 0xff5c7a : kind === 'ranged' ? 0xff8a4c : kind === 'tank' ? 0x5cffb1 : kind === 'healer' ? 0x67e8f9 : 0xfde047;
    const world = this.world;
    if (!world) return;
    // 渲染重构 M1：普通敌人的 view/aura/glow 全部是 WorldLayer 成员位
    // （0 个显示对象）；精英的 view 保留真 Image——Glow 滤镜需要真实 GameObject。
    // aura（贴图 ADD）与 glow（填充圆 ADD）两种身份都进 enemyFx 带。
    let view: EnemyViewLike;
    if (isElite) {
      const viewImage = this.add.image(pos.x, pos.y, key)
        .setDisplaySize(size * eliteScale, size * eliteScale)
        .setAlpha(0)
        // 主体普通混合（计划 §4.3）：敌人与玩家同规则，都要有体积。
        .setBlendMode(Phaser.BlendModes.NORMAL);
      view = viewImage;
      this.attachGlowFor(viewImage, 0xffb020, 5);
    } else {
      view = world.spawn('enemyView', key, pos.x, pos.y)
        .setDisplaySize(size * eliteScale, size * eliteScale)
        .setAlpha(0);
    }
    const aura = world.spawn('enemyFx', key, pos.x, pos.y)
      .setDisplaySize((size + 16) * eliteScale, (size + 16) * eliteScale)
      .setAlpha(0);
    // glow 原是 add.circle(size*0.75)：直径 = 1.5×size，按 wl-disc 的 r30 内容换算
    const glow = world.spawn('enemyFx', WL_TEX.disc, pos.x, pos.y)
      .setDisplaySize(DISC_FRAME_PX * (size * 0.75) / DISC_CONTENT_R, DISC_FRAME_PX * (size * 0.75) / DISC_CONTENT_R)
      .setTint(glowColor)
      .setAlpha(0);
    // 内外光晕（innerHalo/outerHalo）已于 `3054d29` 整层删除：真机冻帧 A/B 实测
    // 只改变 0.02% 的采样像素，肉眼不可见。单只怪的存在感由 aura 与 glow 承担。
    // 出生反馈：一小撮向上飘的碎片 + 几片亮晶，读作「这只怪是**聚拢**出来的」。
    this.shatterAt(pos.x, pos.y, glowColor, 12, { size: 70, life: 0.6, up: 0.9, speed: 2.2 });
    this.shatterAt(pos.x, pos.y, 0xd8f4ff, 3, { size: 48, life: 0.4, up: 1.1, speed: 2.8 });
    this.fxKit?.motif.popIn([view, aura], { durationMs: 400, fromScale: 0.4, ease: 'Back.out' });
    this.tweens.add({ targets: glow, alpha: 0.08, duration: 400 });
    const sway = planIdleSway(this.fxRng, eliteScale);
    // 相位（delay）/周期（duration）/幅度逐个体打散：同屏多敌不再像节拍器同步摆动
    this.fxKit?.motif.idleSway([view, aura], sway);
    // 多层电子：层数 ≥2 时在怪上方生成可视圆点（成员位，wl-pip 帧已按原参数烘成色）
    const layerPips: MemberSprite[] = [];
    if (layers > 1) {
      for (let i = 0; i < layers; i++) {
        layerPips.push(world.spawn('enemyFx', WL_TEX.pip, pos.x, pos.y - size * 0.62 - 8));
      }
    }
    // 精英怪：旋转金色标识环（真 Rectangle，深度由 updateEnemies 随锚定逐帧写）
    let eliteRing: Phaser.GameObjects.Rectangle | null = null;
    if (isElite) {
      eliteRing = this.add.rectangle(pos.x, pos.y, size * eliteScale * 0.95, size * eliteScale * 0.95, 0xffb020, 0)
        .setStrokeStyle(2.5, 0xffb020, 0.85)
        .setAngle(45)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(99.5);
      this.fxKit?.motif.spin(eliteRing, { durationMs: 3600, from: 45, to: 405 });
      this.feedbackPop(pos.x, pos.y - size, 0xFFB020, 1);
    }
    // 多层电子（m18101 / m18386）：每层电子数相同（perLayer），打空一层只消耗一层并回满。
    const layerSize = perLayer;
    this.enemies.push({
      view,
      aura,
      glow,
      glowTint: glowColor,
      layersLeft: layers,
      layerSize,
      // 纯电子生命：电子数由类型/层数/难度档位换算，轨道是唯一数据源
      get electrons() { return orbit.count; },
      get electronCapacity() { return orbit.capacity; },
      layerPips,
      speed,
      kind,
      attackTimer: 1 + this.enemies.length * 0.4,
      shotTimer: 1.5,
      stunTimer: 0,
      pushX: 0,
      pushY: 0,
      orbit,
      enteredCombat: false,
      orbitAngle: this.rng.float() * Math.PI * 2,
      orbitArcs: [],
      chargeTimer: 4 + this.rng.float() * 2,
      chargeActive: false,
      chargeWindup: 0,
      chargeTotal: 0,
      windupTimer: 0,
      windupRange: 0,
      windupTotal: 0,
      dotFxUntil: 0,
      dotFxColor: 0,
      dotFxAcc: 0,
      dotTimer: 0,
      dotTick: 0,
      dotDamage: 0,
      dotColor: 0,
      slowMult: 1,
      weaknessDyeId: this.getEnemyWeakness(kind),
      dead: false,
      pendingDamage: 0,
      damageColor: '#FFFFFF',
      damageFlushAt: 0,
      isElite,
      eliteRing
    });
  }

  /** 根据敌人类型返回光谱弱点染料 ID。 */
  private getEnemyWeakness(kind: EnemyKind): string | null {
    switch (kind) {
      case 'chaser': return 'D01';   // 红
      case 'ranged': return 'D06';   // 蓝
      case 'tank': return 'D05';     // 青
      case 'healer': return 'D04';   // 绿
      case 'acid': return 'D03';     // 黄
      case 'sniper': return 'D02';   // 橙
      case 'summoner': return 'D07'; // 紫
      case 'shielder': return 'D08'; // 紫外
      default: return null;
    }
  }

  /** 计算攻击者对目标的光谱克制伤害加成。 */
  private getSpectralBonus(target: RuntimeEnemy): number {
    if (!target.weaknessDyeId) return 0;
    // 检查玩家当前主染料是否克制目标
    const mainDyeId = gameState.dyeSlots[0].dyeId;
    if (!mainDyeId) return 0;
    const dye = dyes.find((d) => d.id === mainDyeId);
    if (!dye) return 0;
    // 互补色克制：红↔青、蓝↔橙、绿↔紫
    const complementary: Record<string, string> = {
      D01: 'D05', D05: 'D01', D06: 'D02', D02: 'D06', D04: 'D07', D07: 'D04'
    };
    // 如果主染料的互补色 = 目标弱点，伤害+30% + 进化等级 ×6%（进化系统线性成长）
    if (complementary[mainDyeId] === target.weaknessDyeId) {
      return 0.3 + 0.06 * (gameState.dyeEvolution[mainDyeId] ?? 0);
    }
    // 如果主染料 = 目标弱点，伤害+30%
    if (mainDyeId === target.weaknessDyeId) return 0.3;
    return 0;
  }

  // ======================= 房间链 =======================

  private startRun(): void {
    this.roomDef = generateStartRoom();
    this.runWaveCounter = 0;
    this.waveIndex = 0;
    this.roomWaveCooldown = 0;
    this.roomClearTimer = 0;
    this.enterRoom(this.roomDef);
  }

  private enterRoom(room: RoomDef): void {
    // 换房：上一房间的循环表现（母题 tween / 残影节奏 / 事件门）必须在这里收手，
    // 否则「过期特效跟着进新房间」的老问题会以另一种形式复发。
    this.fxKit?.clearRoom();
    // 上一房间尚未触发的清房祝福排程随房间一起作废，不能带进新房间。
    this.boonSpawn.invalidate();
    this.pendingBoonSpecial = false;
    this.roomDef = room;
    gameState.roomIndex = room.depth;
    gameState.layer = room.layer;
    gameState.currentRoomType = room.type;
    gameState.roomState = 'enter';
    gameState.chosenDoor = 0;
    gameState.doorChoices = [];
    this.waveIndex = 0;
    this.roomWaveCooldown = 0;
    this.roomEnterTimer = 0.9;
    this.roomClearTimer = 0;
    this.pendingSpawns = 0;
    this.extractionEnabled = false;
    this.extractionPressureTimer = 0;
    this.roomDoors = [];
    this.roomDoorTargets = [];
    this.chest = null;
    this.merchant = null;
    this.eventTerminal = null;
    this.closeEventOverlay();
    this.instrument = null;
    this.dyeStations = [];
    this.roomStations = [];
    this.player.setPosition(this.diamondCx, this.diamondCy);
    this.playerBody.reset(this.diamondCx, this.diamondCy);
    if (room.type === 'treasure') this.spawnChest();
    if (room.type === 'shop') this.spawnMerchant();
    if (room.type === 'event') {
      this.spawnInstrument();
      this.spawnEventTerminal();
    }
    if (room.type === 'dye') this.spawnDyeRoom();
    if (room.type === 'extraction') {
      this.createExtractionZone();
      if (this.extractZone) this.extractZone.setVisible(false);
      if (this.extractionText) this.extractionText.setText(`${this.extractionDef.name} · 未激活`);
      this.extractionIcon?.setVisible(false);
    }
    if (room.type === 'finalBoss') {
      // 最终 Boss 房：显示特殊提示
      gameState.finalBossActive = true;
      this.showRoomBanner('最终决战 · 滴定巨像', '#FF2200');
    }
    if (room.type === 'pool') {
      this.spawnPool();
    }
    this.applyRoomTheme(room);
    this.cameras.main.fadeIn(350, 10, 14, 26);
  }

  private updateRoom(dt: number): void {
    // 清房祝福延时与表现时钟同域（慢动作/暂停时冻结，恢复后补触发一次）。
    if (this.boonSpawn.tick(this.fxClock())) this.spawnPendingBoon();
    // 自适应难度计时：房间内推进秒数（战斗/撤离房均计）
    if (gameState.roomState !== 'travel') {
      this.roomElapsed += dt;
      this.totalElapsed += dt;
    }
    switch (gameState.roomState) {
      case 'enter': {
        this.roomEnterTimer -= dt;
        if (this.roomEnterTimer <= 0) {
          if (this.roomDef.type === 'combat' || this.roomDef.type === 'extraction' || this.roomDef.type === 'boss' || this.roomDef.type === 'finalBoss' || this.roomDef.type === 'elite') {
            gameState.roomState = 'combat';
            this.spawnRoomWave(this.roomDef, this.waveIndex);
          } else if (this.roomDef.type === 'pool') {
            // 水池房：自动回血，直接清空
            this.onRoomCleared();
          } else {
            this.onRoomCleared();
          }
        }
        break;
      }
      case 'combat': {
        this.roomWaveCooldown = Math.max(0, this.roomWaveCooldown - dt);
        if (this.countAliveHostiles() + this.pendingSpawns === 0 && this.roomWaveCooldown <= 0) {
          if (this.waveIndex + 1 < this.roomDef.waves.length) {
            this.waveIndex += 1;
            this.roomWaveCooldown = Math.max(P.temperature.waveCooldownMin, P.temperature.waveCooldownBase - (gameState.temperature / 100) * P.temperature.waveCooldownHeatScale);
            this.spawnRoomWave(this.roomDef, this.waveIndex);
          } else {
            this.onRoomCleared();
          }
        }
        break;
      }
      case 'cleared': {
        this.roomClearTimer -= dt;
        // 祝福光团存在时允许交互（Hades 风格：拾取后才生成出口）
        if (this.boonPickup) {
          this.updateRoomInteractions(dt);
        } else if (this.roomClearTimer <= 0) {
          if (this.roomDef.type === 'extraction') {
            this.extractionEnabled = true;
            if (this.extractZone) this.extractZone.setVisible(true);
            if (this.extractionText) this.extractionText.setText(this.extractionLabel());
            this.extractionIcon?.setVisible(true);
            gameState.roomState = 'choose';
          } else if (this.roomDef.type === 'finalBoss') {
            // 最终 Boss 击败 → 通关撤离开启：搜打撤的最后一环是把成果带出去
            gameState.runComplete = true;
            this.showRoomBanner('通关！撤离点已开启 · 带走你的成果', '#FFD700');
            emit('run', { type: 'complete', kills: gameState.kills, samples: gameState.samples });
            // 终极房就是「隐藏关」：撤离点固定为隐藏撤离（金色 · 稀有样本倍率）。
            // 不能交给 pickExtraction——它按设计（m17949）永不返回 hidden，
            // 于是这里会挑成普通通风橱，隐藏撤离/隐藏关保护两条路都永远走不到。
            this.createExtractionZone('hidden');
            this.extractionEnabled = true;
            gameState.roomState = 'choose';
          } else {
            this.spawnDoors();
            gameState.roomState = 'choose';
          }
        }
        break;
      }
      case 'choose':
        this.updateRoomInteractions(dt);
        break;
      case 'travel': {
        this.travelTimer -= dt;
        if (this.travelTimer <= 0) {
          // 必须先取出目标房间再清理，否则 roomDoorTargets 被清空后取到 undefined
          const next = this.roomDoorTargets[gameState.chosenDoor];
          this.tearDownRoomEntities();
          this.enterRoom(next);
        }
        break;
      }
    }
  }

  private countAliveHostiles(): number {
    return this.enemies.filter((e) => e.view.visible).length + (this.boss?.view.visible ? 1 : 0);
  }

  private spawnRoomWave(room: RoomDef, waveIdx: number): void {
    const cfg = room.waves[waveIdx];
    // 无波次配置时直接返回，交由 updateRoom 判定为已清空（避免 cfg 未定义导致更新循环崩溃）
    if (!cfg) return;
    this.runWaveCounter += 1;
    if (cfg.boss) {
      this.telegraphBossSpawn();
      return;
    }
    const hpScale = (getLayerHpScale(room.layer) + this.runWaveCounter * 0.18) * (cfg.elite ? 2 : 1) * this.nextCombatHpMult;
    const speedBonus = getLayerSpeedScale(room.layer) + (cfg.elite ? 14 : 0);
    const roster = buildComposition(cfg, cfg.count, this.rng.floatFn, P.combat.equivalentSwapChance);
    for (const def of roster) {
      let angle = this.rng.float() * Math.PI * 2;
      let dist = 600 + this.rng.float() * 800;
      let x = this.diamondCx + Math.cos(angle) * dist;
      let y = this.diamondCy + Math.sin(angle) * dist * 0.5;
      // 最佳实践：禁止玩家 400px 内直接刷新，重掷至多 5 次
      for (let t = 0; t < 5 && Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < 400; t += 1) {
        angle = this.rng.float() * Math.PI * 2;
        dist = 600 + this.rng.float() * 800;
        x = this.diamondCx + Math.cos(angle) * dist;
        y = this.diamondCy + Math.sin(angle) * dist * 0.5;
      }
      const pos = this.clampToPlayArea(x, y);
      this.telegraphSpawn(def, pos.x, pos.y, Math.round(def.baseHp * hpScale), def.baseSpeed + speedBonus, cfg.elite ?? false);
    }
    const layerStr = getLayerName(room.layer);
    this.showRoomBanner(`第 ${waveIdx + 1}/${room.waves.length} 波 · ${layerStr}`, '#FDE047');
  }

  /** 敌人生成预告：红色菱形标记 0.7s 后实体化（最佳实践：危险可预判） */
  private telegraphSpawn(def: RoomEnemyDef, x: number, y: number, hp: number, speed: number, isElite = false): void {
    const marker = this.add.rectangle(x, y, 46, 46, 0xff4d6d, 0.55)
      .setAngle(45).setStrokeStyle(3, isElite ? 0xffb020 : 0xff4d6d, 0.95).setBlendMode(Phaser.BlendModes.ADD).setDepth(8);
    this.tweens.add({ targets: marker, alpha: { from: 0.4, to: 0.9 }, scale: { from: 0.8, to: 1.15 }, duration: 350, yoyo: true, repeat: 1 });
    this.telegraphMarkers.push(marker);
    this.pendingSpawns += 1;
    const timer = this.time.delayedCall(700, () => {
      marker.destroy();
      this.telegraphMarkers = this.telegraphMarkers.filter((m) => m !== marker);
      this.spawnEnemy(def.key, x, y, def.kind, hp, speed, this.roomDef.layer, isElite);
      this.pendingSpawns -= 1;
    });
    this.spawnTelegraphs.push(timer);
  }

  private telegraphBossSpawn(): void {
    const pos = this.clampToPlayArea(this.diamondCx, this.diamondCy - 700);
    const marker = this.add.rectangle(pos.x, pos.y, 150, 150, 0xff4d6d, 0.45)
      .setAngle(45).setStrokeStyle(5, 0x9d4edd, 0.95).setBlendMode(Phaser.BlendModes.ADD).setDepth(8);
    this.tweens.add({ targets: marker, alpha: { from: 0.3, to: 0.8 }, scale: { from: 0.7, to: 1.1 }, duration: 450, yoyo: true, repeat: 1 });
    this.telegraphMarkers.push(marker);
    this.pendingSpawns += 1;
    const timer = this.time.delayedCall(900, () => {
      marker.destroy();
      this.telegraphMarkers = this.telegraphMarkers.filter((m) => m !== marker);
      this.pendingSpawns -= 1;
      this.trySpawnBoss();
    });
    this.spawnTelegraphs.push(timer);
  }

  /**
   * 发样本：局内货币的统一入口（2026-10-17 起不再有独立的「券」）。
   * 单独抽出来是因为局内样本是投资系统的燃料——每一笔来源都必须能对账，
   * 不然玩家算不清「我这一局到底赚了多少、够不够买那个」。
   */
  private grantCoupons(amount: number, source: string): void {
    if (amount <= 0) return;
    gameState.coupons += amount;
    this.feedbackPop(this.player.x, this.player.y - 128, 0x67E8F9, 1);
    this.pulseHud('sample');
    this.playSfx('coupon');
  }

  /** 把 gameState 拍成事件/货架逻辑要的只读快照（两个纯函数层共用同一份口径）。 */
  private eventContext(): EventContext {
    return {
      coupons: gameState.coupons,
      charge: gameState.charge,
      chargeCapacity: gameState.chargeCapacity,
      valence: gameState.valence,
      maxValence: gameState.maxValence,
      temperature: gameState.temperature,
      layer: gameState.layer,
      dyeCount: gameState.dyeSlots.filter((s) => s.dyeId).length,
      gearCount: gameState.carriedGear.length,
      boonCount: gameState.equippedBoons.length,
      kills: gameState.kills,
      seen: gameState.seenEvents
    };
  }

  private onRoomCleared(): void {
    this.roomClearTimer = 0.45;
    // 自适应难度：通关越快 → 升温越多（快节奏推高压，慢节奏给缓冲）
    this.roomsCleared += 1;
    const pacingRise = this.applyPacingHeat();
    if (pacingRise > 0) this.pulseHud('temperature');
    this.playSfx('pickup');
    emit('room', { type: 'cleared', roomIndex: gameState.roomIndex, roomType: this.roomDef.type, layer: gameState.layer, pacingRise: Math.round(pacingRise) });
    // 祝福「自修复」：每清完房间恢复HP（数值随强化等级提升）
    if (this.boonHealValencePerRoom > 0) {
      const heal = Math.round(this.boonHealValencePerRoom);
      // 自修复只补当前这颗电子的电荷（不是直接回一整颗电子），保持加成平滑
      restorePlayerCharge(heal);
      this.feedbackPop(this.player.x, this.player.y - 60, 0x5CFFB1, 1);
      this.pulseHud('ehp');
    }
    const layerStr = this.roomDef.type === 'finalBoss' ? '最终决战' : getLayerName(gameState.layer);
    this.showRoomBanner(`${layerStr} · 房间清空 · 出口已解锁`, '#5CFFB1');
    // 精英房：清空即结算样本奖励，并掉落一件装备（搜打撤的「搜」）
    if (this.roomDef.type === 'elite' && this.roomDef.reward) {
      this.applyReward(this.roomDef.reward, '精英房');
      if (this.roomDef.gearDrop) this.spawnGearDrop(this.roomDef.gearDrop, this.player.x + this.rng.between(-160, 160), this.player.y + this.rng.between(-110, 110));
    }
    // 战斗房出样本：同层内越深入给得越多，精英翻倍。
    // 这是局内唯一的稳定样本来源，所以它同时也是「要不要继续往深处推」的经济学依据。
    if (this.roomDef.type === 'combat' || this.roomDef.type === 'elite' || this.roomDef.type === 'boss') {
      this.grantCoupons(
        couponsForRoom(gameState.roomIndex, this.roomDef.type === 'elite'),
        this.roomDef.type === 'elite' ? '精英房' : this.roomDef.type === 'boss' ? 'Boss 房' : '清场'
      );
    }
    // 战斗房/精英房清空后刷新普通祝福光团；Boss 房给「觉醒祝福」（特殊池，见 SPECIAL_BOONS）
    if (this.roomDef.type === 'combat' || this.roomDef.type === 'boss' || this.roomDef.type === 'elite') {
      gameState.roomState = 'cleared';
      this.roomClearTimer = 999; // 阻止 cleared case 提前触发；光团到点后由 spawnPendingBoon 收尾
      this.pendingBoonSpecial = this.roomDef.type === 'boss';
      this.boonSpawn.schedule(this.fxClock(), 400);
    } else {
      gameState.roomState = 'cleared';
    }
  }

  /**
   * 清房祝福到点结算（由 `updateRoom` 用 fxClock tick 触发一次）。
   *
   * Boss 的觉醒池可能已被抽空（每局各一次），空池回退普通祝福；
   * 若普通池也为空，则恢复常规出口计时 —— 不能让 999 把门永久锁死。
   */
  private spawnPendingBoon(): void {
    const special = this.pendingBoonSpecial;
    this.pendingBoonSpecial = false;
    if (gameState.roomState !== 'cleared' || this.boonPickup) return;
    let choices = special
      ? this.rollSpecialChoices(P.boon.specialChoiceCount)
      : this.rollBoonChoices(P.boon.choiceCount);
    // 觉醒标记只可能来自特殊池真的抽到卡；空池时恒为 false。
    const awakened = special && choices.length > 0;
    // 只有觉醒池抽空才回退普通池（这批卡是普通祝福，不沿用觉醒配色/标签）；
    // 普通房已在起点抽过普通池，再抽一次只会白耗随机数。
    if (special && choices.length === 0) choices = this.rollBoonChoices(P.boon.choiceCount);
    if (choices.length === 0) {
      this.roomClearTimer = 0.45;
      return;
    }
    this.spawnBoonPickup(choices, awakened);
  }

  /**
   * 自适应难度：按本房间清空的快慢给温度压力。
   * 快（< par 秒）= 高压，慢（> par ×2）= 低压，形成「推进越快越危险」的节奏曲线。
   * 返回本次实际升温（°），供 onRoomCleared 做玩家可见性披露。
   */
  private applyPacingHeat(): number {
    const rise = pacingHeatRise(this.roomElapsed);
    gameState.temperature = Phaser.Math.Clamp(gameState.temperature + rise, 0, 100);
    this.roomElapsed = 0;
    return rise;
  }

  /**
   * 房间/波次横幅：现在只更新 `UIScene` 左上角的**常驻定位读数**（不是飘字）。
   *
   * 为什么换：世界层文本会跟着镜头缩放、在窄屏上超宽，而且每次都要新建
   * 一个 Text（独立 canvas 纹理）。中央事件横幅也已按用户 2026-10-31 二轮指令删除，
   * 定位/波次改成固定位置的仪表读数——不淡出、不浮动，读起来不再像飘字。
   */
  private showRoomBanner(text: string, color: string): void {
    emit('banner', { text, color });
  }

  /**
   * 摘掉祝福面板的数字键监听。所有把 upgradeSelectionActive 置回 false 的路径
   * 都要调它，否则面板关了、监听还留着（虽然有守卫不误触发，但会一直累积）。
   */
  private removeBoonKeyHandler(): void {
    if (!this.boonKeyHandler) return;
    window.removeEventListener('keydown', this.boonKeyHandler);
    this.boonKeyHandler = null;
  }

  /** Hades 式祝福选择：战斗/ Boss 房清空后弹出 3 选 1（水平横条布局） */
  private showUpgradeSelection(): void {
    this.boonOverlayEpoch += 1;
    this.upgradeSelectionActive = true;
    if (this.upgradeChoices.length === 0) this.upgradeChoices = this.rollBoonChoices(P.boon.choiceCount);

    const overlay = document.getElementById('upgrade-overlay');
    if (!overlay) return;
    // 先睡主循环再建卡：卡片入场是 3 段错峰动画，起始帧最怕被整世界重绘抢走。
    sleepRenderGate();

    // 卡片与标题交给视图（src/ui/upgradePanelView.ts）：节点按 index 复用，每次只 patch
    // 变了的字段；点击卡片与跳过共用一个委托监听，不再逐卡 addEventListener。
    this.upgradeView ??= new UpgradePanelView(overlay, {
      onSelect: (index) => this.selectUpgrade(index),
      onSkip: () => this.closeBoonOverlay()
    });

    // 标题显示学派名（三个祝福取第一个的学派）
    const firstSchool = this.upgradeChoices[0].school;
    const schoolColor = SCHOOL_COLORS[firstSchool];
    // 禁用祝福明码标价（Hades 复盘 P1-10）：祝福池里少了什么玩家是看不见的，只能察觉
    // 「怎么一直没出 X」。状态面板（TAB）里已有完整清单，但那要玩家主动去开；这里在
    // 做抉择的当口直接把名字摆出来 —— 数量恒为 P.boon.runDisabledCount(2) 个，
    // 两个名字排一行不会把副标题撑破。
    const disabledBoons = gameState.disabledBoons.map((id) => getBoonDef(id)?.name ?? id).join('、');
    this.upgradeView.setHeader({
      schoolName: SCHOOL_NAMES[firstSchool],
      schoolIconSvg: iconSvg(resolveIconName(SCHOOL_SYMBOLS[firstSchool]), 24),
      schoolColor: schoolColor.light,
      schoolGlow: schoolColor.glow,
      subtitle: disabledBoons ? `选择一项祝福 · 本局禁用：${disabledBoons}` : '选择一项祝福'
    });

    // 卡片文案按当前手持武器显示（等离子体：近战加挥斩半径 / 远程加光束宽度）
    const weaponType = getWeapon(gameState.currentWeapon).type;
    this.upgradeView.update(this.upgradeChoices.map((boon, i): UpgradeCardView => {
      const school = SCHOOL_COLORS[boon.school];
      const rarityColor = RARITY_COLORS[boon.rarity];
      const equipped = gameState.equippedBoons.find((b) => b.slot === boon.slot);
      const sameId = gameState.equippedBoons.find((b) => b.id === boon.id);
      const slotName = SLOT_NAMES[boon.slot];
      const slotIcon = SLOT_ICONS[boon.slot];

      // 强化预览：同祝福已装备且未满级时，展示强化后的效果数值
      let desc = formatBoonDesc(boon, weaponType);
      // 「替换」提示只给内容，`.card-replace` 外壳由视图提供
      let replaceHtml: string | null = equipped ? `替换 ${slotName}：${equipped.name}` : null;
      if (sameId) {
        if (sameId.level < 2) {
          const nextLevel = sameId.level + 1;
          const nextVal = boonRarityValue(boon, nextLevel);
          desc = formatBoonDesc({ ...boon, rarityScale: { ...boon.rarityScale, [boon.rarity]: nextVal } }, weaponType);
          replaceHtml = `<span style="color:#5CFFB1">强化 ${boon.name} → Lv.${nextLevel + 1}</span>`;
        } else {
          replaceHtml = `<span style="color:#94a3b8">${boon.name} 已满级</span>`;
        }
      }

      return {
        index: i,
        schoolIconSvg: iconSvg(resolveIconName(SCHOOL_SYMBOLS[boon.school]), 32),
        name: boon.name,
        levelTag: sameId ? `Lv.${sameId.level + 1}` : null,
        rarityLabel: RARITY_LABELS[boon.rarity],
        rarityColor,
        desc,
        // 描述里的特殊名词加下划线（悬停/点按展开解释）；linkKeywords 内部先转义再包 span
        descHtml: linkKeywords(desc),
        replaceHtml,
        slotIconSvg: iconSvg(resolveIconName(slotIcon), 20),
        slotName,
        // 满级与本局禁用都在抽卡阶段就排除了，这里没有 per-card 禁用语义
        disabled: false,
        schoolColor: school.light,
        schoolGlow: school.glow
      };
    }));

    overlay.classList.add('show');
    overlay.classList.remove('fade-out');
    // 淡出途中重开：清掉残留的 cr-out-fade，否则门控判「已关」、主循环不休眠。
    clearMotion(overlay);
    // 整棵子树重启。这里原来点名的是 `.event-panel`——但升级遮罩里根本没有这个类，
    // 于是 #upgrade-title 的 cr-rise-in 与 .upgrade-card 的 cr-pop-in 从来没重播过。
    restartStaticAnimations(overlay);
    this.playSfx('panel-open');

    // 数字键 1/2/3 直选、Esc 跳过（PC 端高频操作，此前只能点卡片）
    this.removeBoonKeyHandler();
    this.boonKeyHandler = (ev: KeyboardEvent) => {
      if (!this.upgradeSelectionActive) return;
      if (ev.key === 'Escape') { this.closeBoonOverlay(); return; }
      const index = Number(ev.key) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= this.upgradeChoices.length) return;
      ev.preventDefault();
      this.selectUpgrade(index);
    };
    window.addEventListener('keydown', this.boonKeyHandler);

  }

  /** 关闭祝福选择面板（跳过时调用） */
  private closeBoonOverlay(): void {
    if (!this.upgradeSelectionActive) return;
    this.upgradeSelectionActive = false;
    this.removeBoonKeyHandler();

    this.playSfx('release');
    const overlay = document.getElementById('upgrade-overlay');
    const epoch = this.boonOverlayEpoch;
    const getEl = document.getElementById('upgrade-get');
    if (overlay) {
      overlay.classList.add('fade-out');
      // 等退场动画结束才摘 show：renderGate 在 fade-out 一挂就把循环唤醒，
      // 整世界重建的耗时被仍在淡出的遮罩盖住（用户 m07910「关闭时会卡一下」）。
      // 不再手写 450ms——时长由 CSS 变量与 MOTION.exit 共同决定。
      void playOut(overlay, 'fade').then(() => {
        if (epoch !== this.boonOverlayEpoch) return;
        overlay.classList.remove('show', 'fade-out', 'cr-out-fade');
        // 选中态归位交给视图，不再全局查 DOM
        this.upgradeView?.setSelection(null);
      });
    }
    if (getEl) getEl.className = '';
    this.upgradeChoices = [];
    this.roomClearTimer = 0.1;
    emit('state-changed');
  }

  /** 生成祝福选项：排除已满级（Lv.3）的祝福，避免玩家选到无收益的选项。 */
  private rollBoonChoices(count: number): BoonDef[] {
    const maxed = new Set(gameState.equippedBoons.filter((b) => b.level >= 2).map((b) => b.id));
    for (const id of gameState.disabledBoons) maxed.add(id); // 本局禁用祝福不进卡池
    const picked = pickBoons(count, this.rng.floatFn, maxed);
    return picked.length > 0 ? picked : pickBoons(count);
  }

  /** 抽取觉醒祝福：排除已拥有的，每局各一次。 */
  private rollSpecialChoices(count: number): BoonDef[] {
    return rollSpecialChoices(count, gameState.ownedSpecialBoons, this.rng.floatFn);
  }

  private selectUpgrade(index: number): void {
    if (!this.upgradeSelectionActive || index >= this.upgradeChoices.length) return;
    if (this.upgradeView?.isDisabled(index)) return;
    this.upgradeSelectionActive = false;
    this.removeBoonKeyHandler();
    const boon = this.upgradeChoices[index];
    const school = SCHOOL_COLORS[boon.school];
    this.playSfx('synthesize'); // 语义同 Chemic ga=合成成功
    // 用墙钟而不是 Phaser Clock：选完祝福后 renderGate 会因遮罩仍在而休眠主循环，
    // Phaser 的 delayedCall 靠每帧累加 delta，休眠时永远不触发（用户 m05299「卡住无法关闭」）。
    this.playSfx('upgrade-afterglow'); // 升级余韵：160ms 延迟写在 cue 配置里

    // 重复祝福 → 强化（最多 Lv.3）；新祝福 → 替换同槽位旧祝福
    const existing = gameState.equippedBoons.find((b) => b.id === boon.id);
    let getLabel: string;
    if (existing) {
      if (existing.level < 2) {
        this.revertBoonEffect(boon, existing.level);
        existing.level += 1;
        this.applyBoonEffect(boon, existing.level);
        getLabel = `${boon.name} Lv.${existing.level + 1} 强化!`;
      } else {
        getLabel = `${boon.name} 已满级`;
      }
    } else {
      const replaced = gameState.equippedBoons.find((b) => b.slot === boon.slot);
      // 注意：旧祝福的回退只能在**真正把它换下**的分支里做一次。
      // 原实现在进分支前就无条件回退了一次，后果是三条分支全错：
      //   · 觉醒 / 额外槽位分支——旧祝福仍留在槽内，效果却被扣掉（白丢加成）
      //   · 普通替换分支——连同分支内的那次共回退两遍，效果被多扣一倍
      //     （表现即「失去等离子体后，普攻/特殊攻击范围比正常还小」）
      const isSpecial = SPECIAL_BOONS.some((b) => b.id === boon.id);
      if (isSpecial) {
        // 觉醒祝福：独立槽位互不替换，每局各一次
        gameState.ownedSpecialBoons.push(boon.id);
        gameState.equippedBoons.push({ id: boon.id, name: boon.name, icon: boon.icon, slot: boon.slot, school: boon.school, level: 0 });
        this.applyBoonEffect(boon, 0);
        getLabel = `${boon.name} 觉醒!`;
      } else if (replaced && gameState.extraBoonSlots > 0) {
        // 「祝福槽位 +1」觉醒：新祝福不替换旧祝福，消耗一次额外槽位并存
        gameState.extraBoonSlots -= 1;
        gameState.equippedBoons.push({ id: boon.id, name: boon.name, icon: boon.icon, slot: boon.slot, school: boon.school, level: 0 });
        this.applyBoonEffect(boon, 0);
        getLabel = `${boon.name}（启用额外槽位，余 ${gameState.extraBoonSlots}）`;
      } else {
        if (replaced) {
          const replacedDef = getBoonDef(replaced.id);
          if (replacedDef) this.revertBoonEffect(replacedDef, replaced.level);
        }
        gameState.equippedBoons = gameState.equippedBoons.filter((b) => b.slot !== boon.slot);
        gameState.equippedBoons.push({ id: boon.id, name: boon.name, icon: boon.icon, slot: boon.slot, school: boon.school, level: 0 });
        this.applyBoonEffect(boon, 0);
        getLabel = boon.name;
      }
    }

    // 卡片选择动画（selected/not-selected 由视图按 index 施加）
    this.upgradeView?.setSelection(index);

    // 显示获得提示
    const getEl = document.getElementById('upgrade-get');
    if (getEl) {
      getEl.style.setProperty('--get-color', school.light);
      getEl.innerHTML = iconSvg(resolveIconName(boon.icon), 24);
      getEl.append(document.createTextNode(` ${getLabel}`));
      getEl.className = 'show';
    }

    this.playSfx('click-panel');

    // Phaser 侧特效
    const flash = this.ephemeralFx(this.add.circle(this.diamondCx, this.diamondCy, 60, school.primary, 0.5)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(220), 500 + 200);
    this.tweens.add({ targets: flash, scale: { from: 0.3, to: 5 }, alpha: 0, duration: 500, onComplete: () => flash.destroy() });

    // 淡出面板：与卡片选中动画**并行**。
    // 原实现先等 MOTION.page(420ms) 再淡出 MOTION.exit(180ms)，半秒里屏幕上什么都不发生，
    // 读起来就是「点完卡之后先愣一下」（用户 m07910「关闭时会卡一下」）。
    // 遮罩一开始淡出 renderGate 就唤醒主循环，整世界重建的那一帧被仍在淡出的遮罩盖住。
    const epoch = this.boonOverlayEpoch;
    const overlay = document.getElementById('upgrade-overlay');
    if (overlay) {
      overlay.classList.add('fade-out');
      void playOut(overlay, 'fade').then(() => {
        if (epoch !== this.boonOverlayEpoch) return;
        overlay.classList.remove('show', 'fade-out', 'cr-out-fade');
        this.upgradeView?.setSelection(null);
      });
    }
    this.upgradeChoices = [];
    this.roomClearTimer = 0.1;
    emit('state-changed');
    // 获得提示比遮罩活得久一点，玩家才读得到「XX 强化!」。
    // 必须用墙钟：遮罩收起前主循环还睡着，Phaser 的 delayedCall 不会走。
    window.setTimeout(() => {
      if (epoch !== this.boonOverlayEpoch) return;
      if (getEl) getEl.className = '';
    }, MOTION.toast);
  }

  /** 是否装备了指定祝福。 */
  private hasBoon(id: string): boolean {
    return gameState.equippedBoons.some((b) => b.id === id);
  }

  /** 指定祝福在强化等级下的生效数值（未装备返回 0）。 */
  private boonValue(id: string): number {
    if (!this.hasBoon(id)) return 0;
    const def = getBoonDef(id);
    if (!def) return 0;
    return boonRarityValue(def, this.getBoonLevel(id));
  }

  /** 祝福强化等级（0-2）。 */
  private getBoonLevel(id: string): number {
    return gameState.equippedBoons.find((b) => b.id === id)?.level ?? 0;
  }


  /** 重置所有祝福状态字段（新局/重生时调用）。 */
  private resetBoonState(): void {
    this.boonExtraElectronOxidize = 0;
    this.boonOverloadPressure = 0;
    this.boonExtraElectronReduce = 0;
    this.boonCritBonus = 0;
    this.boonHealValencePerRoom = 0;
    this.boonCdReduction = 0;
    this.boonMoveSpeedBonus = 0;
    this.boonFissionCount = 0;
    this.boonChainCount = 0;
    this.boonSpecialElectronMult = 1;
    this.boonAoeMult = 1;
    this.boonSpecialAoeMult = 1;
    this.boonDetonateCount = 0;
    this.boonGlassCannonPenalty = 0;
    this.boonIgniteDuration = 0;
    this.boonAcidDuration = 0;
    this.boonCorrodeDps = 0;
    this.boonPlasmaBonus = 0;
    this.boonMistDps = 0;
    this.boonHeatReduction = 0;
    this.boonShieldHeal = 0;
    this.boonLatticeBonus = 0;
    this.boonDashShield = 0;
    this.boonCritChanceVal = 0;
    this.boonEchoMult = 1;
    // 遗物效果重置
    this.relicHealOnKill = 0;
    this.relicAtkSpeedBonus = 0;
    this.relicCdReduction = 0;
    this.relicMaxShield = 0;
    this.relicMoveSpeedBonus = 0;
    this.relicOxidizeBonus = 0;
    this.relicReduceBonus = 0;
    this.relicCritChance = 0;
    this.relicThornsChance = 0;
    this.relicThornsReflectPct = 0;
    this.relicThornsPools.clear();
    this.relicMaxValence = 0;
    this.relicMaxElectron = 0;
    this.relicBagCapacity = 0;
    // 护盾收益递减窗口按来源记录，新局（或重置祝福状态）时清空，避免跨局/跨选择串窗
    this.lastShieldGainBySource.clear();
  }

  /**
   * 护盾上限（连续电荷点数）。旧版按整颗电子换算并保底 1 颗，抹平了
   * cap/gain/refresh/稀有度的差异；现在直接返回点数，由 shield.ts 统一算法。
   */
  private shieldCap(): number {
    return computeShieldCap(P.shield.baseMax, this.gearMaxShield, this.relicMaxShield, this.electronState.shieldBonusPct);
  }
  /** 当前护盾上限点数（HUD 归一化用；与内部结算同源）。 */
  public get shieldCapPoints(): number {
    return this.shieldCap();
  }
  /** 各来源上次获得护盾的时间（毫秒）：同源 refresh 窗口内再次 gain 收益减半。 */
  private lastShieldGainBySource = new Map<string, number>();
  /** 护盾获取（点数）：上限约束 + 1.2s 窗口内**同源**重复获取收益减半（反「一直冲刺无敌」）。 */
  private gainShield(amount: number, source: string): void {
    const now = this.time.now;
    const last = this.lastShieldGainBySource.get(source) ?? -Infinity;
    const halved = now - last < P.shield.refreshWindowSec * 1000;
    this.lastShieldGainBySource.set(source, now);
    gameState.shieldCharge = applyShieldGain(gameState.shieldCharge, this.shieldCap(), amount, halved);
    this.feedbackPop(this.player.x, this.player.y - 62, 0x34D399, 1);
    this.pulseHud('shield');
    // 护盾获得：长音有记忆点，与"护盾破裂/受伤"的短促音区分
    this.playSfx('shield');
  }
  /** 护盾自然衰减（点/秒）：不获取即流失，与帧率解耦；上限下降后同样立即夹紧。 */
  private decayShield(dt: number): void {
    if (gameState.shieldCharge > 0) gameState.shieldCharge = applyShieldDecay(gameState.shieldCharge, dt);
    gameState.shieldCharge = clampShieldToCap(gameState.shieldCharge, this.shieldCap());
  }

  /** 冲刺冷却 = §4.3 负载倍率 × 装备(靴子)冷却缩减。 */
  private dashCooldownSeconds(): number {
    return P.dash.cooldownSec * loadDashCdMult(gameState.samples, gameState.bagCapacity) * (1 - this.gearCdReduction);
  }

  /**
   * 电子压制加成（本作伤害模型的统一转译）：
   * 游戏以「电子」为单位造成伤害，纯粹的 HP 伤害%几乎无效，
   * 因此所有百分比加成（氧化态/装备/武器形态/等级）统一转译为——
   * 每次氧化命中按 (倍率-1) 额外夺取电子、还原命中额外注入电子
   * （≥1 保底，小数部分按概率掷出），让「伤害越高 → 拆电子越快」真实成立。
   */
  private electronPressureBonus(mode: 'oxidized' | 'reduced'): number {
    const w = this.weaponMods;
    // 2.2 软上限只作用于「伤害/电子态倍率」折算出的压制压力（v0.2.2：+N 颗不再线性爆炸）；
    // 过载打击（overloadPressure）绕过这个 cap，但仍与 electronMult 相乘、并同样受单次 8 颗请求上限约束
    const clampPressure = (value: number): number => Math.min(GameScene.MAX_PRESSURE_BONUS, value);
    const evolutionLevels = Object.values(gameState.dyeEvolution ?? {}).reduce((sum, v) => sum + v, 0);
    const mult = this.electronState.damageMult * this.evolutionStats.damageMult * this.gearDamageMult * w.damageMult
      * (1 + evolutionLevels * 0.01)
      * (1 + this.runDamageBonus)          // 事件给的本局加成（如「以身试药」）
      * this.reactionDamageMult()
      * (mode === 'oxidized' ? w.oxidizeMult : w.reduceMult);
    return clampPressure(Math.max(0, mult - 1));
  }

  /**
   * 电子压制结算：夺取（负向 delta）或注入（正向）n 颗，≥1 保底 + 小数概率。
   * @param overloadPressure 过载打击的额外压制量：绕过 MAX_PRESSURE_BONUS（2.2）cap，
   * 但同样与 `electronMult` 相乘，并受 MAX_ELECTRON_REQUEST（单次 8 颗）上限约束。
   */
  private applyElectronPressure(
    orbit: OrbitState,
    mode: 'oxidized' | 'reduced',
    onElectron: () => void,
    onInertify?: () => void,
    overloadPressure = 0
  ): void {
    // v0.2.2：软上限——单次交互最多请求 8 颗（此前叠满增益可到 15+，直接瞬杀多层怪）
    let pressure = Math.min(GameScene.MAX_ELECTRON_REQUEST, (this.electronPressureBonus(mode) + overloadPressure) * this.electronMult);
    while (pressure >= 1) {
      pressure -= 1;
      if (mode === 'oxidized') {
        if (orbit.count <= 0) return;
        annihilatePair(orbit);
        this.gainReactionLayers(1);
        onElectron();
      } else {
        // 秒杀防护（v0.2.2）：距容量 ≤1 时注入只造成「饱和吸收」（过量试剂），
        // 不计数、不惰化——高电子数怪不再被还原攻击单点秒杀
        if (orbit.count >= orbit.capacity - 1) {
          onElectron();
          return;
        }
        const result = captureElectron(orbit);
        onElectron();
        if (result.inertified && onInertify) {
          onInertify();
          return;
        }
      }
    }
    // 不按 orbit.count 短路：保住同一 seed 下 RNG 序列与旧实现（pressure > 0 && float() < pressure）一致；
    // 空轨道掷中后由内层 guard 早退。
    if (rollPressureFraction(pressure, this.rng.floatFn)) {
      if (mode === 'oxidized') {
        if (orbit.count <= 0) return;
        annihilatePair(orbit);
        this.gainReactionLayers(1);
        onElectron();
      } else {
        // 秒杀防护（同上）：饱和吸收不惰化
        if (orbit.count >= orbit.capacity - 1) {
          onElectron();
          return;
        }
        const result = captureElectron(orbit);
        onElectron();
        if (result.inertified && onInertify) onInertify();
      }
    }
  }

  /**
   * 应用穿戴中的装备（搜打撤的「带」）：护甲换生存、核心换输出、背包换容量、靴子换机动。
   *
   * 派生值（背包/电荷上限）用开局快照重算，而不是在当前值上累加——
   * 局内换装因此可以反复发生而不会叠加。`refillCharge` 只在开局为 true
   * （保持出击回满的原语义）；换装时电荷只按新上限夹紧，不回满。
   */
  private applyGearEffects(refillCharge = false): void {
    const eff = aggregateGearEffects(wornGearIds(gameState.wornGear));
    this.gearDamageMult = eff.damageMult;
    this.gearSampleMult = eff.sampleMult;
    this.gearMoveSpeedPct = eff.moveSpeedPct;
    this.gearCdReduction = eff.dashCdReduce;
    this.gearMaxShield = eff.maxShield;
    gameState.bagCapacity = this.gearBaseBagCapacity + eff.bagCapacity;
    // 取舍：装备/进化的「最大生命」加值作用于**单电子电荷**（chargeCapacity）而非电子颗数。
    // 理由：电子颗数是整数、颗粒度极大（+20 点生命直接变 +1 颗电子会让小加成消失），
    // 电荷是连续值，能把 hpMult 这类百分比倍率平滑保留。算式见 computeChargeCapacity。
    gameState.chargeCapacity = computeChargeCapacity(this.gearBaseChargeCapacity, eff.maxEhp, this.evolutionStats.hpMult);
    gameState.charge = refillCharge
      ? gameState.chargeCapacity
      : Math.min(gameState.charge, gameState.chargeCapacity);
    // 装备/遗物只加上限、不即时补盾；上限可能变化，当前盾按新上限夹紧即可。
    gameState.shieldCharge = clampShieldToCap(gameState.shieldCharge, this.shieldCap());
  }

  /**
   * 祝福/事件给予的「单电子电荷上限」永久增量：同步记入基准快照，
   * 这样局内换装重算时不会被抹掉。当前电荷由调用方按同一增量夹紧。
   */
  private adjustChargeCapacity(delta: number): void {
    this.gearBaseChargeCapacity = Math.max(1, this.gearBaseChargeCapacity + delta);
    const eff = aggregateGearEffects(wornGearIds(gameState.wornGear));
    gameState.chargeCapacity = computeChargeCapacity(
      this.gearBaseChargeCapacity,
      eff.maxEhp,
      this.evolutionStats.hpMult
    );
  }

  /** 局内拾取/奖励得到的装备：source=loot，撤离入库、死亡丢失。 */
  private makeLootGear(id: string): RunGearItem {
    return { id, source: 'loot' };
  }

  /** 换装成功后重算属性并重建面板（面板 DOM 与实战数值保持同源）。 */
  private refreshWornGear(notice?: string): void {
    this.applyGearEffects();
    this.buildStatusPanel();
    if (notice) this.statusView?.setDetail(notice);
  }

  /** 根据激活的遗物（单个），累积效果到状态字段。 */
  private applyRelicEffects(): void {
    // 多槽激活（本次改造）：逐个应用所有激活遗物，而不是只取第一个
    const activeDefs = getActiveRelicDefs();
    for (const def of activeDefs) {
      this.applySingleRelicEffect(def.id, getRelicLevel(def.id));
    }
    // 套装联动：凑齐组合后的额外效果，同样走 applySingleRelicEffect 的分发
    for (const set of activeRelicSets(profileState.activeRelicIds)) {
      this.applySetEffect(set.effect);
    }
    // 应用护盾上限：遗物只加上限、不即时补盾；上限变化后当前盾夹紧
    gameState.shieldCharge = clampShieldToCap(gameState.shieldCharge, this.shieldCap());
    // 应用价电子上限（+n，叠在基础 1 上；撤离充能/水池/商人按此上限恢复）
    if (this.relicMaxValence > 0) {
      gameState.maxValence += this.relicMaxValence;
    }
    if (this.relicMaxElectron > 0) {
      gameState.maxFreeElectrons += this.relicMaxElectron;
    }
    if (this.relicBagCapacity > 0) {
      gameState.bagCapacity += this.relicBagCapacity;
    }
  }

  /**
   * 套装联动效果的分发。
   * 与单遗物分开是为了让「联动」在代码里也是一等公民——
   * 它不该混在遗物种类的 switch 里，否则加套装就要改遗物的分发表。
   */
  private applySetEffect(effect: { type: string; value: number }): void {
    switch (effect.type) {
      // 原电池：双态都加成，不再被迫在氧化/还原之间站队
      case 'dual_state_bonus': this.relicOxidizeBonus += effect.value; this.relicReduceBonus += effect.value; break;
      // 催化循环：冷却与攻速同时再进一步，形成高频循环
      case 'cycle_bonus': this.relicCdReduction += effect.value; this.relicAtkSpeedBonus += effect.value; break;
      // 惰性护壁：反弹必定触发，且反弹伤害 +50%（文案：反弹必定触发且伤害 +50%）
      case 'wall_bonus':
        this.relicThornsChance = 100;
        this.relicThornsReflectPct = Math.round(this.relicThornsReflectPct * P.relic.thornsSetBonusMult);
        break;
      // 临界反应堆：资源扩容换爆发
      case 'reactor_bonus': this.relicCritChance += effect.value; break;
    }
  }

  private applySingleRelicEffect(relicId: string, level: number): void {
    const def = relicDefs.find((r) => r.id === relicId);
    if (!def) return;
    const effect = def.tiers[Math.min(level, 2)];
    switch (effect.type) {
      case 'heal_on_kill': this.relicHealOnKill += effect.value; break;
      case 'atk_speed': this.relicAtkSpeedBonus += effect.value; break;
      case 'cd_reduction': this.relicCdReduction += effect.value; break;
      case 'max_shield': this.relicMaxShield += effect.value; break;
      case 'move_speed': this.relicMoveSpeedBonus += effect.value; break;
      case 'oxidize_bonus': this.relicOxidizeBonus += effect.value; break;
      case 'reduce_bonus': this.relicReduceBonus += effect.value; break;
      case 'crit_chance': this.relicCritChance += effect.value; break;
      case 'thorns':
        // 2026-12-12 按文案补实现：概率 × 反弹比例 都来自遗物档位（30%/50%、45%/75%、60%/100%）
        this.relicThornsChance += effect.value;
        this.relicThornsReflectPct += effect.reflectPct ?? 0;
        break;
      case 'max_valence': this.relicMaxValence += effect.value; break;
      // 活化电极：自由电子上限
      case 'max_electron': this.relicMaxElectron += effect.value; break;
      // 隔膜电解槽：背包容量（负载更轻）
      case 'bag_capacity': this.relicBagCapacity += effect.value; break;
    }
  }

  /** 根据染色槽中装备的染料，累积加成到 boon state。 */
  private applyDyeSlotEffects(): void {
    const { dyeSlots } = gameState;
    for (let i = 0; i < dyeSlots.length; i++) {
      const slot = dyeSlots[i];
      if (!slot.dyeId) continue;
      const dye = getDye(slot.dyeId);
      if (!dye) continue;
      const mult = DYE_SLOT_MULTIPLIERS[i] ?? P.dye.slotMultipliers[P.dye.slotMultipliers.length - 1];
      this.applyDyeEffect(dye.effectType, dye.effectValue * mult);
      // 混色染料携带的第二条效果（主/副色各贡献一份）
      if (dye.secondEffect) this.applyDyeEffect(dye.secondEffect.type, dye.secondEffect.value * mult);
    }
  }

  /** 把单条染料效果按数值累加到对应状态字段。 */
  private applyDyeEffect(type: DyeEffectType, amount: number): void {
    switch (type) {
      case 'electron_ox':
        this.boonExtraElectronOxidize += amount;
        break;
      case 'electron_re':
        this.boonExtraElectronReduce += amount;
        break;
      case 'speed':
        this.boonMoveSpeedBonus += amount;
        break;
      case 'dot':
        this.boonIgniteDuration += amount;
        break;
      case 'cd':
        this.boonCdReduction += amount;
        break;
      case 'crit_bonus':
        this.boonCritBonus += amount;
        break;
      case 'armor_break':
        this.boonExtraElectronOxidize += amount;
        break;
      case 'aoe':
        this.boonAoeMult += amount;
        break;
      case 'temp':
        this.boonHeatReduction += amount;
        break;
    }
  }

  /**
   * 对敌人施加电子 DOT 效果：每隔 intervalMs 执行一次 callback（夺取电子）。
   * 持续 duration 秒。
   */
  private applyDotEffect(target: RuntimeEnemy, duration: number, intervalMs: number, callback: (t: RuntimeEnemy) => void, fxColor = 0xff6b35): void {
    // 描述为「{n} 秒内每秒夺取 1 颗」→ 共结算 n 次（首个 tick 在 1 个间隔之后）
    const ticks = Math.max(1, Math.round((duration * 1000) / intervalMs));
    // DoT 视觉状态（用户 2026-10-25：点燃/酸蚀要有明显视觉反馈）：
    // 存续期内 updateEnemies 每帧发上升粒子 + 命中瞬间一发声光环
    target.dotFxUntil = this.time.now + duration * 1000 + 200;
    target.dotFxColor = fxColor;
    this.fx.ring(target.view.x, target.view.y, target.view.displayWidth * 0.4, target.view.displayWidth * 0.75, fxColor, 0.8);
    this.time.addEvent({
      delay: intervalMs,
      repeat: ticks - 1,
      callback: () => {
        if (!target.view.visible || !target.orbit || target.orbit.count <= 0) return;
        callback(target);
      }
    });
  }

  /**
   * 应用祝福效果到 gameState 和内部状态字段。
   * @param level 强化等级（0-2）
   * @param sign  1=应用，-1=回退（强化前先回退旧等级，保证净增量为新等级-旧等级）
   */
  private applyBoonEffect(boon: BoonDef, level = 0, sign = 1): void {
    const v = boonRarityValue(boon, level);
    switch (boon.id) {
      // ===== 觉醒祝福（Boss 后 · 独立槽位）=====
      case 'sp-vitality':
        // 觉醒「生命」按「单电子电荷」加成，理由同 applyGearEffects：整数电子颗粒度太粗
        this.adjustChargeCapacity(sign * 20);
        gameState.charge = Math.min(gameState.chargeCapacity, gameState.charge + sign * 20);
        break;
      case 'sp-awaken':
        gameState.extraBoonSlots += sign;
        break;
      case 'sp-capacity':
        gameState.maxFreeElectrons = Math.min(7, gameState.maxFreeElectrons + sign * 2);
        break;
      case 'sp-might':
        this.reactionMilestoneBonus += sign * 0.15;
        break;
      case 'sp-swift':
        this.boonMoveSpeedBonus += sign * 10;
        break;
      // ===== 氢·爆裂 (H) =====
      case 'h-atk-overload':
        this.boonOverloadPressure += sign * v * GameScene.ELECTRON_TO_PRESSURE;
        break;
      case 'h-atk-chain':
        this.boonChainCount += sign * v;
        break;
      case 'h-sp-fission':
        this.boonFissionCount += sign * v;
        break;
      case 'h-sp-nuke':
        // 基准倍率 1，强化即叠加超出部分
        this.boonSpecialElectronMult += sign * (v - 1);
        break;
      case 'h-dash-detonate':
        this.boonDetonateCount += sign * v;
        break;
      case 'h-pass-glass':
        // 文案承诺「氧化夺取 +{n} 颗电子」，必须给**整颗**：按 v 累加（epic=1 / mythic=2），
        // 消费点 Math.floor((boonExtraElectronOxidize + …) * electronMult) 才能真的多夺取 v 颗。
        // 旧实现 ×ELECTRON_TO_PRESSURE(0.35) 会被 floor 成 0，单卡不生效（2026-12-19 对齐文案修复）。
        this.boonExtraElectronOxidize += sign * v;
        this.boonGlassCannonPenalty += sign;
        break;
      // ===== 氧·氧化 (O) =====
      case 'o-atk-ignite':
        this.boonIgniteDuration += sign * v;
        break;
      case 'o-atk-acid':
        this.boonAcidDuration += sign * v;
        break;
      case 'o-sp-corrode':
        this.boonCorrodeDps += sign * v;
        break;
      case 'o-sp-plasma':
        this.boonPlasmaBonus += sign * v;
        // 「特殊攻击范围 +50%」——固定 +50%，与强化等级无关
        // 等离子体「特殊攻击范围 +50%」：只作用于特殊攻击
        this.boonSpecialAoeMult += sign * 0.5;
        break;
      case 'o-dash-mist':
        this.boonMistDps += sign * v;
        break;
      case 'o-pass-temp':
        this.boonHeatReduction += sign * v;
        break;
      // ===== 碳·结构 (C) =====
      case 'c-atk-shield':
        this.boonShieldHeal += sign * v;
        break;
      case 'c-atk-lattice':
        this.boonLatticeBonus += sign * v;
        break;
      case 'c-sp-wall':
        // 护盾墙的时长由 boonValue('c-sp-wall') 在施放处直接读取，这里不需要累计状态
        break;
      // 用花括号包住 case 体：里面的 const 属于本 case 的块级作用域，
      // 否则 switch 整个 body 共享一个词法作用域，同名 const 在别的 case
      // 里再声明一次就会编译报错。
      case 'c-sp-fortify': {
        // 纯电子体系下「价电子上限 +1」本身就是生命上限 +1 颗电子，不必再折算 HP。
        // 但必须保持增量式（sign*v），不能整值覆盖，否则会清空装备/进化/事件给的电荷加成
        // （T14 复盘记录过的同类缺陷）。valence 仍保留下限 1 的钳制。
        gameState.maxValence += sign * v;
        gameState.valence = Math.max(1, gameState.valence + sign * v);
        break;
      }
      case 'c-dash-barrier':
        this.boonDashShield += sign * v;
        break;
      case 'c-pass-heal':
        this.boonHealValencePerRoom += sign * v;
        break;
      // ===== 催化剂 (cat) =====
      case 'cat-atk-speed':
        this.boonCdReduction += sign * v;
        break;
      case 'cat-atk-crit':
        this.boonCritChanceVal += sign * (v / 100);
        this.boonCritBonus += sign;
        break;
      case 'cat-sp-homing':
        break;
      case 'cat-sp-multi':
        break;
      case 'cat-dash-echo':
        // 基准倍率 1，强化即叠加超出部分
        this.boonEchoMult += sign * (v - 1);
        break;
      case 'cat-pass-movespeed':
        this.boonMoveSpeedBonus += sign * v;
        break;
    }
  }

  /** 回退指定等级的祝福效果（强化前调用，与 applyBoonEffect 严格对称）。 */
  private revertBoonEffect(boon: BoonDef, level: number): void {
    if (boon.id.startsWith('sp-')) {
      this.applyBoonEffect(boon, level, -1);
      return;
    }
    this.applyBoonEffect(boon, level, -1);
  }

  /**
   * 从敌人轨道直接夺取 count 颗电子。
   * 裂变冲击 / 等离子体 / 核聚变 / 毒雾·酸池 的公共出口。
   */
  private stealElectrons(target: RuntimeEnemy, count: number, color = '#FF5C7A'): void {
    if (!target.orbit || target.dead || !target.view.visible) return;
    const n = Math.floor(count);
    // 失控取消：对高储备目标单发夺取超限 → 整击取消（卫戍协议「取消而非截断」）
    if (isRunawayCancel(n, target.orbit.count, target.orbit.capacity, {
      threshold: P.combat.runawayCancelThreshold,
      fullRatio: P.combat.runawayFullRatio
    })) {
      this.feedbackPop(target.view.x, target.view.y - 70, 0xFF4D6D, 2);
      this.pulseHud('danger');
      this.playSfx('deny');
      emit('reaction', { type: 'runaway' });
      return;
    }
    let stolen = 0;
    for (let i = 0; i < n && target.orbit.count > 0; i++) {
      annihilatePair(target.orbit);
      stolen += 1;
      this.feedbackElectron(target.view.x + (i + 1) * 12, target.view.y - 56, -1, this.cssHex(color));
    }
    this.gainReactionLayers(stolen);
    if (target.orbit.count <= 0) this.breakLayerOrKill(target);
  }

  /**
   * 特殊攻击命中结算：裂变冲击（范围夺取）、核聚变（本次夺取倍率）、等离子体（命中额外夺取）。
   * 由激光与旋风斩在命中敌人时调用。
   */
  private onSpecialHit(target: RuntimeEnemy, x: number, y: number): void {
    // 裂变冲击：以命中点为中心，对范围内敌人各夺取 n 颗电子
    if (this.boonFissionCount > 0) {
      const radius = FISSION_RADIUS * this.boonSpecialAoeMult;
      for (const enemy of this.enemies) {
        if (!enemy.view.visible || !enemy.orbit || !enemy.enteredCombat) continue;
        const d = Phaser.Math.Distance.Between(x, y, enemy.view.x, enemy.view.y);
        if (d > radius + enemy.view.displayWidth / 2) continue;
        this.stealElectrons(enemy, this.boonFissionCount * this.boonSpecialElectronMult, '#FF5C7A');
      }
      // 核聚变爆发：原为半径 = 夺取范围的描边圆环（缩小到 1.05），
      // 换成碎片——半径信息由碎片的**散布距离**承担（size 直接取 radius*2）。
      this.shatterAt(x, y, 0xff5c7a, 20, { size: radius * 2, life: 0.45, speed: 2.6, up: 0.4 });
    }
    // 核聚变：特殊攻击夺取电子数 ×n —— 以额外夺取的形式补齐基准 1 颗之外的差额
    const nukeExtra = Math.floor(this.boonSpecialElectronMult) - 1;
    if (nukeExtra > 0) this.stealElectrons(target, nukeExtra, '#FF6B35');
    // 等离子体：命中额外夺取 n 颗电子
    if (this.boonPlasmaBonus > 0) {
      this.stealElectrons(target, this.boonPlasmaBonus * this.boonSpecialElectronMult, '#67E8F9');
    }
  }

  private spawnDoors(): void {
    const targets = generateRoomDoors(this.roomDef);
    this.roomDoorTargets = targets;
    gameState.doorChoices = targets.map((t) => t.type);
    const n = targets.length;
    const baseY = this.diamondCy - 860;
    targets.forEach((target, i) => {
      const pos = this.clampToPlayArea(this.diamondCx + (i - (n - 1) / 2) * 330, baseY, 0.82);
      const theme = ROOM_THEMES[target.type];
      const station = createStation(this, {
        x: pos.x,
        y: pos.y,
        title: theme.banner,
        color: theme.boundary,
        shape: 'gate',
        width: 132,
        height: 188,
        iconSize: ROOM_ICON_SIZE * 0.7,
        // 门必须能走进去：它不是障碍，是通道。
        blocking: false,
        // 房型图标是自带配色的角色级 SVG（2026-11-29 第三轮：五阶明暗梯度），
        // 因此**不染色、不 ADD**：ADD 会把暗面压成透明、把所有面拉成同一个亮度，
        // 五阶明暗梯度一到门上就糊成「一片发光的单色」——这正是用户说的
        // 「颜色太单调，不像主角有深浅明暗变化」。玩家/敌人也是 NORMAL 直出。
        // 颜色正确性仍由 roomThemeIcons 测试锁定（SVG 主轮廓 == boundary）。
        customIcon: (scene, ix, iy, size) => scene.add.image(ix, iy, theme.icon)
          .setDisplaySize(size, size)
          .setAlpha(1),
      }, this.fxKit?.motif ?? null);
      this.roomProps.push(...station.objects);
      this.registerStation(station);
      this.roomDoors.push({ x: pos.x, y: pos.y, target, station });
    });
  }

  private updateRoomInteractions(_dt: number): void {
    const interactPressed = Phaser.Input.Keyboard.JustDown(this.interactKey) || mobileInput.interactQueued;
    // 祝福光团拾取
    if (this.boonPickup) {
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.boonPickup.glow.x, this.boonPickup.glow.y) < 150;
      this.boonPickup.label.setAlpha(near ? 1 : 0);
      if (near && interactPressed) {
        resetQueuedActions();
        this.collectBoonPickup();
        return;
      }
    }
    for (let i = 0; i < this.roomDoors.length; i += 1) {
      const door = this.roomDoors[i];
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, door.x, door.y) < 180;
      if (near && interactPressed) {
        resetQueuedActions();
        gameState.chosenDoor = i;
        gameState.roomState = 'travel';
        this.travelTimer = 0.35;
        this.cameras.main.fadeOut(300, 10, 14, 26);
        this.playSfx('weapon-swap');
        return;
      }
    }
    if (this.chest && !this.chest.opened) {
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.chest.station.x, this.chest.station.y) < 150;
      if (near && interactPressed) {
        resetQueuedActions();
        this.openChest();
        return;
      }
    }
    if (this.merchant) {
      // 货架：4 个独立可交互展台，走到跟前才亮起来，按 E 买这一格
      for (const stand of this.merchant.stands) {
        if (stand.bought) continue;
        const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, stand.station.x, stand.station.y) < 130;
        if (near && interactPressed) {
          resetQueuedActions();
          this.buyShopSlot(stand);
          return;
        }
      }
      // 投资台：与货架同用 E，但作用完全相反（花样本换跨局进度而非战力）
      const inv = this.merchant.investStand;
      if (inv) {
        const nearInv = Phaser.Math.Distance.Between(this.player.x, this.player.y, inv.station.x, inv.station.y) < 130;
        if (nearInv && interactPressed) {
          resetQueuedActions();
          this.investCoupons(inv.station.x, inv.station.y, false);
          return;
        }
      }
    }
    if (this.instrument && !this.instrument.used) {
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.instrument.view.x, this.instrument.view.y) < 150;
      if (near && interactPressed) {
        resetQueuedActions();
        this.useInstrument();
      }
    }
    if (this.eventTerminal && !this.eventTerminal.used) {
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.eventTerminal.view.x, this.eventTerminal.view.y) < 150;
      if (near && interactPressed) {
        resetQueuedActions();
        this.openEventOverlay();
      }
    }
    for (const station of this.dyeStations) {
      const near = Phaser.Math.Distance.Between(this.player.x, this.player.y, station.x, station.y) < 150;
      if (near && interactPressed) {
        resetQueuedActions();
        this.absorbDye(station.dyeId);
        return;
      }
    }
    // 世界标签统一在这里决定（用户 2026-11-28：只留名称）：
    // 整张地图同时只显示最近的一个站名。若逐个装置独立 setNear，商店四个货架
    // 间距只有 132px、19px 名称宽 130px+，同时点亮会叠成一团；只留最近一个，
    // 既消除叠字，也把"靠近才知道这是什么"的节奏统一成一条规则。
    let nearest: StationView | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const station of this.roomStations) {
      const dist = Phaser.Math.Distance.Between(this.player.x, this.player.y, station.x, station.y);
      if (dist < 190 && dist < nearestDist) {
        nearestDist = dist;
        nearest = station;
      }
    }
    for (const station of this.roomStations) station.setNear(station === nearest);
  }

  /**
   * 装置接入 2.5D：登记遮挡排序表，并按底座足迹注册静态碰撞体。
   *
   * 碰撞体加进 `terrainObstacles`（地形棱柱组）——那条碰撞器在 create() 里就挂好了，
   * 运行期往组里加成员会自动生效；换房时随 roomProps 一起销毁，组会自己摘除。
   */
  private registerStation(station: StationView): void {
    this.roomStations.push(station);
    const foot = station.obstacle;
    if (!foot || !this.terrainObstacles) return;
    const body = this.terrainObstacles.create(foot.x, foot.y, 'biome-tloor');
    body.setVisible(false);
    body.setDisplaySize(foot.width, foot.height);
    body.refreshBody();
    this.roomProps.push(body);
    // 同时挂进 station.objects：吸收染料后装置是**单独**被销毁的（不走
    // tearDownRoomEntities），碰撞体若只挂在 roomProps 里，换房前会留下一块
    // 看不见的墙——玩家吸收完染料却撞在空气上。
    station.objects.push(body);
  }

  /**
   * 染料房（设计文档 §10.4）：
   * - 副槽/底槽有空位 → 染缸，摆放 3 个染料罐供 3 选 1
   * - 两槽已满 → 调色盘，把主槽 + 副槽混色写入底槽
   */
  private spawnDyeRoom(): void {
    const offer = this.roomDef.dye;
    if (!offer || offer.choices.length === 0) return;
    // 进化系统：染色房 = 获得染料 → 喂养进化（colorist 式：染料喂养载体，属性随等级线性成长）
    const n = offer.choices.length;
    const baseY = this.diamondCy - 420;
    offer.choices.forEach((dyeId, i) => {
      const dye = getDye(dyeId);
      if (!dye) return;
      const hex = parseInt(dye.color.replace('#', ''), 16);
      const pos = this.clampToPlayArea(this.diamondCx + (i - (n - 1) / 2) * 340, baseY);
      // 染料罐：圆形台座 + 装置图标（液体面），颜色跟染料走，骨架与终端/仪器一致。
      const station = createStation(this, {
        x: pos.x, y: pos.y, shape: 'circle', color: hex,
        title: dye.name,
        width: 84, height: 84, iconSize: 34,
        customIcon: (scene, x, y, size, color) => {
          const g = scene.add.graphics().setDepth(7);
          g.fillStyle(color, 0.5);
          g.fillEllipse(x, y + size * 0.16, size * 0.86, size * 0.42);
          g.lineStyle(2, 0xffffff, 0.62);
          g.strokeEllipse(x, y + size * 0.16, size * 0.86, size * 0.42);
          g.fillStyle(0xffffff, 0.75);
          g.fillCircle(x - size * 0.18, y - size * 0.12, 2.4);
          return g;
        },
      }, this.fxKit?.motif ?? null);
      this.roomProps.push(...station.objects);
      this.registerStation(station);
      this.dyeStations.push({ x: pos.x, y: pos.y, dyeId, view: station.view, label: station.label, station });
    });
  }

  /** 吸收染料 → 进化等级 +1（线性属性成长），随后清空所有装置。 */
  private absorbDye(dyeId: string): void {
    const dye = getDye(dyeId);
    if (!dye) return;
    // 进化：等级 +1 → 该染料效果 +30% 基准值（colorist 式喂养）
    gameState.dyeEvolution[dyeId] = (gameState.dyeEvolution[dyeId] ?? 0) + 1;
    const lvl = gameState.dyeEvolution[dyeId];
    // 吸收（而非装备）时的收益系数来自配置：P.dye.absorbGain
    this.applyDyeEffect(dye.effectType, dye.effectValue * P.dye.absorbGain);
    if (dye.secondEffect) this.applyDyeEffect(dye.secondEffect.type, dye.secondEffect.value * P.dye.absorbGain);
    // 主槽联动：同色则纯度随等级成长；首次吸收自动设为主染料
    if (!gameState.dyeSlots[0].dyeId) {
      gameState.dyeSlots[0].dyeId = dyeId;
      gameState.dyeSlots[0].purity = 0.5;
      gameState.dyeColor = dye.hex;
      this.orbitColor = gameState.dyeColor;
    } else if (gameState.dyeSlots[0].dyeId === dyeId) {
      gameState.dyeSlots[0].purity = Math.min(1, gameState.dyeSlots[0].purity + 0.15);
    }
    this.feedbackPop(this.player.x, this.player.y - 78, this.cssHex(dye.color), 1);
    emit('dye', { name: dye.name + '（进化 Lv.' + lvl + '）' });
    this.playSfx('pickup');
    this.playTone(880, 0.14, 'sine', 0.06);
    const picked = new Set(this.dyeStations.map((s) => s.station));
    this.roomStations = this.roomStations.filter((s) => !picked.has(s));
    for (const station of this.dyeStations) {
      station.station.objects.forEach((o) => o.destroy());
    }
    this.dyeStations = [];
  }

  /**
   * 将染料写入指定槽位并按槽位权重立即生效：
   * 先撤销旧染料的加成，再写入新染料并重新加成（保证增量对称、可反复替换）。
   */
  private applyDyeToSlot(slotIndex: number, dyeId: string): void {
    const dye = getDye(dyeId);
    if (!dye) return;
    this.applyDyeSlotDelta(slotIndex, -1);
    gameState.dyeSlots[slotIndex].dyeId = dyeId;
    gameState.dyeSlots[slotIndex].purity = DYE_SLOT_MULTIPLIERS[slotIndex];
    this.applyDyeSlotDelta(slotIndex, 1);
    if (slotIndex === 0) gameState.dyeColor = dye.hex;
  }

  /** 单槽染料效果的增量应用：sign = +1 加成 / -1 撤销（供中途替换染料使用）。 */
  private applyDyeSlotDelta(slotIndex: number, sign: number): void {
    const slot = gameState.dyeSlots[slotIndex];
    if (!slot.dyeId) return;
    const dye = getDye(slot.dyeId);
    if (!dye) return;
    const mult = DYE_SLOT_MULTIPLIERS[slotIndex] ?? P.dye.slotMultipliers[P.dye.slotMultipliers.length - 1];
    this.applyDyeEffect(dye.effectType, dye.effectValue * mult * sign);
    if (dye.secondEffect) this.applyDyeEffect(dye.secondEffect.type, dye.secondEffect.value * mult * sign);
  }

  /** 事件房：化学仪器（设计文档 §10.3），随机取一台，一次性交互。 */
  /**
   * 事件终端（事件房里的第二个可交互物）。
   *
   * 与仪器并存而非取代：仪器是「一次性温度/样本交易」，事件是「多选一抉择」，
   * 两者的决策形状不同，放在一间房里让玩家一次面对两种取舍。
   */
  private spawnEventTerminal(): void {
    // 先看这一局还有没有能抽到的事件；没有就不放终端，避免摆一个点不动的摆设
    if (availableEvents(this.eventContext()).length === 0) return;
    const pos = this.clampToPlayArea(this.diamondCx + 460, this.diamondCy - 220);
    // 统一装置语言：台座 + 四角刻度 + 图标 + 状态灯（见 src/game/visual/Stations.ts）
    const station = createStation(this, {
      x: pos.x, y: pos.y, icon: 'terminal', tone: 'cyan',
      title: '实验日志', width: 96, height: 96, iconSize: 32,
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...station.objects);
    this.registerStation(station);
    this.eventTerminal = { view: station.view, label: station.label, used: false, station };
  }

  /** 抽取一个当前局况可出现的事件并打开面板。 */
  private openEventOverlay(): void {
    if (this.eventOverlayActive) return;
    const def = rollEvent(this.eventContext(), this.rng.floatFn);
    if (!def) return;
    this.eventOverlayActive = true;
    this.eventResolved = false;
    this.activeEvent = def;

    // 事件面板同样先睡主循环再填内容（入场动画起始帧不能被世界重绘抢走）。
    sleepRenderGate();
    const overlay = document.getElementById('event-overlay');
    if (!overlay) {
      this.eventOverlayActive = false;
      this.activeEvent = null;
      return;
    }

    // 内容交给视图（src/ui/eventPanelView.ts）：骨架建一次、选项按 key 复用，
    // 每次打开只 patch 变了的字段。视图内部只有一层委托监听，不再给按钮逐个挂 onclick。
    if (!this.eventView) {
      this.eventView = new EventPanelView(overlay, {
        onChoose: (index) => {
          const opt = this.activeEvent?.options[index];
          // 置灰项不回调是视图的保证；这里再兜一层，activeEvent 可能在淡出途中被清空
          if (opt) this.chooseEventOption(opt);
        },
        // closeEventOverlay 内部已经播过 release，按钮不再重复播
        onClose: () => this.closeEventOverlay()
      });
    }
    const ctx = this.eventContext();
    this.eventView.update({
      title: def.title,
      flavor: def.flavor,
      // 移动端没有键盘，提示语不能再以按键为主； Esc/数字键只是桌面端的快捷方式
      foot: '点击选项 · 按 Esc 或「离开」关闭',
      result: '',
      options: def.options.map((opt, i) => ({
        key: String(i + 1),
        index: i,
        label: opt.label,
        hint: opt.hint ?? null,
        disabled: !optionAvailable(opt, ctx)
      }))
    });

    overlay.classList.add('show');
    overlay.classList.remove('fade-out');
    // 淡出途中重开：清掉残留的 cr-out-fade，否则门控判「已关」、主循环不休眠。
    clearMotion(overlay);
    // 事件面板（.event-panel 的 cr-pop-in）同样需要显式重启，否则只有首次打开有过渡。
    restartStaticAnimations(overlay);
    this.playSfx('panel-open');

    // 数字键选择：与祝福面板共用肌肉记忆
    this.eventKeyHandler = (ev: KeyboardEvent) => {
      if (!this.eventOverlayActive) return;
      if (ev.key === 'Escape') { this.closeEventOverlay(); return; }
      const n = Number(ev.key) - 1;
      if (!Number.isInteger(n) || n < 0 || n >= def.options.length) return;
      ev.preventDefault();
      const opt = def.options[n];
      if (!optionAvailable(opt, ctx)) return;
      this.chooseEventOption(opt);
    };
    window.addEventListener('keydown', this.eventKeyHandler);
  }

  /** 结算一个选项：把 resolve 的纯增量落到 gameState 上。 */
  private chooseEventOption(opt: EventOption): void {
    if (!this.eventResolved && this.activeEvent) {
      const outcome = opt.resolve(this.eventContext(), this.rng.floatFn);
      this.applyEventOutcome(outcome);
      this.eventResolved = true;
      this.recordEventSeen(this.activeEvent.id);
      // 结算后禁用全部选项，避免同一次面板重复拿收益（结果/底部文案一并交给视图）
      this.eventView?.settle(outcome.text, '按 E 或 Esc 离开');
      if (this.eventTerminal) this.eventTerminal.used = true;
    }
  }

  /** 把事件的增量应用到实际状态。dyeSlots/carriedGear 的特殊语义在这里兜住。 */
  private applyEventOutcome(o: EventOutcome): void {
    const p = this.player;
    if (o.coupons) {
      gameState.coupons = Math.max(0, gameState.coupons + o.coupons);
      if (o.coupons > 0) { this.feedbackPop(p.x, p.y - 128, 0x67E8F9, 1); this.pulseHud('sample'); };
    }
    if (o.charge) {
      gameState.charge = Math.max(0, gameState.charge + o.charge);
      this.feedbackPop(p.x, p.y - 96, o.charge > 0 ? 0x5CFFB1 : 0xFF5C7A, 1);
      this.pulseHud('ehp');
    }
    if (o.chargeCapacity) this.adjustChargeCapacity(o.chargeCapacity);
    if (o.temperature) {
      gameState.temperature = Phaser.Math.Clamp(gameState.temperature + o.temperature, 0, 100);
      this.feedbackPop(p.x, p.y - 62, 0xFF8A4C, 1);
      this.pulseHud('temperature');
    }
    if (o.freeElectrons) {
      gainFreeElectrons(o.freeElectrons);
      this.feedbackElectron(p.x, p.y, o.freeElectrons, 0x67E8F9, true);
    }
    for (const dyeId of o.dyes ?? []) {
      const empty = gameState.dyeSlots.find((s) => !s.dyeId);
      const target = empty ?? gameState.dyeSlots[0];
      target.dyeId = dyeId;
      target.purity = empty ? 1 : 0.25;
      this.feedbackPop(p.x, p.y - 30, 0xF5D0FE, 1);
    }
    // 「卖掉一件装备」：移出携带列表并登记处置；结算时 loadout 来源扣仓库副本
    if (o.flags?.includes('sold-gear') && gameState.carriedGear.length > 0) {
      const sold = gameState.carriedGear.shift();
      if (sold) gameState.disposedGear.push(sold);
      this.feedbackPop(p.x, p.y - 30, 0xFF5C7A, 1);
    }
    // 「烧掉一个祝福」：摘掉等级最低的那个，槽位空出来
    if (o.flags?.includes('burned-boon') && gameState.equippedBoons.length > 0) {
      const idx = gameState.equippedBoons.reduce(
        (min, b, i, arr) => (b.level < arr[min].level ? i : min), 0
      );
      const [removed] = gameState.equippedBoons.splice(idx, 1);
      this.feedbackPop(p.x, p.y - 30, 0xFF5C7A, 1);
      this.resetBoonState();
    }
    // 「借债」：结算时少带一件战利品，用撤离结算兑现（见撤离分支）
    if (o.flags?.includes('debt-carry') && gameState.carriedGear.length > 0) {
      const debt = gameState.carriedGear.pop();
      if (debt) gameState.disposedGear.push(debt);
      this.feedbackPop(p.x, p.y - 30, 0xFF5C7A, 1);
    }
    // 「样本盗窃」的代价：抬高下一战敌人血量
    if (o.nextCombatHpMult) this.nextCombatHpMult = Math.max(this.nextCombatHpMult, o.nextCombatHpMult);
    // 「以身试药」的收益：本局伤害加成
    if (o.flags?.includes('trial-buff')) this.runDamageBonus += 0.12;
    this.playSfx('pickup');
  }

  private recordEventSeen(id: string): void {
    if (!gameState.seenEvents.includes(id)) gameState.seenEvents.push(id);
  }

  private closeEventOverlay(): void {
    if (!this.eventOverlayActive) return;
    this.eventOverlayActive = false;
    this.activeEvent = null;
    if (this.eventKeyHandler) {
      window.removeEventListener('keydown', this.eventKeyHandler);
      this.eventKeyHandler = null;
    }
    this.playSfx('release');
    const overlay = document.getElementById('event-overlay');
    if (overlay) {
      overlay.classList.add('fade-out');
      void playOut(overlay, 'fade').then(() => overlay.classList.remove('show', 'fade-out', 'cr-out-fade'));
    }
  }

  /** 关面板的唯一出口：关掉时若事件终端还没用掉，标记它已用过（一次一事件房）。 */
  private finishEventTerminal(): void {
    if (!this.eventTerminal || this.eventTerminal.used) return;
    this.eventTerminal.used = true;
    const { station } = this.eventTerminal;
    const view = station.view;
    // 用掉即销毁：只把 label 改成「已阅」会让终端留在场上成一个点不动的框，
    // 玩家读作「按了没反应」（用户 2026-11-01 截图里那个停住的仪器）。
    this.feedbackPop(view.x, view.y, 0x67e8f9, 1);
    this.pulseHud('sample');
    this.playSfx('pickup');
    const dying = station.objects;
    dying.forEach((o) => this.ephemeralFx(o as Phaser.GameObjects.GameObject & { active: boolean; destroy: () => unknown }, 320 + 200));
    this.tweens.add({
      targets: dying,
      alpha: 0,
      scale: 0.86,
      duration: 320,
      onComplete: () => {
        dying.forEach((o) => o.destroy());
      }
    });
    this.eventTerminal = null;
  }

  private spawnInstrument(): void {
    const offer = this.roomDef.instrument;
    if (!offer) return;
    const pos = this.clampToPlayArea(this.diamondCx, this.diamondCy - 500);
    // `offer.icon` 是 `ICON_PATHS` 的 key（burner/still/electrolytic…），颜色同理只取一处，
    // 图标本体走与房间图标同一套烘焙勾线纹理（Stations 的 icon 路径）。
    const iconColor = INSTRUMENT_ICON_COLOR[offer.icon] ?? 0x5cffb1;
    const station = createStation(this, {
      x: pos.x, y: pos.y, tone: 'rose', color: iconColor,
      title: offer.name,
      width: 110, height: 82, iconSize: INSTRUMENT_ICON_SIZE, icon: offer.icon,
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...station.objects);
    this.registerStation(station);
    this.instrument = { view: station.view, label: station.label, offer, used: false, station };
  }

  /** 使用仪器：结算温度/样本/还原充能，然后销毁装置。 */
  private useInstrument(): void {
    if (!this.instrument || this.instrument.used) return;
    const { offer } = this.instrument;
    this.instrument.used = true;
    this.instrument.station.setUsed(true);
    if (offer.temperature !== 0) {
      gameState.temperature = Phaser.Math.Clamp(gameState.temperature + offer.temperature, 0, 100);
      this.feedbackPop(this.player.x, this.player.y - 96, offer.temperature > 0 ? 0xFF8A4C : 0x67E8F9, 1);
      this.pulseHud('temperature');
    }
    if (offer.samples !== 0) {
      gameState.samples = Math.max(0, gameState.samples + offer.samples);
      this.feedbackPop(this.player.x, this.player.y - 60, 0xFDE047, 1);
      this.pulseHud('sample');
    }
    if (offer.refill) {
      restorePlayerEnergyFull();
      this.feedbackPop(this.player.x, this.player.y - 60, 0x5CFFB1, 1);
      this.pulseHud('electron');
      this.spawnElectronFlow(this.player.x + 60, this.player.y - 40, this.player.x, this.player.y, 0x5cffb1, 6);
    }
    this.playSfx('pickup');
    if (offer.samples > 0) emit('treasure', { kind: 'samples', amount: offer.samples });
    const { view, label } = this.instrument;
    this.ephemeralFx(view, 260 + 200);
    this.ephemeralFx(label, 260 + 200);
    this.tweens.add({ targets: [view, label], alpha: 0, scale: 1.3, duration: 260, onComplete: () => {
      view.destroy();
      label.destroy();
    } });
    this.instrument = null;
  }

  private spawnChest(): void {
    const pos = this.clampToPlayArea(this.diamondCx, this.diamondCy - 500);
    // 用户 m07910：宝箱原来是「一个矩形 + 两圈描边」，和已经换成棱柱语言的装置
    // 不是同一种东西。现在走 `shape:'crate'`：台座 + 箱体三面 + 外挑箱盖 +
    // 两条竖直束带 + 正面锁扣，光源与其余构件同为左上。
    const station = createStation(this, {
      x: pos.x,
      y: pos.y,
      title: '宝箱',
      tone: 'gold',
      shape: 'crate',
      width: 104,
      height: 88,
      iconSize: 26,
      icon: 'lock',
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...station.objects);
    this.registerStation(station);
    // 扫描光带：掠过箱体正面（美术规范：交互对象双层描边 + 扫描光带）
    const scan = this.add.rectangle(pos.x, pos.y + 8, 84, 3, 0xfff7c2, 0.5)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(7);
    this.roomProps.push(scan);
    this.fxKit?.motif.sweepY(scan, { distance: 30, durationMs: 1300, delayMs: 300, alphaFrom: 0.5 });
    // 环绕金色微尘
    this.fxKit?.motif.riseDust(
      (_i, offsetX) => {
        const spark = this.add.circle(pos.x + offsetX, pos.y + this.fxRng.between(-16, 20), 2, 0xffe9a3, 0.8)
          .setBlendMode(Phaser.BlendModes.ADD).setDepth(7);
        this.roomProps.push(spark);
        return spark;
      },
      { count: 4, spreadX: 80, distance: 34, durationMs: 1400, staggerMs: 380 }
    );
    this.chest = { station, reward: this.roomDef.reward ?? { kind: 'samples', amount: 3 }, gearDrop: this.roomDef.gearDrop, opened: false };
  }

  /** Hades 风格：房间清空后刷新祝福光团，玩家走近按 E 拾取后弹出选择 UI */
  private spawnBoonPickup(choices: BoonDef[], awakened: boolean): void {
    // 空池守卫：没有可选卡就不生成光团（调用方负责恢复出口计时，见 spawnPendingBoon）。
    if (choices.length === 0) return;
    const firstSchool = choices[0].school;
    const school = awakened ? { primary: 0xfde047, light: '#FDE047' } : SCHOOL_COLORS[firstSchool];
    const pos = this.clampToPlayArea(this.diamondCx + (this.rng.float() - 0.5) * 200, this.diamondCy - 200);

    // 祝福拾取点：改用专属几何图标（boon-pickup.svg，六边容器 + 上升光柱 + 菱形核），
    // 不再用三个同心圆 —— 纯圆与其余实体的勾线几何语言不一致，看不出「这是可交互物」。
    const glow = this.add.image(pos.x, pos.y, 'boon-pickup')
      .setOrigin(0.5)
      .setDisplaySize(96, 96)
      .setTint(school.primary)
      .setDepth(10);
    this.fxKit?.motif.breathe(glow, { scaleFrom: 0.92, scaleTo: 1.18, alphaFrom: 0.72, alphaTo: 1, durationMs: 1200 });
    this.roomProps.push(glow);

    // 底座光环：保留一圈地光，把图标「落」在地上而不是浮在空中
    const ring = this.add.ellipse(pos.x, pos.y + 30, 96, 40, school.primary, 0.16)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(9);
    this.fxKit?.motif.breathe(ring, { alphaFrom: 0.08, alphaTo: 0.22, scaleXFrom: 0.9, scaleXTo: 1.15 });
    this.roomProps.push(ring);

    // 竖直向上的锥形光束：远处就能看见「这屋里有东西」，不必走近才读到图标。
    // origin (0.5, 1) 让它从地面往上长；用 ADD + 低 alpha，
    // 光束只是「指示方向与存在」，不抢图标的读图优先级。
    const beamKey = createBoonBeamTexture(this);
    const beam = this.add.image(pos.x, pos.y + 26, beamKey)
      .setOrigin(0.5, 1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setTint(school.primary)
      .setAlpha(0.72)
      .setScale(0.62)          // 纹理是 260×340，按画面比例收到实际观感
      .setDepth(8);
    this.fxKit?.motif.breathe(beam, { alphaFrom: 0.34, alphaTo: 0.78, scaleYFrom: 0.92, scaleYTo: 1.06, durationMs: 1500 });
    this.roomProps.push(beam);

    // 提示文字
    const label = this.add.text(pos.x, pos.y - 60, awakened ? '觉醒祝福' : '祝福', {
      color: school.light, fontFamily: FONT_STACK, fontSize: awakened ? '18px' : '16px'
    }).setOrigin(0.5).setDepth(13).setAlpha(0);
    this.roomProps.push(label);

    // beam 必须进这个结构：它和 glow/ring 一起被销毁。
    // 初版只把 beam 推进 roomProps，而拾取时销毁的是 glow/ring/label ——
    // 于是光团消失了、光束还钉在地上（用户报的 bug）。
    // beam 必须进这个结构：它和 glow/ring 一起被销毁。
    // 初版只把 beam 推进 roomProps（roomProps 要等**换房间**才清），
    // 而拾取时销毁的是 glow/ring/label —— 于是光团没了、光束还钉在地上，
    // 直到房间切换才消失（用户报的 bug）。
    this.boonPickup = { glow, ring, beam, label, choices };
  }

  /** 拾取祝福光团 → 弹出选择 UI → 选完后生成出口门 */
  private collectBoonPickup(): void {
    if (!this.boonPickup) return;
    this.upgradeChoices = this.boonPickup.choices;
    const school = SCHOOL_COLORS[this.upgradeChoices[0].school];

    // 光团收缩消失。beam 一起淡出：它是这个拾取点的组成部分，
    // 不跟着走就会在地上留一根孤零零的光柱。
    const { glow, ring, beam } = this.boonPickup;
    // 光束上挂着 yoyo+repeat:-1 的呼吸 tween：若直接 destroy，
    // Phaser 的 tween 会在下一帧把 alpha 写回振荡值（对象销毁了但 tween 还活着），
    // 场面表现就是「拾取后光柱又亮起来」。必须先 killTweensOf 再淡出。
    //
    // 但**不能只靠 tween 的 onComplete 去 destroy**：300ms 后弹出选择 UI，
    // 场景进入 upgradeSelectionActive，补间被整体暂停，onComplete 永远不触发 ——
    // 光柱就会一直留到玩家选完卡。所以这里给一条 delayedCall 兜底销毁。
    this.tweens.killTweensOf(beam);
    this.tweens.add({ targets: beam, alpha: 0, scaleY: 0.3, duration: 250, ease: 'Back.easeIn' });
    this.time.delayedCall(260, () => beam.destroy());

    // glow / ring 同理：kill 掉呼吸 tween，再走收缩消失。
    this.tweens.killTweensOf([glow, ring]);
    this.tweens.add({ targets: [glow, ring], scale: 0, alpha: 0, duration: 250, ease: 'Back.easeIn' });
    this.time.delayedCall(260, () => { glow.destroy(); ring.destroy(); });
    this.boonPickup.label.destroy();
    this.boonPickup = null;

    // 播放音效
    this.playSfx('panel-open');
    this.playSfx('pickup');

    // 延迟弹出选择 UI
    this.time.delayedCall(300, () => this.showUpgradeSelection());
  }

  /** 水池房：玩家接触水池恢复 HP 和降低温度（仅触发一次） */
  private spawnPool(): void {
    const pos = this.clampToPlayArea(this.diamondCx, this.diamondCy);
    // 用户 m07910：水池原来是一个 `add.ellipse(220,140)` 的描边椭圆 ——
    // 它是全场唯一「贴在地上的一张片」，和已经棱柱化的装置完全脱节。
    // 现在走 `shape:'basin'`：石沿用 paintBox 三段明暗，内腔压暗成凹陷，
    // 水面是腔内的一片菱形高光，沿口一条受光棱。仍然不阻挡（玩家要踩进去）。
    const station = createStation(this, {
      x: pos.x,
      y: pos.y,
      title: '恢复水池',
      color: 0x34d399,
      shape: 'basin',
      width: 220,
      height: 130,
      iconSize: 30,
      icon: 'still',
      ticks: false,
      blocking: false,
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...station.objects);
    this.registerStation(station);
    // 水面动感：原来是三圈从中心扩散的描边环（用户要求去掉的圆环缩放），
    // 改成定时上浮的碎片——读作「池子里有东西在往上冒」，且不占常驻对象。
    this.time.addEvent({
      delay: 850,
      loop: true,
      callback: () => {
        if (!station.view.active) return;
        this.shatterAt(pos.x + this.fxRng.between(-26, 26), pos.y + this.fxRng.between(-8, 8), 0x34d399, 4, {
          size: 42,
          life: 0.85,
          speed: 0.9,
          up: 1.6
        });
      }
    });
    // 仅触发一次的恢复
    let poolUsed = false;
    this.time.addEvent({
      delay: 100,
      repeat: -1,
      callback: () => {
        if (!station.view.active || poolUsed) return;
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, pos.x, pos.y);
        if (d < 120) {
          poolUsed = true;
          // 完全恢复电子（价电子补满 + 电荷充满）
          restorePlayerEnergyFull();
          // 降温
          gameState.temperature = Math.max(0, gameState.temperature - 30);
          // 视觉反馈
          this.feedbackPop(pos.x, pos.y - 60, 0x34D399, 1);
          this.pulseHud('ehp');
          const flash = this.ephemeralFx(this.add.circle(pos.x, pos.y, 120, 0x34d399, 0.35)
            .setBlendMode(Phaser.BlendModes.ADD).setDepth(90), 600 + 200);
          this.tweens.add({ targets: flash, scale: { from: 0.5, to: 2.5 }, alpha: 0, duration: 600, onComplete: () => flash.destroy() });
          // 抽干：构件转灰，副标改「已使用」
          station.setUsed(true);
          station.label.setText('恢复水池 · 已使用');
        }
      }
    });
  }

  private openChest(): void {
    if (!this.chest || this.chest.opened) return;
    this.chest.opened = true;
    // 开启后整台构件转灰（与装置「已使用」同一语言），标签改文案而不是靠透明度区分
    this.chest.station.setUsed(true);
    this.chest.station.label.setText('宝箱 · 已开启');
    const reward = this.chest.reward;
    const x = this.chest.station.x;
    const y = this.chest.station.y;
    this.shatterAt(x, y, 0xfde047, 16, { size: 82, life: 0.5, speed: 2.8, up: 0.7 });
    this.cameraShake(60, 0.002);
    this.playSfx('click-panel');
    this.applyReward(reward, '宝箱');
    // 宝箱是局内最大的稳定样本来源，值得专门绕路去开
    this.grantCoupons(couponsForChest(), '宝箱');
    if (this.chest.gearDrop) this.spawnGearDrop(this.chest.gearDrop, x, y + 70);
    emit('treasure', { kind: reward.kind, amount: reward.amount });
  }

  /**
   * 获得一件装备战利品（搜打撤的「搜」）：
   * 暂存于 gameState.carriedGear，撤离成功才写入局外仓库，死亡则丢失。
   * 返回是否真的拿下——携带格满时拒绝，掉落物不能被凭空吞掉。
   */
  private gainGearLoot(id: string, x: number, y: number): boolean {
    const def = getGear(id);
    if (!def) return false;
    if (!hasCarriedGearRoom(gameState.carriedGear)) return false;
    gameState.carriedGear.push(this.makeLootGear(id));
    this.feedbackPop(x, y - 30, this.cssHex(GEAR_RARITY_META[def.rarity].color), 1);
    this.playSfx('upgrade');
    this.playTone(1320, 0.08, 'sine', 0.05);
    return true;
  }

  /**
   * 背包已满的提示节流：掉落物在磁吸半径内时每帧都会尝试拾取，
   * 同一件掉落物在冷却窗口内只提示一次，避免 60 次/秒的粒子与提示音冲刷。
   */
  private announceGearDropDenied(drop: { x: number; y: number; deniedAt?: number }, now: number): void {
    if (drop.deniedAt !== undefined && now - drop.deniedAt < GEAR_DROP_DENIED_COOLDOWN_MS) return;
    drop.deniedAt = now;
    this.feedbackPop(drop.x, drop.y - 30, 0xFF5C7A, 1);
    this.playTone(160, 0.1, 'square', 0.08);
  }

  /** 生成地面装备掉落：稀有度光柱 + 底部光环 + 浮动图标，玩家靠近磁吸拾取。 */
  private spawnGearDrop(id: string, x: number, y: number): void {
    const def = getGear(id);
    if (!def) return;
    const pos = this.clampToPlayArea(x, y);
    const rarityColor = GEAR_RARITY_META[def.rarity].color;
    const rarityHex = parseInt(rarityColor.slice(1), 16);
    // 稀有度光柱：自地面向上的竖直光带（搜打撤远距离可见性的标准信号）
    const beam = this.add.ellipse(pos.x, pos.y, 26, 240, rarityHex, 0.16)
      .setOrigin(0.5, 1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(7);
    this.tweens.add({ targets: beam, alpha: { from: 0.08, to: 0.22 }, scaleX: { from: 0.85, to: 1.12 }, duration: 900 + this.fxRng.float() * 400, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    const halo = this.add.arc(pos.x, pos.y, 26, rarityHex, 0.25)
      .setStrokeStyle(2.5, rarityHex, 0.9)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(7);
    this.tweens.add({ targets: halo, scale: { from: 2.4, to: 1 }, alpha: { from: 0, to: 1 }, duration: 320, ease: 'Cubic.out' });
    // 图标用**烘焙纹理**（icon:<slot>，与祝福芯片/房间图标同一套勾线几何语言），
    // 不再 add.text(def.icon)——那是槽位技术键名，印出来是英文单词（R21 违例）。
    // 稀有度既由光柱/光环承载，图标本体染稀有度色加强读数。
    const iconKey = iconTextureKey(def.icon);
    const icon = this.textures.exists(iconKey)
      ? this.add.image(pos.x, pos.y - 30, iconKey)
          .setDisplaySize(26, 26)
          .setTint(rarityHex)
          .setDepth(8)
      // 烘焙层缺失时的兜底：实心方块占位（至少指示「这里有东西」）
      : this.add.rectangle(pos.x, pos.y - 30, 18, 18, rarityHex, 0.9).setDepth(8);
    this.gearDrops.push({ beam, halo, icon, def, x: pos.x, y: pos.y });
    this.playSfx('toggle');
  }

  /** 地面装备更新：磁吸 + 拾取（与自由电子同一套手感参数）。 */
  private updateGearDrops(delta: number): void {
    this.gearDrops = this.gearDrops.filter((drop) => {
      const dist = Phaser.Math.Distance.Between(this.player.x, this.player.y, drop.x, drop.y);
      if (dist < 170 && dist > 1) {
        const pull = 260 + (170 - dist) * 3.2;
        const ang = Phaser.Math.Angle.Between(drop.x, drop.y, this.player.x, this.player.y);
        drop.x += Math.cos(ang) * pull * delta;
        drop.y += Math.sin(ang) * pull * delta;
      }
      // 图标浮动（程序化，避免补间与磁吸位移互相覆盖）
      const bob = Math.sin(this.time.now * 0.004) * 6;
      drop.beam.setPosition(drop.x, drop.y);
      drop.halo.setPosition(drop.x, drop.y);
      drop.icon.setPosition(drop.x, drop.y - 30 - bob);
      if (dist >= 52) return true;
      if (!this.gainGearLoot(drop.def.id, drop.x, drop.y)) {
        this.announceGearDropDenied(drop, this.time.now);
        return true;
      }
      const pop = this.ephemeralFx(this.add.circle(drop.x, drop.y, 24, parseInt(GEAR_RARITY_META[drop.def.rarity].color.slice(1), 16), 0.4)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(90), 260 + 200);
      this.tweens.add({ targets: pop, scale: 2.4, alpha: 0, duration: 260, onComplete: () => pop.destroy() });
      drop.beam.destroy();
      drop.halo.destroy();
      drop.icon.destroy();
      return false;
    });
  }

  private applyReward(reward: RoomReward, source: string): void {
    const x = this.player.x;
    const y = this.player.y - 62;
    if (reward.kind === 'samples') {
      // 装备「样本收益」加成统一作用于所有样本获取点（击杀/奖励/Boss/撤离）
      const amount = Math.round(reward.amount * this.gearSampleMult);
      gameState.samples += amount;
      this.feedbackPop(x, y, 0xFDE047, 1);
      this.pulseHud('sample');
    } else if (reward.kind === 'freeElectron') {
      gainFreeElectrons(reward.amount);
      this.feedbackElectron(x, y, reward.amount, 0x67E8F9, true);
    } else if (reward.kind === 'temperature') {
      gameState.temperature = Math.max(0, gameState.temperature - reward.amount);
      this.feedbackPop(x, y, 0x5CFFB1, 1);
      this.pulseHud('temperature');
    }
  }



  private spawnMerchant(): void {
    const pos = this.clampToPlayArea(this.diamondCx - 500, this.diamondCy - 300);
    // 用户 m07910：摊位原来是「一个矩形 + 一圈描边 + 一个浮空图标」，
    // 与装置语言脱节。现在走 `shape:'stall'`：宽台面棱柱 + 后立招牌板 +
    // 台面两只货箱，动态标题直接挂在构件的标签上。
    const station = createStation(this, {
      x: pos.x,
      y: pos.y,
      title: '诡商',
      color: 0xa78bfa,
      shape: 'stall',
      width: 128,
      height: 96,
      iconSize: 32,
      icon: 'merchant',
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...station.objects);
    this.registerStation(station);

    // 货架按层数推进内容，并每层保底稀有（对标 Hades 的骷髅房提稀有）
    const slots = rollShop(gameState.layer, this.eventContext(), this.rng.floatFn);
    const stands: MerchantStand[] = slots.map((slot, i) => {
      // 货架横排在摊位下方，避免 4 个可交互物互相压住
      const dx = (i - (slots.length - 1) / 2) * 132;
      const sp = this.clampToPlayArea(pos.x + dx, pos.y + 150);
      const rarityHex = slot.rarity === 'epic' ? 0xffd700 : slot.rarity === 'rare' ? 0xd8b4fe : 0xa78bfa;
      // 每个货架是一台独立的矮台座（plinth）：稀有度走构件主题色，
      // 「已购出」不再改描边颜色，而是整台转灰（setUsed，与宝箱一致）。
      const standStation = createStation(this, {
        x: sp.x,
        y: sp.y,
        title: this.shopSlotText(slot),
        color: rarityHex,
        shape: 'plinth',
        width: 108,
        height: 66,
        iconSize: 26,
        icon: 'invest',
        ticks: false,
      }, this.fxKit?.motif ?? null);
      this.roomProps.push(...standStation.objects);
      this.registerStation(standStation);
      return { slot, station: standStation, bought: false };
    });

    // 投资台：货架之外的第 5 个交互物。刻意与货架分开摆放——
    // 「花钱换战力」和「花钱换跨局进度」是相反的抉择，视觉上不该挨在一起。
    const ip = this.clampToPlayArea(pos.x, pos.y + 290);
    const investStation = createStation(this, {
      x: ip.x,
      y: ip.y,
      title: '定向投资 · 1',
      color: 0xb07cff,
      shape: 'plinth',
      width: 120,
      height: 74,
      iconSize: 26,
      icon: 'invest',
      ticks: false,
    }, this.fxKit?.motif ?? null);
    this.roomProps.push(...investStation.objects);
    this.registerStation(investStation);
    this.merchant = { station, stands, investStand: { station: investStation } };
  }

  /** 货架文案：只留名称 + 价格数字（价格必须一眼可见且能心算，定价全是 5 的倍数）。 */
  private shopSlotText(slot: ShopSlot): string {
    return `${slot.name} · ${slot.price}`;
  }

  /** 买下货架上的一件商品：扣样本 → 应用效果 → 标记已购。 */
  private buyShopSlot(stand: MerchantStand): void {
    if (stand.bought) return;
    const { slot } = stand;
    if (!canSpend(gameState.coupons, slot.price)) {
      this.feedbackPop(stand.station.x, stand.station.y - 60, 0xFF5C7A, 1);
      this.pulseHud('sample');
      this.playTone(160, 0.1, 'square', 0.08);
      return;
    }
    // 携带格是固定件数上限：满 8 件时不扣样本、不标记已购，货架保持可再来一次
    if (slot.kind === 'gear' && !hasCarriedGearRoom(gameState.carriedGear)) {
      this.feedbackPop(stand.station.x, stand.station.y - 60, 0xFF5C7A, 1);
      this.pulseHud('sample');
      this.playTone(160, 0.1, 'square', 0.08);
      return;
    }
    gameState.coupons = spendCoupons(gameState.coupons, slot.price);
    stand.bought = true;
    stand.station.setUsed(true);
    stand.station.label.setText(`${slot.name} · 已购出`);
    this.applyShopSlot(slot, stand.station.x, stand.station.y);
    this.playSfx('click-panel');
    this.cameraShake(40, 0.0015);
  }

  /**
   * 定向投资（对标集成战略「前瞻性投资」，规格 H1.3）。
   *
   * 核心取舍：**1 样本 → 1 投资储备**，样本从局内消失，不参与撤离折算。
   * 这是一次故意的自我削弱——用本局战力换跨局解锁进度，所以它必须
   * 「贵」到让玩家犹豫，而不是一个无脑刷的出口。
   *
   * 投入在撤离成功时才累加进 profileState.totalInvested；死亡则随局重置作废，
   * 与「样本只在活着撤离时兑现」保持同一套生死代价。
   */
  private investCoupons(x: number, y: number, all: boolean): void {
    if (gameState.coupons <= 0) {
      this.feedbackPop(x, y - 60, 0x94A3B8, 1);
      this.pulseHud('sample');
      return;
    }
    // 算式与边界见 planInvestment。关键约束：跨局账在这里**一个字都不能动**——
    // 累计额只在撤离成功时入账，否则「死亡作废」落空、投资就变成了无风险出口
    //（T14 复盘：此前当场入账 + 撤离再入账，同一笔被记两遍）。
    const plan = planInvestment(
      { coupons: gameState.coupons, investedThisRun: gameState.investedThisRun },
      P.merchant.investUnit,
      all
    );
    if (plan.spend <= 0) {
      this.feedbackPop(x, y - 60, 0x94A3B8, 1);
      this.pulseHud('sample');
      return;
    }
    gameState.coupons = plan.next.coupons;
    gameState.investedThisRun = plan.next.investedThisRun;
    const projected = projectedInvestment(profileState.totalInvested, gameState.investedThisRun);
    const next = nextSpectrumGoal(projected);
    const tip = next
      ? `（待兑现 ${gameState.investedThisRun} · 距「${next.name}」还差 ${next.cost - projected}）`
      : '（图鉴已全解锁）';
    this.feedbackPop(x, y - 70, 0xB07CFF, 1);
    this.pulseHud('sample');
    this.playSfx('upgrade');
  }

  /** 把货架商品的载荷落到 gameState 上（每个 kind 的效果都映射到既有状态字段）。 */
  private applyShopSlot(slot: ShopSlot, x: number, y: number): void {
    switch (slot.kind) {
      case 'supply': {
        const code = Number(slot.payload);
        if (code === 1) {
          gameState.maxFreeElectrons = Math.min(7, gameState.maxFreeElectrons + 1);
          gainFreeElectrons(1);
          this.feedbackPop(x, y - 80, 0x67E8F9, 1);
          this.pulseHud('electron');
        } else if (code === 2) {
          restorePlayerEnergyFull();
          this.feedbackPop(x, y - 80, 0x5CFFB1, 1);
          this.pulseHud('electron');
        } else if (code === 3) {
          gameState.temperature = Math.max(0, gameState.temperature - 20);
          this.feedbackPop(x, y - 80, 0x5CFFB1, 1);
          this.pulseHud('temperature');
        } else {
          // 容量类事件奖励也落在基准快照上，换装重算时不会被抹掉
          this.gearBaseBagCapacity += 1;
          gameState.bagCapacity += 1;
          const load = describeLoad(gameState.samples, gameState.bagCapacity);
          this.feedbackPop(x, y - 80, 0xFDE047, 1);
        }
        break;
      }
      case 'gear': {
        gameState.carriedGear.push(this.makeLootGear(String(slot.payload)));
        this.feedbackPop(x, y - 80, 0xFDE047, 1);
        break;
      }
      case 'dye': {
        // 优先填空的染色槽；三个槽都满了就替换主槽
        const empty = gameState.dyeSlots.find((s) => !s.dyeId);
        const target = empty ?? gameState.dyeSlots[0];
        const dyeId = String(slot.payload);
        target.dyeId = dyeId;
        target.purity = empty ? 1 : 0.25;
        const name = getDye(dyeId)?.name ?? dyeId;
        this.feedbackPop(x, y - 80, 0xF5D0FE, 1);
        break;
      }
      case 'evolution':
      case 'purify': {
        const dyeId = String(slot.payload);
        gameState.dyeEvolution[dyeId] = (gameState.dyeEvolution[dyeId] ?? 0) + 1;
        const name = getDye(dyeId)?.name ?? dyeId;
        this.feedbackPop(x, y - 80, 0x67E8F9, 1);
        break;
      }
    }
  }

  /** '#RRGGBB' / '#RGB' → 0xRRGGBB；粒子 tint 只接受数字，用于把原先传 CSS 色的调用点接过来。 */
  private cssHex(color: string): number {
    const hex = color.trim().replace(/^#/, '');
    const v = hex.length === 3
      ? parseInt(hex.split('').map((c) => c + c).join(''), 16)
      : parseInt(hex, 16);
    return Number.isFinite(v) ? v : 0xFFFFFF;
  }

  /**
   * 飘字替代物：在 (x, y) 迸出一簇粒子。全部走 FxPool 对象池，
   * 不产生任何 Text / BitmapText 对象，因此不再有字号、描边、重叠错位问题。
   * strength=1 常规（约 4 粒，寿命 ≤0.4s）；strength=2 强事件（约 9 粒 + 白色棱屑）。
   */
  private feedbackPop(x: number, y: number, color: number, strength = 1): void {
    this.fxKit?.particles.pop(x, y, color, strength);
  }

  /**
   * 电子增减反馈：世界层粒子簇取代原 ±N e⁻ 飘字。
   * 正负用电荷颜色 + 抛射方向区分（正向上迸、负向下沉），不写任何文字。
   */
  private feedbackElectron(x: number, y: number, delta: number, color: number, hud = false): void {
    if (delta === 0) return;
    this.fxKit?.particles.electron(x, y, delta, color);
    if (hud) this.pulseHud('electron', delta > 0 ? 1 : -1);
  }

  /** 向 HUD 广播一次脉冲；UIScene 收到后对对应读数做短暂动效（不改常驻数值）。 */
  private pulseHud(channel: HudPulseChannel, dir = 1): void {
    this.game.events.emit('hud-pulse', { channel, dir });
  }

  private applyRoomTheme(room: RoomDef): void {
    const theme = ROOM_THEMES[room.type];
    this.roomBoundaryColor = theme.boundary;
    this.redrawBoundary();
    if (this.roomTintRect) this.roomTintRect.setFillStyle(theme.boundary, 0.05);
    const layerStr = room.type === 'finalBoss' ? '最终决战' : getLayerName(room.layer);
    const progress = room.type === 'finalBoss' ? '' : ` · ${getLayerProgress(room.layer, room.depth)}`;
    this.showRoomBanner(`${theme.banner} · ${layerStr}${progress}`, '#FFFFFF');
  }

  private tearDownRoomEntities(): void {
    // 门/宝箱/摊位都换成了构件（StationView），全部对象在 station.objects 里，
    // 与染料罐/终端同一套清理路径（station.objects 由 registerStation 负责
    // 挂上碰撞体，roomProps 也会拆一遍，重复 destroy 是安全的）。
    this.roomDoors.forEach((door) => {
      door.station.objects.forEach((o) => o.destroy());
    });
    this.roomDoors = [];
    this.roomDoorTargets = [];
    if (this.chest) {
      this.chest.station.objects.forEach((o) => o.destroy());
      this.chest = null;
    }
    if (this.merchant) {
      // 投资台必须一起拆：它是 roomProps 里的常驻对象，
      // 只清 display list 会让它换房后仍留在场上（与展台同样的坑）
      this.merchant.investStand?.station.objects.forEach((o) => o.destroy());
      this.merchant.investStand = undefined;
      this.merchant.station.objects.forEach((o) => o.destroy());
      // 展台也要拆，否则切房间后货架会跟着残留在场上
      this.merchant.stands.forEach((s) => {
        s.station.objects.forEach((o) => o.destroy());
      });
      this.merchant = null;
    }
    if (this.instrument) {
      this.instrument.station.objects.forEach((o) => o.destroy());
      this.instrument = null;
    }
    if (this.eventTerminal) {
      this.eventTerminal.station.objects.forEach((o) => o.destroy());
      this.eventTerminal = null;
    }
    this.closeEventOverlay();
    this.dyeStations.forEach((s) => {
      s.station.objects.forEach((o) => o.destroy());
    });
    this.dyeStations = [];
    this.roomStations = [];
    if (this.boonPickup) {
      this.boonPickup.glow.destroy();
      this.boonPickup.ring.destroy();
      this.boonPickup.beam.destroy();
      this.boonPickup.label.destroy();
      this.boonPickup = null;
    }
    if (this.extractZone) {
      this.extractZone.destroy();
      this.extractZone = null;
    }
    if (this.extractionText) {
      this.extractionText.destroy();
      this.extractionText = null;
    }
    if (this.extractionIcon) {
      this.extractionIcon.destroy();
      this.extractionIcon = null;
    }
    this.enemies.forEach((enemy) => {
      enemy.view.destroy();
      enemy.aura?.destroy();
      enemy.glow?.destroy();
      enemy.orbitArcs.forEach((arc) => arc.destroy());
      enemy.eliteRing?.destroy();
      enemy.windupTimer = 0;
      enemy.windupTotal = 0;
      enemy.chargeWindup = 0;
      enemy.chargeTotal = 0;
    });
    this.enemies = [];
    if (this.boss) {
      this.boss.view.destroy();
      this.boss.aura?.destroy();
      this.boss.glow?.destroy();
      this.boss.orbitArcs.flat().forEach((arc) => arc.destroy());
      this.boss.orbitRings.forEach((ring) => ring.destroy());
      this.boss = null;
    }
    this.projectiles = [];
    this.enemyProjectiles = [];
    this.shotBatch?.begin();
    this.markBatch?.begin();
    this.acidPools = [];
    this.deathResidue.clear();
    this.bombs.forEach((p) => p.view.destroy());
    this.bombs = [];
    this.smokeClouds.forEach((p) => p.view.destroy());
    this.smokeClouds = [];
    this.gearDrops.forEach((d) => {
      d.beam.destroy();
      d.halo.destroy();
      d.icon.destroy();
    });
    this.gearDrops = [];
    this.electronDrops.forEach((p) => {
      p.view.destroy();
      p.halo.destroy();
    });
    this.electronDrops = [];
    this.reactionPairs.forEach((p) => {
      p.mine.destroy();
      p.theirs.destroy();
    });
    this.reactionPairs = [];
    // 取消未落地的生成预告并销毁标记
    this.spawnTelegraphs.forEach((t) => t.remove(false));
    this.spawnTelegraphs = [];
    this.telegraphMarkers.forEach((m) => m.destroy());
    this.telegraphMarkers = [];
    // 销毁房间辅助视觉
    this.roomProps.forEach((p) => p.destroy());
    this.roomProps = [];
    // 撤离立柱的 Graphics 在 roomProps 里，一并失去引用：置空避免后续 paintExtractionBeacon
    // 对着已销毁对象 clear/draw（换房后 refreshExtractionDef 仍可能被调用）。
    this.extractBeacon = null;
    this.extractGlow = null;
    this.pendingSpawns = 0;
    this.extractionEnabled = false;
  }

  private createWorldBoundary(): void {
    this.boundaryGraphics = this.add.graphics();
    this.redrawBoundary();
    this.boundaryWarning = this.add.circle(this.player.x, this.player.y, 78, 0xff4d6d, 0)
      .setStrokeStyle(4, 0xff4d6d, 0)
      .setBlendMode(Phaser.BlendModes.ADD);
  }

  /** 按当前房间主题色重绘菱形边界描边。 */
  private redrawBoundary(): void {
    const vertices = [
      new Phaser.Math.Vector2(this.diamondCx, this.diamondCy - this.diamondB),
      new Phaser.Math.Vector2(this.diamondCx + this.diamondA, this.diamondCy),
      new Phaser.Math.Vector2(this.diamondCx, this.diamondCy + this.diamondB),
      new Phaser.Math.Vector2(this.diamondCx - this.diamondA, this.diamondCy)
    ];
    const color = this.roomBoundaryColor;
    this.boundaryGraphics.clear();
    this.boundaryGraphics.lineStyle(18, color, 0.08);
    this.boundaryGraphics.strokePoints([...vertices, vertices[0]], true);
    this.boundaryGraphics.lineStyle(8, color, 0.14);
    this.boundaryGraphics.strokePoints([...vertices, vertices[0]], true);
    this.boundaryGraphics.lineStyle(3, color, 0.85);
    this.boundaryGraphics.strokePoints([...vertices, vertices[0]], true);
  }

  private updateBoundaryFeedback(): void {
    const s = this.diamondS(this.player.x, this.player.y);
    const intensity = Phaser.Math.Clamp((s - 0.7) / 0.3, 0, 1);
    this.boundaryWarning.setPosition(this.player.x, this.player.y);
    this.boundaryWarning.setStrokeStyle(4, 0xff4d6d, intensity * 0.85);
    this.boundaryWarning.setScale(1 + Math.sin(this.time.now * 0.012) * 0.06 * intensity);
    this.boundaryGraphics.setAlpha(0.6 + intensity * 0.4);
    if (intensity >= 1) {
      this.boundaryGraphics.setAlpha(0.75 + Math.sin(this.time.now * 0.02) * 0.25);
    }
  }

  private updatePlayerAnimation(dt: number): void {
    const velocity = this.playerBody.velocity;
    const speed = velocity.length();
    const moving = speed > 24;
    const breathe = 1 + Math.sin(this.time.now * 0.0024) * 0.035;
    this.attackRecoil = Math.max(0, this.attackRecoil - dt * 5);
    const recoil = 1 + this.attackRecoil * 0.22;
    // 离散形变（攻击挤压 / 冲刺拉伸 / 受击挤压）叠加在运动形变之上
    this.playerSquashTimer = Math.max(0, this.playerSquashTimer - dt);
    const impact = this.playerImpactScale();
    // 保留冲击的等比呼吸，正圆主形不被挤成椭圆。
    const impactUniform = Math.sqrt(Math.max(0.01, impact.x * impact.y));
    this.player.setScale(this.playerBaseScale * breathe * recoil * impactUniform);
    if (moving) {
      const targetAngle = Math.atan2(velocity.y, velocity.x) + Math.PI / 2;
      this.player.rotation = Phaser.Math.Angle.RotateTo(this.player.rotation, targetAngle, dt * 6);
    } else {
      this.player.rotation = Phaser.Math.Angle.RotateTo(this.player.rotation, 0, dt * 3);
    }
  }

  private switchWeapon(): void {
    if (gameState.weaponSwitchCd > 0) return;
    gameState.weaponSwitchCd = 0.35;
    gameState.currentWeapon = gameState.currentWeapon === 'platinum-knife' ? 'reaction-cannon' : 'platinum-knife';
    this.playSfx('weapon-swap');
    const flash = this.ephemeralFx(this.add.circle(this.player.x, this.player.y, 40, 0xffffff, 0.35)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(100), 250 + 200);
    this.tweens.add({ targets: flash, alpha: 0, scale: 2, duration: 250, onComplete: () => flash.destroy() });
  }

  private attack(): void {
    if (this.attackTimer > 0) return;
    const weapon = getWeapon(gameState.currentWeapon);
    // §7 武器等级 + 形态修正（形态需满级解锁）；道尔顿形态还会读取当前负载
    const wmods = this.weaponMods;
    // 祝福「催化加速」+ 遗物「催化剂碎片(冷却) / 共价键手套(攻速)」+ 装备(靴子) + §2.1 还原态（自由电子冷却缩减）
    const speedPct = Math.min(80, this.boonCdReduction + this.relicCdReduction + this.relicAtkSpeedBonus + this.electronState.cdReduction + this.gearCdReduction * 100);
    // 用户 m18021 第 3 条：攻击 CD 的唯一来源是 balance 表 —— weapon.cooldown 已由
    // P.combat.baseAttackIntervalSec × weaponCooldownMult[type] 推出（见 weapons.ts）。
    this.attackTimer = weapon.cooldown * (1 - speedPct / 100) * wmods.cooldownMult;
    // §2.1 氧化态（失去价电子提升出伤） × §7 武器等级/形态 × 攻/防模式倾向 × 装备(核心)
    const modeMult = gameState.mode === 'oxidized' ? wmods.oxidizeMult : wmods.reduceMult;
    const damage = weapon.baseDamage * this.electronState.damageMult * wmods.damageMult * modeMult * this.gearDamageMult;
    this.attackRecoil = 1;
    // 攻击预备动作：先向下挤压再回弹，让出招有发力感（迪士尼 squash & stretch）
    this.playPlayerSquash(0.1, 0.14);
    // 祝福「共振冲刺」：下一次攻击电子夺取倍率
    const boost = this.nextAttackBoost;
    this.nextAttackBoost = 0;
    this.electronMult = boost > 1 ? boost : 1;
    if (boost > 1) {
      this.feedbackPop(this.player.x, this.player.y - 62, 0xA78BFA, 1);
    }
    const px = this.player.x + this.lastDirection.x * 34;
    const py = this.player.y + this.lastDirection.y * 34;

    const cam = this.cameras.main;
    const margin = 60;
    const inView = (x: number, y: number): boolean =>
      x >= cam.scrollX - margin &&
      x <= cam.scrollX + cam.width + margin &&
      y >= cam.scrollY - margin &&
      y <= cam.scrollY + cam.height + margin;
    const candidates: Array<{ x: number; y: number; enemy?: RuntimeEnemy; boss?: boolean }> = this.enemies
      .filter((enemy) => enemy.view.visible && inView(enemy.view.x, enemy.view.y))
      .map((enemy) => ({ x: enemy.view.x, y: enemy.view.y, enemy }));
    if (this.boss?.view.visible && inView(this.boss.view.x, this.boss.view.y)) {
      candidates.push({ x: this.boss.view.x, y: this.boss.view.y, boss: true });
    }
    const target = candidates.sort(
      (left, right) =>
        Phaser.Math.Distance.Between(this.player.x, this.player.y, left.x, left.y) -
        Phaser.Math.Distance.Between(this.player.x, this.player.y, right.x, right.y)
    )[0];

    if (weapon.type === 'melee') {
      this.meleeAttack(damage, boost);
    } else {
      this.rangedAttack(damage, target, boost);
    }

    this.setPlayerOrbitState('attack', weapon.cooldown);
    emit('damage', { amount: damage, mode: gameState.mode });
    this.electronMult = 1;
  }

  /** 计算朝向最近敌人（视野内）的瞄准角；无目标时回退到最后移动方向（与普攻/特殊攻击选目标逻辑一致） */
  private computeAimAngle(px: number, py: number): number {
    let aimAngle = Math.atan2(this.lastDirection.y, this.lastDirection.x);
    const cam = this.cameras.main;
    const margin = 60;
    let nearestDist = Number.POSITIVE_INFINITY;
    const inView = (x: number, y: number): boolean =>
      x >= cam.scrollX - margin && x <= cam.scrollX + cam.width + margin &&
      y >= cam.scrollY - margin && y <= cam.scrollY + cam.height + margin;
    for (const enemy of this.enemies) {
      if (!enemy.view.visible || !inView(enemy.view.x, enemy.view.y)) continue;
      const d = Phaser.Math.Distance.Between(px, py, enemy.view.x, enemy.view.y);
      if (d < nearestDist) {
        nearestDist = d;
        aimAngle = Phaser.Math.Angle.Between(px, py, enemy.view.x, enemy.view.y);
      }
    }
    if (this.boss?.view.visible && inView(this.boss.view.x, this.boss.view.y)) {
      const d = Phaser.Math.Distance.Between(px, py, this.boss.view.x, this.boss.view.y);
      if (d < nearestDist) aimAngle = Phaser.Math.Angle.Between(px, py, this.boss.view.x, this.boss.view.y);
    }
    return aimAngle;
  }

  /** 特殊攻击蓄力反馈：按住攻击键时能量环充能，武器出现并播放蓄力动画（progress 0→1） */
  private updateSpecialChargeFx(progress: number): void {
    if (!this.specialChargeFx) {
      const color = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
      const outer = this.add.circle(this.player.x, this.player.y, 46, color, 0)
        .setStrokeStyle(4, color, 0.3)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(110);
      const inner = this.add.circle(this.player.x, this.player.y, 40, color, 0)
        .setStrokeStyle(2, 0xffffff, 0.55)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(110);
      // 蓄力期间显示武器本体（光剑/炮管）+ 尖端充能光团
      const weaponDef = getWeapon(gameState.currentWeapon);
      const isMelee = weaponDef.type === 'melee';
      const tipOffset = isMelee ? weaponDef.range : 118;
      const weapon = this.add.container(this.player.x, this.player.y).setDepth(112);
      if (isMelee) {
        const drawBlade = (g: Phaser.GameObjects.Graphics, len: number, w: number, c: number, a: number): void => {
          g.fillStyle(c, a);
          g.fillRoundedRect(-2, -w / 2, len + 2, w, w / 2);
          g.fillCircle(0, 0, w / 2);
          g.fillCircle(len, 0, w / 2);
        };
        const glowOuter = this.add.graphics();
        drawBlade(glowOuter, weaponDef.range - 6, 20, color, 0.3);
        const glowMid = this.add.graphics();
        drawBlade(glowMid, weaponDef.range - 2, 10, color, 0.7);
        const core = this.add.graphics();
        drawBlade(core, weaponDef.range, 4, 0xffffff, 1);
        weapon.add([glowOuter, glowMid, core]);
      } else {
        const barrel = this.add.graphics();
        barrel.fillStyle(color, 0.85);
        barrel.fillRoundedRect(0, -14, 118, 28, 14);
        barrel.fillStyle(0xffffff, 0.9);
        barrel.fillRoundedRect(86, -9, 34, 18, 9);
        weapon.add(barrel);
      }
      const tipGlow = this.add.circle(tipOffset, 0, 6, color, 0.8)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(113);
      const tipCore = this.add.circle(tipOffset, 0, 3, 0xffffff, 1)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(113);
      weapon.add([tipGlow, tipCore]);
      this.specialChargeFx = { color, outer, inner, weapon, tipGlow, tipCore, fill: null as unknown as Phaser.GameObjects.Arc };
      // 通知移动端攻击按钮进入蓄力反馈
      emit('special', { phase: 'charge' });
      // 创建持久化充能进度圆
      const fillCircle = this.add.circle(this.player.x, this.player.y, 6, color, 0.12)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(110);
      this.specialChargeFx.fill = fillCircle;
    }
    const fx = this.specialChargeFx;
    const p = Phaser.Math.Clamp(progress, 0, 1);
    fx.outer.setPosition(this.player.x, this.player.y)
      .setRadius(44 + p * 28)
      .setStrokeStyle(4 + p * 4, fx.color, 0.25 + p * 0.55)
      .setAlpha(0.6 + 0.4 * Math.abs(Math.sin(this.time.now * 0.02)));
    fx.inner.setPosition(this.player.x, this.player.y)
      .setRadius(40 + p * 20)
      .setStrokeStyle(2 + p * 3, 0xffffff, 0.3 + p * 0.55);
    // 蓄力动画：武器自动瞄准最近敌人（与实际发射方向一致），随充能放大 + 抖动，尖端能量团膨胀
    const baseAngle = this.computeAimAngle(this.player.x, this.player.y);
    fx.weapon.setPosition(this.player.x, this.player.y)
      .setRotation(baseAngle + Math.sin(this.time.now * 0.022) * 0.1)
      .setScale(0.45 + p * 0.65);
    fx.tipGlow.setScale(1 + p * 2.4).setAlpha(0.5 + p * 0.5);
    fx.tipCore.setScale(1 + p * 2);
    // 充能进度：持久化圆随进度膨胀
    fx.fill.setPosition(this.player.x, this.player.y)
      .setRadius(6 + p * 30)
      .setAlpha(0.08 + p * 0.15);
    // 蓄力进度全部由环的半径/亮度表达（原来这里还有一条「蓄力中」飘字）：
    // 环越亮越粗 = 越接近满蓄，不再需要读数文本。
  }

  /** 蓄力满后的脉冲提示状态：武器和环脉冲闪烁，提示玩家释放触发特殊攻击 */
  private updateSpecialChargePulse(): void {
    const fx = this.specialChargeFx;
    if (!fx) return;
    // 蓄力完成的瞬间音（一次），语义同 Chemic budong=射线蓄力完成
    if (!this.chargePulseSounded) {
      this.chargePulseSounded = true;
      this.playSfx('charge');
    }
    const pulse = Math.sin(this.time.now * 0.012) * 0.5 + 0.5;
    fx.outer.setAlpha(0.7 + pulse * 0.3)
      .setStrokeStyle(8, fx.color, 0.7 + pulse * 0.3);
    fx.inner.setAlpha(0.5 + pulse * 0.5);
    const baseAngle = this.computeAimAngle(this.player.x, this.player.y);
    fx.weapon.setPosition(this.player.x, this.player.y)
      .setRotation(baseAngle + Math.sin(this.time.now * 0.03) * 0.06)
      .setScale(1.05 + pulse * 0.1);
    fx.tipGlow.setScale(3 + pulse * 1.2).setAlpha(0.7 + pulse * 0.3);
    fx.tipCore.setScale(2.5 + pulse * 0.8);
    fx.fill.setPosition(this.player.x, this.player.y)
      .setRadius(36 + pulse * 4).setAlpha(0.15 + pulse * 0.12);
    // 蓄力满的信号：环与尖端从武器色转成完成色（青绿）+ 白芯闪烁。
    // 原来这里写一条「蓄力完成 · 释放」飘字，现在只靠颜色与脉冲表达。
    const ready = gameState.freeElectrons > 0 ? 0x5cffb1 : 0xd8f4ff;
    fx.outer.setStrokeStyle(9 + pulse * 3, ready, 0.85 + pulse * 0.15);
    fx.inner.setStrokeStyle(4, 0xffffff, 0.6 + pulse * 0.4);
    fx.tipCore.setFillStyle(ready, 1);
  }

  /** 清除蓄力视觉；burst=true 时播放充能完成爆闪 */
  private clearSpecialChargeFx(burst: boolean): void {
    const fx = this.specialChargeFx;
    this.specialChargeFx = null;
    if (fx) {
      if (burst) {
        const flash = this.ephemeralFx(this.add.circle(fx.outer.x, fx.outer.y, fx.outer.radius, fx.color, 0.5)
          .setBlendMode(Phaser.BlendModes.ADD).setDepth(110), 240 + 200);
        this.tweens.add({
          targets: flash,
          scale: { from: 0.8, to: 2.6 },
          alpha: 0,
          duration: 240,
          onComplete: () => flash.destroy()
        });
        this.playTone(920, 0.09, 'sine', 0.05);
      }
      [fx.outer, fx.inner, fx.weapon, fx.tipGlow, fx.tipCore, fx.fill].forEach((o) => {
        this.ephemeralFx(o, 150 + 200);
        this.tweens.add({
          targets: o,
          alpha: 0,
          scale: 1.25,
          duration: 150,
          onComplete: () => o.destroy()
        });
      });
    }
    // 通知移动端攻击按钮：特殊攻击触发 / 蓄力取消
    emit('special', { phase: burst ? 'fire' : 'cancel' });
  }

  /** 特殊攻击：长按攻击键触发，无冷却；消耗全部自由电子强化。 */
  private specialAttack(): void {
    // 自由电子不足：硬性禁用（节流反馈，防移动端直接释放的漏网路径）
    if (gameState.freeElectrons <= 0) {
      if (this.specialDenyHintTimer <= 0) {
        this.specialDenyHintTimer = 0.9;
        this.feedbackPop(this.player.x, this.player.y - 88, 0x94A3B8, 1);
        this.pulseHud('electron');
        this.playSfx('deny');
        this.playTone(200, 0.05, 'sine', 0.03);
      }
      return;
    }
    // 消耗自由电子强化特殊攻击（单次上限 P.combat.specialMaxConsume）：
    // 伤害 +25%/颗；氧化态下每颗使命中额外夺取 1 颗电子
    // 重击：从这里开始，本次攻击的命中定格走 0.16（见 applyFeedback）
    const consumed = Math.min(gameState.freeElectrons, P.combat.specialMaxConsume);
    gameState.freeElectrons -= consumed;
    if (consumed > 0) {
      this.feedbackElectron(this.player.x, this.player.y - 62, -consumed, 0x67E8F9, true);
      this.feedbackPop(this.player.x, this.player.y - 88, 0x67E8F9, 1);
      this.pulseHud('electron');
      this.playTone(1200, 0.08, 'square', 0.05);
    }
    const weapon = getWeapon(gameState.currentWeapon);
    const px = this.player.x;
    const py = this.player.y;
    const cam = this.cameras.main;
    const margin = 60;
    const inView = (x: number, y: number): boolean =>
      x >= cam.scrollX - margin && x <= cam.scrollX + cam.width + margin &&
      y >= cam.scrollY - margin && y <= cam.scrollY + cam.height + margin;
    const candidates = this.enemies
      .filter((e) => e.view.visible && inView(e.view.x, e.view.y))
      .map((e) => ({ x: e.view.x, y: e.view.y, enemy: e }));
    if (this.boss?.view.visible && inView(this.boss.view.x, this.boss.view.y)) {
      candidates.push({ x: this.boss.view.x, y: this.boss.view.y, enemy: null as unknown as RuntimeEnemy });
    }
    const target = candidates.sort(
      (a, b) => Phaser.Math.Distance.Between(px, py, a.x, a.y) -
                Phaser.Math.Distance.Between(px, py, b.x, b.y)
    )[0];
    const aimAngle = target
      ? Phaser.Math.Angle.Between(px, py, target.x, target.y)
      : Math.atan2(this.lastDirection.y, this.lastDirection.x);
    if (weapon.type === 'ranged') {
      // 重击（特殊攻击）：远程特殊攻击在开火瞬间给一次重击定格，与近战 spinSlash 对齐
      this.applyHitStop(HEAVY_HIT_STOP);
      this.cameraShake(90, 0.0024);
      hapticStrike('heavy');
      this.laserAttack(aimAngle, consumed);
      // 祝福「多相催化」：特殊攻击额外发射弹体
      this.fireMultiProjectiles(px, py, aimAngle, target?.enemy ?? null);
    } else {
      this.spinSlash(consumed);
    }
    // 祝福「分子壁垒」：特殊攻击在朝向方向生成护盾墙，阻挡敌方弹幕
    const wallBoon = this.boonValue('c-sp-wall');
    if (wallBoon > 0) {
      this.spawnShieldWall(aimAngle, wallBoon);
    }
    // 祝福「腐蚀扩散」：特殊攻击在命中处留下酸池（范围内每秒夺取电子）
    if (this.boonCorrodeDps > 0) {
      const cx = target ? target.x : px + Math.cos(aimAngle) * 160;
      const cy = target ? target.y : py + Math.sin(aimAngle) * 160;
      this.spawnMist(cx, cy, this.boonCorrodeDps * this.boonSpecialElectronMult, 0x5cffb1, P.boon.corrodeRadius * this.boonSpecialAoeMult, 5);
    }
    // 角色动画反馈：特殊攻击期间电子轨道进入爆发状态
    this.setPlayerOrbitState('special', 0.9);
  }

  /**
   * 祝福「多相催化」：沿 aimAngle 均匀扇出 n 发弹体。
   * 近战挥斩与远程激光共用此出口 —— 原先只有远程分支会补射，近战拿到该祝福等于空选。
   */
  private fireMultiProjectiles(px: number, py: number, aimAngle: number, target: RuntimeEnemy | null): void {
    const multiCount = this.boonValue('cat-sp-multi');
    if (multiCount <= 0) return;
    const spread = 0.25;
    for (let i = 0; i < multiCount; i += 1) {
      const extraAngle = aimAngle + (i - (multiCount - 1) / 2) * spread;
      const ex = px + Math.cos(extraAngle) * 34;
      const ey = py + Math.sin(extraAngle) * 34;
      const speed = 600;
      this.projectiles.push({
        x: ex, y: ey,
        vx: Math.cos(extraAngle) * speed,
        vy: Math.sin(extraAngle) * speed,
        target,
        bossTarget: false,
        color: 0xa78bfa, glow2R: 12, glow2StrokeW: 2, glowR: 8,
        r: 4, bodyColor: 0xa78bfa, strokeW: 2, strokeColor: 0xffffff
      });
    }
  }

  /** 祝福「分子壁垒」：生成一面持续 seconds 秒的护盾墙（垂直朝向 aimAngle）。 */
  private spawnShieldWall(aimAngle: number, seconds: number): void {
    const px = this.player.x;
    const py = this.player.y;
    const angle = aimAngle + Math.PI / 2; // 墙面垂直于攻击方向
    const w = 300;
    const h = 190;
    const wx = px + Math.cos(aimAngle) * 175;
    const wy = py + Math.sin(aimAngle) * 175;
    // 用户 m18021 第 1 条：护盾墙由 updateShieldWalls 回收（位于 update() 早退之后）；补墙钟兜底。
    const view = this.ephemeralFx(this.add.rectangle(wx, wy, w, h, 0x67e8f9, 0.12)
      .setStrokeStyle(3, 0x67e8f9, 0.8)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(90)
      .setRotation(angle), seconds * 1000 + 500);
    this.tweens.add({ targets: view, alpha: { from: 0, to: 1 }, duration: 140 });
    this.shieldWalls.push({ x: wx, y: wy, angle, halfW: w / 2, halfH: h / 2, view, ttl: seconds });
    this.tweens.add({
      targets: view,
      scaleX: { from: 0.7, to: 1.04 },
      scaleY: { from: 1.1, to: 0.96 },
      duration: 200,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.inOut'
    });
  }

  private meleeAttack(baseDamage: number, boost = 0): void {
    // 挥刀瞬间无敌（用户 m17949）：覆盖到收招之前，约 0.18s。
    this.playerSwingIFrameTimer = Math.max(this.playerSwingIFrameTimer, 0.18);
    const px = this.player.x;
    const py = this.player.y;
    const color = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    // 普攻长度只吃武器等级/形态，不乘 boonSpecialAoeMult —— 那是等离子体
    // 「特殊攻击范围 +50%」的专用倍率（v0.2.2 从 boonAoeMult 分离，本就只为
    // 不再误伤普攻）。此处漏改，导致拿到该祝福时普攻范围也一起变大。
    const bladeLen = getWeapon(gameState.currentWeapon).range * this.weaponMods.rangeMult;
    const sweepHalf = Math.PI / 2; // 总扫角 180°

    // 自动朝向视野内最近的敌人（含 Boss），无目标时退回移动方向
    let aimAngle = Math.atan2(this.lastDirection.y, this.lastDirection.x);
    const cam = this.cameras.main;
    const margin = 60;
    let nearestDist = Number.POSITIVE_INFINITY;
    const inView = (x: number, y: number): boolean =>
      x >= cam.scrollX - margin && x <= cam.scrollX + cam.width + margin &&
      y >= cam.scrollY - margin && y <= cam.scrollY + cam.height + margin;
    for (const enemy of this.enemies) {
      if (!enemy.view.visible || !inView(enemy.view.x, enemy.view.y)) continue;
      const d = Phaser.Math.Distance.Between(px, py, enemy.view.x, enemy.view.y);
      if (d < nearestDist) {
        nearestDist = d;
        aimAngle = Phaser.Math.Angle.Between(px, py, enemy.view.x, enemy.view.y);
      }
    }
    if (this.boss?.view.visible && inView(this.boss.view.x, this.boss.view.y)) {
      const d = Phaser.Math.Distance.Between(px, py, this.boss.view.x, this.boss.view.y);
      if (d < nearestDist) aimAngle = Phaser.Math.Angle.Between(px, py, this.boss.view.x, this.boss.view.y);
    }
    const angle = aimAngle;
    const hitDirectionX = Math.cos(angle) * 500;
    const hitDirectionY = Math.sin(angle) * 500;

    // 命中判定：剑刃横扫扇形内的所有敌人（仅针对敌人主体）
    const withinArc = (x: number, y: number, maxDist: number): boolean => {
      const dist = Phaser.Math.Distance.Between(px, py, x, y);
      if (dist > maxDist) return false;
      const a = Phaser.Math.Angle.Between(px, py, x, y);
      return Math.abs(Phaser.Math.Angle.Wrap(a - angle)) <= sweepHalf;
    };
    let hitCount = 0;
    for (const enemy of this.enemies) {
      if (!enemy.view.visible) continue;
      if (!withinArc(enemy.view.x, enemy.view.y, bladeLen + 22 + enemy.view.displayWidth / 2)) continue;
      const mode = gameState.mode;
      // 命中点沿挥砍方向略微外推，保证目标电子选择有明确方向
      const hx = enemy.view.x + Math.cos(angle) * 10;
      const hy = enemy.view.y + Math.sin(angle) * 10;
      if (enemy.orbit && enemy.enteredCombat && mode === 'oxidized') {
        this.oxidizeInteraction(enemy, hx, hy);
      } else if (enemy.orbit && enemy.enteredCombat && mode === 'reduced') {
        this.reduceInteraction(enemy, hx, hy);
      } else {
        this.registerHit(enemy, hitDirectionX, hitDirectionY);
      }
      this.impactHitAt(enemy.view.x, enemy.view.y, angle, color);
      hitCount += 1;
    }
    if (this.boss?.view.visible && withinArc(this.boss.view.x, this.boss.view.y, bladeLen + 80)) {
      this.hitBoss(Math.round(baseDamage * (1 + boost / 100)), this.boss.view.x, this.boss.view.y);
      this.impactHitAt(this.boss.view.x, this.boss.view.y, angle, color);
      hitCount += 1;
    }
    if (hitCount > 0) {
      // 普攻命中定格：固定 LIGHT_HIT_STOP，每次挥砍只产生一次、与命中数量无关（特殊攻击走 spinSlash 的 HEAVY_HIT_STOP）。
      this.applyHitStop(LIGHT_HIT_STOP);
      this.cameraShake(90, 0.0024);
      // 近战结算一次可能命中多目标：用 heavy 档（硬起音 + 回弹），不是逐目标的轻击
      hapticStrike('heavy');
      // 打击音效偏重中低频，避免“轻飘飘”
      this.playSfx('hit-heavy');
      // 击中时玩家轻微前冲，强化“我砍到了”的实体感；重击（特殊攻击）前冲更远
      // 用户 m17949：刀的前冲冲量太大，减 50%（10 → 5，约 39px）
      this.lungePlayer(angle, 5);
      // 碳键护甲：攻击命中生成护盾，先于 EHP 吸收伤害（受护盾上限约束，避免无限回血）
      if (this.boonShieldHeal > 0) {
        this.gainShield(this.boonShieldHeal, 'attack');
      }
    }

    // 光剑视觉：多层剑刃绕玩家横扫（激光切割效果）
    const container = this.add.container(px, py).setDepth(100).setBlendMode(Phaser.BlendModes.ADD);
    const drawBlade = (g: Phaser.GameObjects.Graphics, len: number, w: number, c: number, a: number): void => {
      g.fillStyle(c, a);
      g.fillRoundedRect(-2, -w / 2, len + 2, w, w / 2);
      g.fillCircle(0, 0, w / 2);
      g.fillCircle(len, 0, w / 2);
    };
    const glowOuter = this.add.graphics();
    drawBlade(glowOuter, bladeLen - 6, 22, color, 0.3);
    const glowMid = this.add.graphics();
    drawBlade(glowMid, bladeLen - 2, 11, color, 0.7);
    const core = this.add.graphics();
    drawBlade(core, bladeLen, 5, 0xffffff, 1);
    const tipGlow = this.add.circle(bladeLen, 0, 11, color, 0.8);
    const tipCore = this.add.circle(bladeLen, 0, 4.5, 0xffffff, 1);
    container.add([glowOuter, glowMid, core, tipGlow, tipCore]);
    container.rotation = angle - sweepHalf;

    // 激光嗡鸣颤动
    this.tweens.add({
      targets: [core, tipCore],
      scaleX: { from: 0.96, to: 1.04 },
      scaleY: { from: 0.9, to: 1.1 },
      alpha: { from: 0.92, to: 1 },
      duration: 55,
      yoyo: true,
      repeat: 3
    });
    this.tweens.add({ targets: [tipGlow, glowMid], scale: { from: 0.9, to: 1.15 }, alpha: { from: 0.7, to: 1 }, duration: 70, yoyo: true, repeat: 2 });

    // 横扫动画（减慢速度：从 150ms 延长至 240ms）
    this.tweens.add({
      targets: container,
      rotation: angle + sweepHalf,
      duration: 240,
      ease: 'Sine.out'
    });
    this.tweens.add({ targets: container, alpha: 0, duration: 210, delay: 90 });
    this.time.delayedCall(310, () => container.destroy());

    // 光剑拖尾：横扫过程中每隔 20ms 在当前位置生成残影
    let lastTrailAngle = angle - sweepHalf;
    const trailTimer = this.time.addEvent({
      delay: 20,
      repeat: 10,
      callback: () => {
        const curRot = container.rotation;
        const trail = this.ephemeralFx(this.add.graphics().setDepth(99).setBlendMode(Phaser.BlendModes.ADD), 280 + 200);
        const segLen = bladeLen;
        trail.lineStyle(3, color, 0.45);
        trail.beginPath();
        trail.moveTo(px + Math.cos(lastTrailAngle) * 18, py + Math.sin(lastTrailAngle) * 18);
        trail.lineTo(px + Math.cos(lastTrailAngle) * segLen, py + Math.sin(lastTrailAngle) * segLen);
        trail.strokePath();
        trail.lineStyle(6, color, 0.18);
        trail.beginPath();
        trail.moveTo(px + Math.cos(lastTrailAngle) * 14, py + Math.sin(lastTrailAngle) * 14);
        trail.lineTo(px + Math.cos(lastTrailAngle) * (segLen - 4), py + Math.sin(lastTrailAngle) * (segLen - 4));
        trail.strokePath();
        this.tweens.add({
          targets: trail,
          alpha: 0,
          duration: 280,
          onComplete: () => trail.destroy()
        });
        lastTrailAngle = curRot;
      }
    });
    this.time.delayedCall(300, () => trailTimer.remove());

    this.playSfx('swing');
  }

  /** 切割亮线：白芯 + 彩色辉光两层光痕粒子，squash 成细长条并旋转到垂直于挥砍的方向。
   *  注意 rot 的语义：粒子 squash 后长轴是**局部 +Y**（竖直），屏幕方向 = 90° + rot，
   *  所以要让长轴落在 perp 上就得写 `rot = angle`（而非 perp，那样会再转 90° 变成顺着刀刃）。
   *  该约定已用 0°/45°/90°/-45° 四根标尺截图实测确认。
   *  这是「挥砍方向」的唯一定位线索，必须锐利。
   *  （原先还在切割线两侧各发一团逸散光雾；整套雾气系统按用户要求移除后，这里只剩光痕。） */
  private impactHitAt(x: number, y: number, angle: number, color: number): void {
    const core = this.fx.opts();
    core.tint = 0xffffff;
    core.rot = angle;
    core.sx = 0.125;             // 24px 纹理 × s0=3 ≈ 72 长，squash 后约 9 宽
    core.s0 = 3;
    core.s1 = 3.5;
    core.a0 = 1;
    core.a1 = 0;
    core.life = 0.15;
    this.fx.particle(FX_TEX.glow, x, y, core);
    const halo = this.fx.opts();
    halo.tint = color;
    halo.rot = angle;
    halo.sx = 0.24;
    halo.s0 = 2.7;
    halo.s1 = 3.2;
    halo.a0 = 0.7;
    halo.a1 = 0;
    halo.life = 0.15;
    this.fx.particle(FX_TEX.glow, x, y, halo);
  }

  private rangedAttack(baseDamage: number, target: { x: number; y: number; enemy?: RuntimeEnemy; boss?: boolean } | undefined, boost = 0): void {
    this.playSfx('charge'); // 语义同 Chemic castSpell=释放法术弹幕
    const px = this.player.x + this.lastDirection.x * 34;
    const py = this.player.y + this.lastDirection.y * 34;
    const angle = target
      ? Phaser.Math.Angle.Between(this.player.x, this.player.y, target.x, target.y)
      : Math.atan2(this.lastDirection.y, this.lastDirection.x);
    const color = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;

    const vx = Math.cos(angle) * 720;
    const vy = Math.sin(angle) * 720;
    this.projectiles.push({
      x: px, y: py,
      vx, vy,
      target: target?.enemy ?? null,
      bossTarget: !!target?.boss,
      boost: boost || undefined,
      color, glow2R: 18, glow2StrokeW: 2.5, glowR: 12,
      r: 5, bodyColor: 0xfde047, strokeW: 3, strokeColor: 0xffffff
    });

    // 开火瞬间的「一口气」：枪口焰 + 定向喷溅 + 冲击环 + 尘埃，四层都在同一帧起势，
    // 之后才交给弹体飞行。只加视觉不加时长——普攻节奏不能被打击感拖慢。
    this.muzzleFlash(px, py, angle, color);
    // 普攻命中定格：远程普攻与近战一致，每次攻击只产生一次、与命中数量无关
    this.applyHitStop(LIGHT_HIT_STOP);
    this.cameraShake(70, 0.0011);
    this.playSfx('cast');
    // 炮（远程）没有前冲，改为反向后坐力（m17673）：开火瞬间把玩家沿开火反方向推开。
    // 距离 6 → peak 660px/s、约 47px 后坐；近战仍是向前 lungePlayer(angle, 10)。
    this.lungePlayer(angle + Math.PI, 6);
  }

  /**
   * 枪口焰（用户 m04687「炮普攻发射瞬间打击感需要增强」）。
   *
   * 只做“发射”这一瞬：白核爆点 → 扇形碎屑沿射向抛射 → 冲击环扩散 → 一小团后坐尘埃。
   * 强度刻意压在一个普攻之内：碎屑 10 粒、环 160ms，连续开火时不会糊成一片白。
   */
  private muzzleFlash(x: number, y: number, angle: number, color: number): void {
    const glint = this.fxKit?.glint;
    const parts = this.fxKit?.particles;
    if (!glint || !parts) return;
    glint.pop(x, y, 0xffffff, 24, 'G1', { alpha: 0.92, durationMs: 90, scaleTo: 1.7, depth: 9, ease: 'Expo.out' });
    glint.pop(x, y, color, 30, 'G1', { alpha: 0.5, durationMs: 150, scaleTo: 2.4, depth: 8, ease: 'Expo.out' });
    glint.ring(x, y, 5, 34, color, { durationMs: 160, alpha: 0.6, lineWidth: 2, depth: 8 });
    parts.debrisCone(x, y, angle, 0.42, 10, color, { size: 74, speed: 4.4, life: 0.18 });
    parts.dust(x - Math.cos(angle) * 6, y - Math.sin(angle) * 6, 4, color, { size: 54, speed: 0.7, life: 0.45 });
  }

  /** 炮特殊攻击：持续激光束，由细到粗（最宽约 50px），持续伤害并短距击退敌人。
   *  electronBoost = 消耗的自由电子数：氧化态下首个接触的敌人与 Boss 各额外被夺取该数量的电子。 */
  private laserAttack(angle: number, electronBoost = 0): void {
    const color = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    const oxidizedBoost = electronBoost > 0 && gameState.mode === 'oxidized';
    this.playSfx('spray'); // 语义同 Chemic castRay=释放射线
    // 炮的特殊攻击同样是「炮」：起手给一次反向后坐（与 rangedAttack 同源，m17673）。
    this.lungePlayer(angle + Math.PI, 6);
    const beamLen = 2400;
    const totalMs = 700;
    const tickMs = 60;
    const pushForce = 140; // 沿光束方向的持续击退
    const interacted = new Set<RuntimeEnemy>();
    let bossStealDone = false;
    // 全局伤害预算：整段激光对束内最近敌人逐层击破电子层，命中时机从稀疏到密集；
    // §2.1 氧化态会把预算按出伤倍率提高（最多 9 层），打满后剩余时间仅击退、不再伤害。
    const baseHitFractions = [0.22, 0.39, 0.56, 0.69, 0.79];
    const tickBudget = Math.max(5, Math.min(9, Math.round(5 * this.electronState.damageMult * this.gearDamageMult * this.weaponMods.damageMult)));
    const hitFractions = baseHitFractions.concat([0.84, 0.88, 0.92, 0.95].slice(0, tickBudget - 5));
    let nextHit = 0;
    let dx = Math.cos(angle);
    let dy = Math.sin(angle);

    // 多层激光视觉：外发光 / 中段 / 白核（宽度随时间增长）
    const container = this.add.container(this.player.x, this.player.y)
      .setDepth(100).setBlendMode(Phaser.BlendModes.ADD);
    const mkRect = (height: number, fill: number, alpha: number): Phaser.GameObjects.Rectangle =>
      this.add.rectangle(0, 0, beamLen, height, fill, alpha).setOrigin(0, 0.5);
    const glowOuter = mkRect(30, color, 0.28);
    const glowMid = mkRect(16, color, 0.6);
    const core = mkRect(5, 0xffffff, 0.95);
    container.add([glowOuter, glowMid, core]);
    container.setRotation(angle);

    // 激光由细到粗：外 6→50px，中 4→28px，核 2→8px（smoothstep）；电子强化按颗加宽
    const beamWidthMult = (1 + 0.12 * electronBoost) * this.boonSpecialAoeMult * this.weaponMods.aoeMult;
    const grow = (p: number): void => {
      const e = p * p * (3 - 2 * p);
      glowOuter.setDisplaySize(beamLen, (6 + 44 * e) * beamWidthMult);
      glowMid.setDisplaySize(beamLen, (4 + 24 * e) * beamWidthMult);
      core.setDisplaySize(beamLen, (2 + 6 * e) * beamWidthMult);
    };
    grow(0);

    // 光束跟随玩家移动
    const followEvent = this.time.addEvent({
      delay: 16,
      repeat: Math.ceil(totalMs / 16),
      callback: () => container.setPosition(this.player.x, this.player.y)
    });

    // 伤害 / 击退 / 变粗 tick（Phaser 回调不传参；用本地计数器推进进度，避免 getProgress 首帧即满）
    const totalTicks = Math.floor(totalMs / tickMs) + 1;
    let tickCount = 0;
    const tickEvent = this.time.addEvent({
      delay: tickMs,
      repeat: Math.floor(totalMs / tickMs),
      callback: () => {
        tickCount += 1;
        const p = Math.min(1, tickCount / totalTicks);
        grow(p);
        // 祝福「分子间力」：激光自动追踪最近敌人
        if (this.hasBoon('cat-sp-homing')) {
          let best: RuntimeEnemy | null = null;
          let bestDist = Number.POSITIVE_INFINITY;
          for (const enemy of this.enemies) {
            if (!enemy.view.visible) continue;
            const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
            if (d < bestDist) {
              bestDist = d;
              best = enemy;
            }
          }
          const targetAngle = best
            ? Phaser.Math.Angle.Between(this.player.x, this.player.y, best.view.x, best.view.y)
            : this.boss?.view.visible
              ? Phaser.Math.Angle.Between(this.player.x, this.player.y, this.boss.view.x, this.boss.view.y)
              : angle;
          angle = Phaser.Math.Angle.RotateTo(angle, targetAngle, 0.14);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          container.setRotation(angle);
        }
        const halfW = (3 + 22 * p) * beamWidthMult; // 光束半宽（AOE 倍率 + 电子强化按颗加宽）
        let hit = false;
        // 本次 tick 是否存在伤害时机（命中时机会越靠越密）
        const prevHit = nextHit;
        while (nextHit < hitFractions.length && p >= hitFractions[nextHit]) nextHit += 1;
        const isDamageTick = nextHit > prevHit;
        // 束内最近敌人（供本 tick 结算 1 点全球伤害）
        let nearestEnemy: RuntimeEnemy | null = null;
        let nearestDist = Number.POSITIVE_INFINITY;
        for (const enemy of this.enemies) {
          if (!enemy.view.visible) continue;
          const rx = enemy.view.x - this.player.x;
          const ry = enemy.view.y - this.player.y;
          const t = Math.max(0, Math.min(1, (rx * dx + ry * dy) / beamLen));
          const projX = this.player.x + t * dx * beamLen;
          const projY = this.player.y + t * dy * beamLen;
          const dist = Phaser.Math.Distance.Between(enemy.view.x, enemy.view.y, projX, projY);
          if (dist > halfW + enemy.view.displayWidth / 2) continue;
          hit = true;
          // 首次接触到光束的敌人触发一次氧化/还原互动（不计入 5 点预算）
          if (!interacted.has(enemy) && enemy.orbit && enemy.enteredCombat) {
            interacted.add(enemy);
            const mode = gameState.mode;
            if (mode === 'oxidized') this.oxidizeInteraction(enemy, enemy.view.x, enemy.view.y);
            else this.reduceInteraction(enemy, enemy.view.x, enemy.view.y);
            this.onSpecialHit(enemy, enemy.view.x, enemy.view.y);
            // 特殊强化：额外夺取电子
            if (oxidizedBoost) this.stealElectrons(enemy, electronBoost, '#67E8F9');
          }
          // 无论是否有伤害，束内持续短距离击退（沿光束方向）
          enemy.pushX += dx * pushForce;
          enemy.pushY += dy * pushForce;
          if (dist < nearestDist) {
            nearestDist = dist;
            nearestEnemy = enemy;
          }
        }
        // 伤害时机：激光每次结算抵消束内最近敌人 1 颗轨道电子（纯电子体系不再有血量层）
        if (isDamageTick) {
          const theme = color === 0xff8a4c ? '#FF8A4C' : '#FDE047';
          if (nearestEnemy) {
            this.damageEnemy(nearestEnemy, 1);
            this.damageImpact(nearestEnemy.view.x, nearestEnemy.view.y - 26, 1, theme);
          } else if (this.boss?.view.visible) {
            const rx = this.boss.view.x - this.player.x;
            const ry = this.boss.view.y - this.player.y;
            const t = Math.max(0, Math.min(1, (rx * dx + ry * dy) / beamLen));
            const projX = this.player.x + t * dx * beamLen;
            const projY = this.player.y + t * dy * beamLen;
            if (Phaser.Math.Distance.Between(this.boss.view.x, this.boss.view.y, projX, projY) < (60 + 30 * p) * this.boonSpecialAoeMult) {
              hit = true;
              this.hitBoss(1, this.boss.view.x, this.boss.view.y);
              // 特殊强化：整段光束对 Boss 一次性额外夺取
              if (oxidizedBoost && !bossStealDone) {
                bossStealDone = true;
                this.stealBossElectrons(this.boss, electronBoost);
              }
            }
          }
        } else if (this.boss?.view.visible) {
          const rx = this.boss.view.x - this.player.x;
          const ry = this.boss.view.y - this.player.y;
          const t = Math.max(0, Math.min(1, (rx * dx + ry * dy) / beamLen));
          const projX = this.player.x + t * dx * beamLen;
          const projY = this.player.y + t * dy * beamLen;
          if (Phaser.Math.Distance.Between(this.boss.view.x, this.boss.view.y, projX, projY) < (60 + 30 * p) * this.boonSpecialAoeMult) {
            hit = true;
          }
        }
        if (hit && tickCount % 4 === 0) {
          this.cameraShake(70, 0.0015);
          // 震动不在这里逐 tick 触发：激光是持续判定，逐 tick 震动会连成一片；
          // 真正的命中反馈统一由下面的 hitCount 结算给一次 light。
        }
      }
    });

    this.time.delayedCall(totalMs, () => {
      this.ephemeralFx(container, 140 + 200);
      this.tweens.add({ targets: container, alpha: 0, duration: 140, onComplete: () => container.destroy() });
    });
    this.time.delayedCall(totalMs + 170, () => {
      followEvent.remove();
      tickEvent.remove();
    });
    // 音效：连续释放时音量渐强（端点来自 CAST_RAMP 配置，不写死在循环里）
    const sfxCount = 9;
    for (let i = 0; i < sfxCount; i++) {
      const t = i / (sfxCount - 1); // 0→1
      this.time.delayedCall(Math.round(totalMs * t), () => {
        this.playSfx('cast', { volume: castRampVolume(t) });
      });
    }
    this.time.delayedCall(Math.round(totalMs * 0.6), () => this.playSfx('hit-light'));
  }

  /** 刀特殊攻击：360° 全周挥斩 3 次（沿用普攻光剑横扫视觉 + 火花特效）。
   *  electronBoost = 消耗的自由电子数：伤害 +25%/颗、范围 +12%/颗；氧化态下命中额外夺取该数量的电子。 */
  private spinSlash(electronBoost = 0): void {
    // 特殊攻击（旋斩）全程偏长，无敌窗口覆盖三斩的前两段（用户 m17949）。
    this.playerSwingIFrameTimer = Math.max(this.playerSwingIFrameTimer, SPIN_SLASH_IFRAME_SEC);
    const color = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    const oxidizedBoost = electronBoost > 0 && gameState.mode === 'oxidized';
    const bladeLen = getWeapon(gameState.currentWeapon).range * this.boonSpecialAoeMult * this.weaponMods.rangeMult * (1 + 0.12 * electronBoost);
    const baseDmg = 18 * (1 + 0.25 * electronBoost) * this.electronState.damageMult * this.reactionDamageMult();
    const sweepHalf = Math.PI; // 360° 全周
    const perSlashMs = SPIN_SLASH_SWEEP_MS;

    // 起始朝向：视野内最近敌人（仅决定横扫起点，360° 覆盖所有方向）
    let aimAngle = Math.atan2(this.lastDirection.y, this.lastDirection.x);
    let nearestTarget: RuntimeEnemy | null = null;
    {
      const cam = this.cameras.main;
      const margin = 60;
      let nearestDist = Number.POSITIVE_INFINITY;
      const inView = (x: number, y: number): boolean =>
        x >= cam.scrollX - margin && x <= cam.scrollX + cam.width + margin &&
        y >= cam.scrollY - margin && y <= cam.scrollY + cam.height + margin;
      for (const enemy of this.enemies) {
        if (!enemy.view.visible || !inView(enemy.view.x, enemy.view.y)) continue;
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestTarget = enemy;
          aimAngle = Phaser.Math.Angle.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
        }
      }
      if (this.boss?.view.visible && inView(this.boss.view.x, this.boss.view.y)) {
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.boss.view.x, this.boss.view.y);
        if (d < nearestDist) aimAngle = Phaser.Math.Angle.Between(this.player.x, this.player.y, this.boss.view.x, this.boss.view.y);
      }
    }

    // 特殊攻击只前冲一次（每次攻击一个位移事件），不随三斩重复。
    let lunged = false;

    const runSlash = (delayMs: number): void => {
      this.time.delayedCall(delayMs, () => {
        const px = this.player.x;
        const py = this.player.y;
        // 特殊攻击祝福（裂变冲击/核聚变/等离子体）只在第一斩结算，避免三斩重复叠加
        const isFirstSlash = delayMs === 0;
        // ---- 命中：360° 范围内所有敌人（每斩命中一次）----
        let hitCount = 0;
        for (const enemy of this.enemies) {
          if (!enemy.view.visible) continue;
          const dist = Phaser.Math.Distance.Between(px, py, enemy.view.x, enemy.view.y);
          if (dist > bladeLen + 22 + enemy.view.displayWidth / 2) continue;
          const mode = gameState.mode;
          const angleTo = Phaser.Math.Angle.Between(px, py, enemy.view.x, enemy.view.y);
          if (enemy.orbit && enemy.enteredCombat && mode === 'oxidized') {
            this.oxidizeInteraction(enemy, enemy.view.x + Math.cos(angleTo) * 10, enemy.view.y + Math.sin(angleTo) * 10);
          } else if (enemy.orbit && enemy.enteredCombat && mode === 'reduced') {
            this.reduceInteraction(enemy, enemy.view.x + Math.cos(angleTo) * 10, enemy.view.y + Math.sin(angleTo) * 10);
          } else {
            const spectralBonus = 1 + this.getSpectralBonus(enemy);
            const finalDmg = baseDmg * spectralBonus;
            const removedElectrons = this.damageEnemy(enemy, finalDmg);
            this.damageImpact(enemy.view.x, enemy.view.y - 30, removedElectrons, color === 0xff8a4c ? '#FF8A4C' : '#FDE047');
            enemy.pushX += Math.cos(angleTo) * 150;
            enemy.pushY += Math.sin(angleTo) * 150;
          }
          if (isFirstSlash && enemy.enteredCombat) this.onSpecialHit(enemy, enemy.view.x, enemy.view.y);
          // 特殊强化：首斩命中额外夺取电子
          if (isFirstSlash && oxidizedBoost) this.stealElectrons(enemy, electronBoost, '#67E8F9');
          this.impactHitAt(enemy.view.x, enemy.view.y, angleTo, color);
          hitCount += 1;
        }
        if (this.boss?.view.visible) {
          const dist = Phaser.Math.Distance.Between(px, py, this.boss.view.x, this.boss.view.y);
          if (dist < bladeLen + 80) {
            this.hitBoss(baseDmg, this.boss.view.x, this.boss.view.y);
            // 特殊强化：首斩对 Boss 一次性额外夺取
            if (isFirstSlash && oxidizedBoost) this.stealBossElectrons(this.boss, electronBoost);
            this.impactHitAt(this.boss.view.x, this.boss.view.y, Phaser.Math.Angle.Between(px, py, this.boss.view.x, this.boss.view.y), color);
            hitCount += 1;
          }
        }
        if (hitCount > 0) {
          // 特殊攻击（重击）：定格 HEAVY_HIT_STOP；与普攻的 LIGHT_HIT_STOP 对照
          this.applyHitStop(HEAVY_HIT_STOP);
          this.cameraShake(90, 0.0024);
          hapticStrike('heavy');
          // 前冲与普攻同源、但更远；三斩只冲一次，避免位移叠成三段抖动
          if (!lunged) {
            lunged = true;
            this.lungePlayer(aimAngle, 16);
          }
        }

        // ---- 近战端祝福适配（与远程分支对齐；只在首斩结算，避免三斩叠加）----
        if (isFirstSlash) {
          // 多相催化：挥斩同时向外甩出 n 发弹体。原先只有远程分支补射，
          // 近战拿到这条祝福等于空选。
          this.fireMultiProjectiles(px, py, aimAngle, nearestTarget);
          // 分子间力：近战特殊是 360° 全周，本来就全方向命中，「追踪」无从谈起；
          // 取名称本义（分子间作用力＝吸引）改为把敌人朝玩家牵引，
          // 与挥斩自身的击退方向相反 —— 击退负责推开、牵引负责把散开的敌人聚拢回下一斩。
          if (this.hasBoon('cat-sp-homing')) {
            const pullRadius = bladeLen * 1.5;
            let pulled = 0;
            for (const enemy of this.enemies) {
              if (!enemy.view.visible) continue;
              const dist = Phaser.Math.Distance.Between(px, py, enemy.view.x, enemy.view.y);
              // < 24 跳过：已经贴在身上的不必再往回拽
              if (dist > pullRadius || dist < 24) continue;
              const pullAngle = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, px, py);
              enemy.pushX += Math.cos(pullAngle) * 300;
              enemy.pushY += Math.sin(pullAngle) * 300;
              pulled += 1;
            }
            if (pulled > 0) {
              // 吸附反馈：原为「从外向内收」的描边环，换成向中心聚拢的碎片
              // （shard 的初速方向即爆发方向，这里用 size 表达吸附半径）。
              this.shatterAt(px, py, 0xa78bfa, 14, { size: pullRadius * 1.6, life: 0.34, speed: 2.4, up: 0.2 });
            }
          }
        }

        // ---- 视觉：光剑从 aimAngle-180° 横扫到 aimAngle+180°（360°）----
        const container = this.add.container(px, py).setDepth(100).setBlendMode(Phaser.BlendModes.ADD);
        const drawBlade = (g: Phaser.GameObjects.Graphics, len: number, w: number, c: number, a: number): void => {
          g.fillStyle(c, a);
          g.fillRoundedRect(-2, -w / 2, len + 2, w, w / 2);
          g.fillCircle(0, 0, w / 2);
          g.fillCircle(len, 0, w / 2);
        };
        const glowOuter = this.add.graphics();
        drawBlade(glowOuter, bladeLen - 6, 22, color, 0.3);
        const glowMid = this.add.graphics();
        drawBlade(glowMid, bladeLen - 2, 11, color, 0.7);
        const core = this.add.graphics();
        drawBlade(core, bladeLen, 5, 0xffffff, 1);
        const tipGlow = this.add.circle(bladeLen, 0, 11, color, 0.8);
        const tipCore = this.add.circle(bladeLen, 0, 4.5, 0xffffff, 1);
        container.add([glowOuter, glowMid, core, tipGlow, tipCore]);
        container.rotation = aimAngle - sweepHalf;
        this.tweens.add({ targets: container, rotation: aimAngle + sweepHalf, duration: perSlashMs, ease: 'Sine.out' });
        this.tweens.add({ targets: container, alpha: 0, duration: 200, delay: perSlashMs - 160 });
        this.time.delayedCall(perSlashMs + 80, () => container.destroy());

        // ---- 旋风斩刀光残影：每帧绘制上一段到当前段的扇形，连成一片扫掠光带 ----
        let lastAngle = aimAngle - sweepHalf;
        const trailEvent = this.time.addEvent({
          delay: 24,
          repeat: Math.ceil(perSlashMs / 24),
          callback: () => {
            const cur = container.rotation;
            const a0 = Math.min(lastAngle, cur);
            const a1 = Math.max(lastAngle, cur);
            if (a1 - a0 > 0.005) {
              // 刀光扇形：内部填充 + 外缘亮线，缓慢淡出形成连续拖尾
              const seg = this.ephemeralFx(this.add.graphics().setDepth(99).setBlendMode(Phaser.BlendModes.ADD), 280 + 200);
              seg.fillStyle(color, 0.18);
              seg.beginPath();
              seg.moveTo(px, py);
              seg.arc(px, py, bladeLen, a0, a1, false);
              seg.closePath();
              seg.fillPath();
              seg.lineStyle(6, color, 0.4);
              seg.beginPath();
              seg.arc(px, py, bladeLen - 3, a0, a1, false);
              seg.strokePath();
              seg.lineStyle(3, 0xffffff, 0.28);
              seg.beginPath();
              seg.arc(px, py, bladeLen - 6, a0, a1, false);
              seg.strokePath();
              this.tweens.add({ targets: seg, alpha: 0, duration: 280, onComplete: () => seg.destroy() });
            }
            lastAngle = cur;
            // 少量火焰余烬
            const tipX = px + Math.cos(cur) * (bladeLen - 6);
            const tipY = py + Math.sin(cur) * (bladeLen - 6);
            const fire = this.ephemeralFx(this.add.circle(
              tipX + Phaser.Math.FloatBetween(-6, 6),
              tipY + Phaser.Math.FloatBetween(-6, 6),
              Phaser.Math.FloatBetween(4, 8),
              Phaser.Math.FloatBetween(0, 1) > 0.5 ? 0xfde047 : color,
              0.5
            ).setBlendMode(Phaser.BlendModes.ADD).setDepth(100), 240 + 200);
            const scatter = cur + Phaser.Math.FloatBetween(-0.8, 0.8);
            this.tweens.add({
              targets: fire,
              x: tipX + Math.cos(scatter) * Phaser.Math.FloatBetween(8, 22),
              y: tipY + Math.sin(scatter) * Phaser.Math.FloatBetween(8, 22),
              scale: { from: 0.4, to: 1.7 },
              alpha: 0,
              duration: this.fxRng.between(140, 240),
              onComplete: () => fire.destroy()
            });
          }
        });
        this.time.delayedCall(perSlashMs + 60, () => trailEvent.remove());

        this.playSfx('swing');
        if (hitCount > 0) this.playSfx('hit-light');
      });
    };
    runSlash(0);
    runSlash(SPIN_SLASH_INTERVAL_MS);
    runSlash(SPIN_SLASH_INTERVAL_MS * 2);
  }

  private updateProjectiles(delta: number): void {
    // 弹体 SDF 批在**本帧第一个消费者**处清空（玩家弹体先于敌方弹体绘制）；
    // 若等 updateEnemyProjectiles 再 begin 会把玩家弹体整帧擦掉
    //（轨道电子同款顺序坑，见 5c8ddeb）。
    this.shotBatch?.begin();
    this.projectiles = this.projectiles.filter((projectile) => {
      // B2-2b：弹体已数据化（view/glow/glow2 → x/y + 视觉参数），别名保持原代码可读
      const view = projectile;
      if (!projectile.target || !projectile.target.view.visible) {
        const nearest = this.enemies
          .filter((e) => e.view.visible && Phaser.Math.Distance.Between(view.x, view.y, e.view.x, e.view.y) < 200)
          .sort((a, b) =>
            Phaser.Math.Distance.Between(view.x, view.y, a.view.x, a.view.y) -
            Phaser.Math.Distance.Between(view.x, view.y, b.view.x, b.view.y)
          )[0];
        if (nearest) {
          projectile.target = nearest;
          projectile.bossTarget = false;
        } else if (this.boss?.view.visible && Phaser.Math.Distance.Between(view.x, view.y, this.boss.view.x, this.boss.view.y) < 300) {
          projectile.bossTarget = true;
        }
      }
      const aim: EnemyViewLike | undefined = projectile.bossTarget
        ? this.boss?.view
        : projectile.target?.view;
      if (aim && aim.visible) {
        const speed = Math.hypot(projectile.vx, projectile.vy);
        const targetAngle = Phaser.Math.Angle.Between(view.x, view.y, aim.x, aim.y);
        const currentAngle = Math.atan2(projectile.vy, projectile.vx);
        const nextAngle = Phaser.Math.Angle.RotateTo(currentAngle, targetAngle, delta * 7);
        projectile.vx = Math.cos(nextAngle) * speed;
        projectile.vy = Math.sin(nextAngle) * speed;
      }
      // 数据化后弹体无显示对象：出列即回收（filter 返回 false）
      const destroyProjectile = (): void => {};
      const hitRadius = 48 * this.boonAoeMult; // 弹体命中半径（受 AOE 倍率影响）
      const target = this.enemies.find((enemy) => enemy.view.visible && Phaser.Math.Distance.Between(view.x, view.y, enemy.view.x, enemy.view.y) < hitRadius);
      if (target) {
        const mode = gameState.mode;
        if (target.orbit && target.enteredCombat && mode === 'oxidized') {
          this.oxidizeInteraction(target, view.x, view.y);
        } else if (target.orbit && target.enteredCombat && mode === 'reduced') {
          this.reduceInteraction(target, view.x, view.y);
        } else {
          this.registerHit(target, projectile.vx, projectile.vy);
        }
        destroyProjectile();
        return false;
      }
      if (this.boss?.view.visible && Phaser.Math.Distance.Between(view.x, view.y, this.boss.view.x, this.boss.view.y) < 116) {
        this.hitBoss(
          Math.round(18 * (1 + (projectile.boost ?? 0) / 100)),
          view.x,
          view.y
        );
        destroyProjectile();
        return false;
      }
      if (view.x < 0 || view.x > this.worldWidth || view.y < 0 || view.y > this.worldHeight) {
        return false;
      }
      view.x += projectile.vx * delta;
      view.y += projectile.vy * delta;
      // SDF 绘制（B2-2b）：有效透明度复刻旧「fillAlpha × alpha 属性」乘积语义
      if (this.shotBatch) {
        const b = this.shotBatch;
        const now = this.time.now;
        const pulse = 0.5 + 0.4 * Math.sin(now * 0.04);
        const g2Scale = 1 + 0.15 * Math.sin(now * 0.05);
        const glow2Alpha = pulse * 0.2;
        b.disc(view.x, view.y, projectile.glow2R * g2Scale, projectile.color, 0.12 * glow2Alpha);
        if (projectile.glow2StrokeW > 0) {
          b.ring(view.x, view.y, projectile.glow2R * g2Scale, projectile.glow2StrokeW, projectile.color, 0.6 * glow2Alpha);
        }
        b.disc(view.x, view.y, projectile.glowR, projectile.color, 0.25 * entityGlow(0.15 + 0.1 * Math.sin(now * 0.02)));
        b.disc(view.x, view.y, projectile.r, projectile.bodyColor, 1);
        b.ring(view.x, view.y, projectile.r, projectile.strokeW, projectile.strokeColor, 1);
      }
      return true;
    });
  }

  private registerHit(target: RuntimeEnemy, vx: number, vy: number): void {
    const mode = gameState.mode;
    const baseDamage = mode === 'oxidized' ? 14 : 8;
    const spectralBonus = 1 + this.getSpectralBonus(target);
    const damage = baseDamage * spectralBonus;
    const hitX = target.view.x;
    const hitY = target.view.y;
    // 纯电子体系：命中直接作用于轨道电子。
    // 氧化态抵消 1 颗（重击/暴击/精英 2 颗）；还原态注入 1 颗（填满容量即惰化死亡）。
    // 纯电子体系下 damage 只是 14/8×谱系加成，`>= 60` 永不成立 ⇒ 改用精英判定。
    const heavy = target.isElite;
    const removed = mode === 'oxidized' ? this.annihilateEnemyElectrons(target, heavy ? 2 : 1) : 0;
    if (mode === 'reduced') this.injectEnemyElectron(target);
    hapticStrike('light');
    target.stunTimer = Math.max(target.stunTimer, mode === 'reduced' ? 1.4 : 0.18);
    const speed = Math.hypot(vx, vy) || 1;
    // 击退：敌人沿击中方向后退。原 5/10px 实测位移仅约 46/92px 且 `damage >= 60`
    // 在纯电子体系下几乎永不成立（baseDamage 只有 14/8），所以永远走轻击档 ——
    // 改为按精英/普通分档并整体加大（用户 m17598「击退距离太短」）。
    const knockPx = target.isElite ? 24 : 14;
    const nx = vx / speed;
    const ny = vy / speed;
    target.pushX += nx * knockPx * 60;
    target.pushY += ny * knockPx * 60;
    this.tweens.add({
      targets: target.view,
      x: target.view.x + nx * knockPx,
      y: target.view.y + ny * knockPx,
      duration: 100,
      ease: 'Quad.easeInOut',
      yoyo: true
    });
    // 命中白闪：半径跟随目标体宽，参数沿用改造前的手调值（alpha .55 / 110ms / ×1.4 / 线性）
    this.fxKit?.glint.pop(hitX, hitY, 0xffffff, target.view.displayWidth / 2 + 10, 'G1', {
      alpha: 0.55,
      scaleTo: 1.4,
      durationMs: 110,
      ttlMs: 110 + 200,
      depth: 5,
      ease: 'Linear'
    });
    this.pulseEnemyOrbit(target);
    // 受击变形：轻击轻挤压，重击（精英/大额伤害）挤压更明显
    const baseScale = target.view.scale;
    const deform = heavy ? 0.16 : 0.08;
    this.tweens.add({
      targets: target.view,
      scaleX: baseScale * (1 + deform),
      scaleY: baseScale * (1 - deform * 0.6),
      duration: heavy ? 180 : 110,
      ease: 'Cubic.out',
      yoyo: true
    });
    // 额外缩放冲击
    this.tweens.add({ targets: target.view, scale: { from: baseScale * (heavy ? 1.18 : 1.10), to: baseScale }, duration: heavy ? 160 : 110, ease: 'Cubic.out' });
    // 伤害浮字按敌人合并：光束多跳累加成一条，避免数字盖住战场
    // 无 HP 体系下浮字显示的是「电子增减量」而不是伤害点数
    this.addHitFeedback(target, mode === 'oxidized' ? removed : 1, mode === 'oxidized' ? '#FF8A4C' : mode === 'reduced' ? '#FDE047' : '#FFFFFF');
    // 反馈分层：普通命中保持克制（短定格 + 极轻屏震），精英命中才升级
    this.applyFeedback(hitTierFor(false, target.isElite));
    // 音高抖动：连续命中不出现机械的同一音高
    this.playTone(pitchJitter(220), 0.06, 'square', 0.07);
    if (mode === 'oxidized') {
      this.gainFreeElectronsWithFeedback(this.player.x, this.player.y - 62);
      this.spawnElectronFlow(hitX, hitY, this.player.x, this.player.y, 0x67e8f9, 6);
      this.playTone(880, 0.07, 'sine', 0.05);
    } else if (mode === 'reduced') {
      if (gameState.freeElectrons > 0) {
        gameState.freeElectrons -= 1;
        target.stunTimer = 1.4;
        this.spawnElectronFlow(this.player.x, this.player.y, hitX, hitY, 0xfde047, 6);
        this.feedbackElectron(this.player.x, this.player.y - 62, -1, 0xFDE047, true);
      }
      this.playTone(520, 0.07, 'sine', 0.05);
    }
    this.spawnReaction(hitX, hitY, target.kind === 'ranged' ? 'O' : 'C');
    if (!target.dead && target.orbit.count <= 0) this.breakLayerOrKill(target);
  }

  private spawnElectronFlow(fromX: number, fromY: number, toX: number, toY: number, color: number, count: number): void {
    if (!getSettings().electronFeedbackEnabled) return;
    this.emitVisual('world.electron.transfer', fromX, fromY, { toX, toY, color, count });
  }

  /**
   * 记一笔伤害浮字，按敌人合并（Hades P0-4）。
   *
   * 激光每 60ms 一 tick、DoT 每 0.5s 一跳，各自迸一簇碎片会把战场盖住。
   * 这里把 `DAMAGE_FEEDBACK_WINDOW_MS` 窗口内的多次命中累加，窗口到点后由
   * updateEnemies 统一吐出**一次**合计强度的迸发。
   *
   * 窗口从第一跳起定点开闭、不随后续跳延长 —— 否则持续光束会让反馈永远
   * 拖着不显示，反而更糟。`urgent`（击杀 / 破层 / 大额）先清空累加再立即单独迸发。
   */
  private addHitFeedback(enemy: RuntimeEnemy, amount: number, color: string, urgent = false): void {
    if (urgent) {
      this.flushHitFeedback(enemy);
      this.damageImpact(enemy.view.x, enemy.view.y - 30, amount, color);
      return;
    }
    enemy.pendingDamage += amount;
    enemy.damageColor = color;   // 取最后一跳的颜色：与当前武器模式一致
    if (enemy.damageFlushAt === 0) enemy.damageFlushAt = this.time.now + DAMAGE_FEEDBACK_WINDOW_MS;
  }

  /** 吐出该敌人窗口内累加的伤害强度并复位（无累加时是空操作）。 */
  private flushHitFeedback(enemy: RuntimeEnemy): void {
    if (enemy.pendingDamage <= 0) return;
    this.damageImpact(enemy.view.x, enemy.view.y - 30, enemy.pendingDamage, enemy.damageColor);
    enemy.pendingDamage = 0;
    enemy.damageFlushAt = 0;
  }

  /**
   * 命中反馈（**替代伤害飘字**，用户 m13868「移除所有飘字」）。
   *
   * 原来这里吐一条白/橙数字，按 110ms 窗口合并（见 `addHitFeedback`）。
   * 数字上屏有三个固有毛病：连射时数字盖住战场、字号要跟随分辨率换算、
   * 每个数字都要重画一次文本纹理。改成**按伤害量级分档的碎片迸发**：
   * 读数交给敌人血条/破层描边，HUD 侧由 `pulseHud` 承担。
   *
   * 分档阈值按**本次实际移除的电子颗数**定（纯电子体系下不再有血量点数）：
   * >=3 颗是大额（破层、重击、暴击），2 颗是中额，1 颗是小额。
   */
  private damageImpact(x: number, y: number, amount: number, color: string): void {
    const tint = this.cssHex(color);
    this.fxKit?.particles.impact(x, y, amount, tint);
  }

  /** 获得自由电子并给出计数反馈；受上限约束，按实际增量显示。 */
  private gainFreeElectronsWithFeedback(x: number, y: number): void {
    const before = gameState.freeElectrons;
    gainFreeElectrons(1);
    const gained = gameState.freeElectrons - before;
    if (gained > 0) this.feedbackElectron(x, y, gained, 0x67E8F9, true);
  }

  /** 播放已加载的音效资源（受设置中音量/音效开关控制） */
  /**
   * 语义音效入口（P2 音频改造后唯一入口）。
   *
   * 旧实现直接 `this.sound.play(key)`，而 AssetLoader 注册的 soundId 是
   * 「文件名去扩展名」（h_knife），与语义 key（hit-light）毫无交集，
   * 结果是所有战斗音实际都播不出来、被 try/catch 静默吞掉。
   *
   * 现在统一走 AudioDirector（语义解析 → 声部预算/抢占 → 真实播放与释放）。
   */
  /**
   * 播放一条音效 cue。
   *
   * 音量、延迟都来自 `audio/SfxCues.ts` 的配置表——调用点只报「发生了什么声音」，
   * 不写数字。这样同一个事件在任何界面都是同一个响度，调平衡也只改一处。
   *
   * `opts.volume` 只给渐强序列用（连续释放时音量由 CAST_RAMP 端点插值），
   * 其余场合请改配置表里的档位，不要在这里塞数字。
   */
  private playSfx(cue: SfxCueId, opts: { rate?: number; volume?: number } = {}): void {
    const resolved = resolveSfxCue(cue);
    // 类型层面已禁止未知 cue；运行时兜一层，避免配置被外部字符串污染时静默丢音
    if (!resolved) return;
    const fire = (): void => {
      if (!this.audio) return;
      // 只有调用方显式传了 rate 才写进请求（buildSfxRequest 保证缺省时不写字段），
      // 缺省时由 AudioDirector 用清单里逐事件调过的 rateJitter 抖动。
      this.audio.play(buildSfxRequest(resolved.event, opts.volume ?? resolved.volume, opts.rate));
    };
    if (resolved.delayMs > 0) window.setTimeout(fire, resolved.delayMs);
    else fire();
  }

  /**
   * 音频解锁：委托给 AudioDirector（它复用 Phaser 自己的 WebAudio context，
   * 不再另造平行 context）。由真实手势路径调用。
   */
  private unlockAudio(): void {
    this.audio?.unlock();
  }

  private playTone(frequency: number, duration: number, type: OscillatorType, volume: number): void {
    if (!getSettings().effectsEnabled) return;
    const context = (this.sound as Phaser.Sound.WebAudioSoundManager).context;
    if (!context) return;
    // 自动播放策略：suspended 时先解锁（复用 Phaser 自己的 context），本帧跳过，
    // 下一帧起恢复正常——不在 update 里假设自己仍处于浏览器手势上下文中。
    if (context.state === 'suspended') {
      this.unlockAudio();
      return;
    }
    // 裸 oscillator 若不计入任何预算，会绕过声部并发上限；先用轻量闸门限制
    // 同时存在的合成音数量（P3 再把合成音纳入统一混音）。
    if (this.activeTones >= GameScene.MAX_CONCURRENT_TONES) return;
    this.activeTones += 1;
    const toneDone = (): void => {
      this.activeTones = Math.max(0, this.activeTones - 1);
    };
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + duration);
      oscillator.onended = toneDone;
    } catch {
      // 音频上下文不可用时静默跳过
      toneDone();
    }
  }

  /** 同时存在的合成音上限（裸 oscillator 的并发保护，P3 纳入统一混音后移除）。 */
  private activeTones = 0;
  private static readonly MAX_CONCURRENT_TONES = 6;

  /**
   * 开启一次近战攻击前摇（Hades「敌人意图必须 100% 可读」）。
   *
   * 本项目两条近战伤害路径原先都是「距离够就直接扣血」：追击者的范围爆是红圈在
   * **伤害之后**才播（等于事后补票），贴身接触伤害更是连红圈都没有。玩家既无法提前
   * 得知、也无法学习规避 —— 这是「反馈可预期可学习」的硬性违反。
   *
   * 这里把判定推迟 `seconds`，期间敌人**照常追击**（否则玩家一拉开距离就永远不会
   * 被打中，前摇会变成纯粹的削弱），预警圈从攻击半径收缩到脚下并脉冲提亮。
   * 读得懂就躲得掉，但贴身接触伤害只给 0.3s，压迫感还在。
   *
   * 对象开销 1 个 Arc + 2 个 tween、播完即毁，与 enemyBeamAttack 的预警同频
   * （每敌约 1 次 / 1.5–2.8s），不属于「每命中新建对象」那类高频路径。
   */
  private startMeleeWindup(enemy: RuntimeEnemy, range: number, seconds: number): void {
    // B2-2c：预警圈数据化——收束缩放（1→0.32 Cubic.in）与闪烁提亮（0.35↔0.95
    // yoyo Sine.inOut）由 updateEnemies 里的公式按 windupTotal 推导，经
    // markBatch（ShapeBatch，深度 103）逐帧 SDF 绘制。原先 1 个 ADD 圆 +
    // 2 条 tween，密集近战时数个常驻。
    enemy.windupTimer = seconds;
    enemy.windupTotal = seconds;
    enemy.windupRange = range;
    this.playTone(150, seconds * 0.9, 'sawtooth', 0.045);
  }

  /** 收掉预警圈：被僵直打断、被击杀、结算完毕都要走这里。当前无预警圈时是空操作。 */
  private cancelMeleeWindup(enemy: RuntimeEnemy): void {
    enemy.windupTimer = 0;
    enemy.windupTotal = 0;
  }

  /** 前摇结束：**重新测距**后才结算，走开了就落空（前摇期敌人还在追击，距离会变）。 */
  private resolveMeleeWindup(enemy: RuntimeEnemy, distance: number): void {
    const range = enemy.windupRange;
    this.cancelMeleeWindup(enemy);
    if (distance > range) return;    // 玩家已经走出去了 —— 读得懂就躲得掉
    this.damagePlayer();
    // 命中确认（前摇已于 startMeleeWindup 用「收束圈」预示过，这里只补打击感）：
    // 原为扩散描边环，换成碎片，半径由 size 表达。
    this.shatterAt(enemy.view.x, enemy.view.y, 0xff4d6d, 14, { size: range * 2, life: 0.4, speed: 2.4, up: 0.3 });
    this.playTone(220, 0.12, 'square', 0.06);
  }

  /**
   * 坦克冲撞的视觉前摇（Hades 复盘 P1-9）。冲撞原先毫无预兆：`chargeTimer` 一到，
   * 敌人就凭空朝玩家射出去，玩家只能靠「它离我 120px 以上」这种距离规则去反推威胁，
   * 而不是看画面 —— 与近战前摇是同一条公平性问题，只是换了个表现形式。
   *
   * 这里立一条以敌人为原点、朝玩家伸出的指向线，由宽收窄并脉冲提亮，期间坦克钉在
   * 原地蓄势（见 updateEnemies 的 `chargeWindup > 0` 分支）。一眼能读出三件事：
   * 要冲、往哪冲、还剩多久。对象开销 1 个 Rectangle + 2 个 tween，播完即毁。
   */
  private startChargeWindup(enemy: RuntimeEnemy): void {
    // B2-2c：指向线数据化（旋转/收窄/闪烁在 updateEnemies 里推导 + markBatch
    // 绘制）。原 1 个 ADD 矩形 + 2 条 tween。
    enemy.chargeWindup = P.combat.tankChargeWindupSec;
    enemy.chargeTotal = enemy.chargeWindup;
    this.playTone(90, enemy.chargeWindup, 'sawtooth', 0.05);
  }



  /** 收掉指向线：发动瞬间、前摇被取消、被击杀 / 被僵直打断都要走这里。无指向线时是空操作。 */
  private endChargeWindup(enemy: RuntimeEnemy): void {
    enemy.chargeWindup = 0;
    enemy.chargeTotal = 0;
  }

  private updateEnemies(delta: number): void {
    this.markBatch?.begin();
    this.enemies.forEach((enemy) => {
      // 到点的合并伤害数字先吐：必须放在僵直 / 不可见的早退之前，
      // 否则被僵直或正在消失的敌人会把累加的数字永久吞掉
      if (enemy.damageFlushAt > 0 && this.time.now >= enemy.damageFlushAt) this.flushHitFeedback(enemy);
      if (!enemy.view.visible) return;
      if (enemy.stunTimer > 0) {
        enemy.stunTimer -= delta;
        // 被僵直时前摇作废：蓄力被打断了，不该在僵直结束后突然结算伤害 / 冲撞出去
        if (enemy.windupTimer > 0) this.cancelMeleeWindup(enemy);
        if (enemy.chargeWindup > 0) this.endChargeWindup(enemy);
        // ADD 混合下 setTint 几乎不可见，僵直改用 alpha 频闪表达
        enemy.view.setAlpha(0.5 + 0.5 * Math.abs(Math.sin(this.time.now * 0.02)));
        enemy.aura.setPosition(enemy.view.x, enemy.view.y);
        enemy.glow.setPosition(enemy.view.x, enemy.view.y);
        return;
      }
      enemy.view.clearTint();
      enemy.view.setAlpha(1);
      enemy.view.x += enemy.pushX * delta;
      enemy.view.y += enemy.pushY * delta;
      enemy.pushX *= Math.pow(0.001, delta);
      enemy.pushY *= Math.pow(0.001, delta);
      // 燃烧/腐蚀 DoT：每跳造成真实伤害并叠加灼烧闪白
      if (enemy.dotTimer > 0) {
        enemy.dotTimer -= delta;
        enemy.dotTick -= delta;
        if (enemy.dotTick <= 0) {
          enemy.dotTick = 0.5;
          const dotRemoved = this.damageEnemy(enemy, enemy.dotDamage);
          this.addHitFeedback(enemy, dotRemoved, `#${enemy.dotColor.toString(16).padStart(6, '0')}`);
          const burn = this.ephemeralFx(this.add.circle(enemy.view.x, enemy.view.y, 20, enemy.dotColor, 0.35)
            .setBlendMode(Phaser.BlendModes.ADD).setDepth(5), 300 + 200);
          this.tweens.add({ targets: burn, scale: 2, alpha: 0, duration: 300, onComplete: () => burn.destroy() });
        }
      }
      const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
      if (!enemy.enteredCombat && distance < 520) {
        enemy.enteredCombat = true;
        this.activateOrbitArcs(enemy);
      }
      // 近战攻击前摇：预警圈跟着敌人走，到点才判定伤害。前摇期间**照常追击**
      // （否则玩家一拉开距离就永远不会被打中），但不再开新攻击（见下面两处守卫）。
      // DoT 视觉反馈（用户 2026-10-25）：点燃=上升火苗 / 酸蚀=上浮毒泡，
      // 走 fx 池 cosmetic 配额（零显示对象）；~90ms 一缕由帧率无关累加器驱动
      if (enemy.dotFxUntil > this.time.now && this.fx.hasCosmeticRoom()) {
        enemy.dotFxAcc = (enemy.dotFxAcc ?? 0) - delta;
        if (enemy.dotFxAcc <= 0) {
          enemy.dotFxAcc = 90;
          const vr = enemy.view.displayWidth * 0.45;
          const po = this.fx.opts();
          po.tint = enemy.dotFxColor;
          po.vx = this.fxRng.between(-14, 14);
          po.vy = this.fxRng.between(-56, -30);
          po.life = 0.55;
          po.s0 = 0.32;
          po.s1 = 0.06;
          po.a0 = 0.85;
          po.a1 = 0;
          po.cosmetic = true;
          this.fx.particle(FX_TEX.spark, enemy.view.x + this.fxRng.between(-vr, vr) * 0.7, enemy.view.y + this.fxRng.between(-vr, vr) * 0.5, po);
        }
      }
      // B2-2c 前摇标记（数据化）：按 windupTotal/chargeTotal 推导收束与闪烁
      //（公式复刻原 tween：scale Cubic.in 1→0.32 / 3.4→0.55，alpha yoyo Sine
      // 等效于 0.5-0.5·cos(2π·phase)），经 markBatch SDF 绘制
      if (enemy.windupTimer > 0 && enemy.windupTotal > 0 && this.markBatch) {
        // 相位由 resolveAttackPhase 判定（与旧 Clamp 公式数值等价），windup 段 t 即收束进度
        const phase = resolveAttackPhase(enemy.windupTotal, enemy.windupTimer, LIGHT_HIT_STOP).t;
        const shrink = 1 + (0.32 - 1) * phase * phase * phase;
        const blink = 0.35 + 0.6 * (0.5 - 0.5 * Math.cos(Math.PI * 2 * phase));
        const wr = enemy.windupRange * shrink;
        this.markBatch.disc(enemy.view.x, enemy.view.y, wr, 0xff4d6d, 0.08 * blink);
        this.markBatch.ring(enemy.view.x, enemy.view.y, wr, 3, 0xff4d6d, Math.min(1, 0.8 * blink));
      }
      if (enemy.chargeWindup > 0 && enemy.chargeTotal > 0 && this.markBatch) {
        const phase = resolveAttackPhase(enemy.chargeTotal, enemy.chargeWindup, LIGHT_HIT_STOP).t;
        const scaleY = 3.4 + (0.55 - 3.4) * phase * phase * phase;
        const blink = 0.3 + 0.65 * (0.5 - 0.5 * Math.cos(Math.PI * 2 * phase));
        const ang = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
        const cx = enemy.view.x + Math.cos(ang) * 150;
        const cy = enemy.view.y + Math.sin(ang) * 150;
        this.markBatch.rectFill(cx, cy, 150, 3.5 * scaleY, ang, 0xff4d6d, 0.45 * blink);
        this.markBatch.rectStroke(cx, cy, 150, 3.5 * scaleY, ang, 1.5, 0xffd7de, 0.55 * blink);
      }
      if (enemy.windupTimer > 0) {
        enemy.windupTimer -= delta;
        if (enemy.windupTimer <= 0) this.resolveMeleeWindup(enemy, distance);
      }
      this.updateOrbitVisual(enemy, delta);
      // 温度档位（设计文档 §6.1）：过热(60-80)敌人 +10% 速度，临界(80+) +25%；高温同时缩短敌人攻击间隔（上限 -30%）
      const heatSpeedBonus = gameState.temperature >= 80 ? 0.25 : gameState.temperature >= 60 ? 0.1 : 0;
      const heatAtkMult = 1 - Phaser.Math.Clamp(gameState.temperature / 100, 0, 1) * 0.3;
      const moveTo = (stopDistance: number): void => {
        if (distance > stopDistance) {
          const heatSpeed = enemy.speed * (1 + heatSpeedBonus) * enemy.slowMult;
          const angle = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
          enemy.view.x += Math.cos(angle) * heatSpeed * delta;
          enemy.view.y += Math.sin(angle) * heatSpeed * delta;
        }
      };
      if (enemy.kind === 'ranged') {
        moveTo(460);
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0 && distance < 780) {
          enemy.shotTimer = 2.8 * heatAtkMult;
          // 2/3 层：远程怪偶发一次射线（蓄力光束）
          if (gameState.layer >= 1 && this.rng.float() < 0.35) {
            const aim = Math.atan2(this.player.y - enemy.view.y, this.player.x - enemy.view.x);
            this.enemyBeamAttack(enemy.view.x, enemy.view.y, aim);
          } else {
            const baseAngle = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
            const burstCount = 3;
            const spread = 0.22;
            for (let i = 0; i < burstCount; i += 1) {
              const angle = baseAngle + (i - (burstCount - 1) / 2) * spread;
              this.enemyProjectiles.push(this.enemyShotData(enemy.view.x, enemy.view.y, angle, 280, 0xff8a4c, 5, 2.5, 0xfff7c2, 12, 0.15));
            }
            this.playTone(300, 0.08, 'sawtooth', 0.04);
          }
        }
      } else if (enemy.kind === 'tank') {
        enemy.chargeTimer -= delta;
        if (enemy.chargeActive) {
          moveTo(0);
        } else if (enemy.chargeWindup > 0) {
          // 蓄力前摇：钉在原地不再追击，指向线实时重新对准玩家（玩家会走位）。
          // 期间玩家冲进 120px 或跑出 500px → 走出它的冲刺带，前摇作废，
          // 与发动条件保持一致，免得指着一个已经贴身的目标"要冲撞"。
          enemy.chargeWindup -= delta;

          if (distance < 120 || distance > 500) {
            this.endChargeWindup(enemy);
            enemy.chargeTimer = 0.6;                 // 重试间隔，免得原地反复抽搐
          } else if (enemy.chargeWindup <= 0) {
            this.endChargeWindup(enemy);
            enemy.chargeActive = true;
            enemy.chargeTimer = 0.6;
            const angle = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
            enemy.pushX += Math.cos(angle) * 600;
            enemy.pushY += Math.sin(angle) * 600;
            this.cameraShake(45, 0.002);
            this.playTone(120, 0.15, 'sawtooth', 0.06);
          }
        } else if (enemy.chargeTimer <= 0 && distance < 500 && distance > 120) {
          this.startChargeWindup(enemy);
        } else {
          moveTo(70);
        }
        if (enemy.chargeActive) {
          enemy.chargeTimer -= delta;
          if (enemy.chargeTimer <= 0) {
            enemy.chargeActive = false;
            enemy.chargeTimer = (3.5 + this.rng.float() * 1.5) * heatAtkMult;
            if (distance < 88) {
              this.damagePlayer();
              this.cameraShake(60, 0.003);
            }
          }
        }
        // 2/3 层：坦克怪周期性向玩家投掷炸弹（飞行后 AoE 爆炸）
        if (gameState.layer >= 1) {
          enemy.shotTimer -= delta;
          if (enemy.shotTimer <= 0 && distance < 640 && distance > 150) {
            enemy.shotTimer = (4.5 + this.rng.float() * 1.5) * heatAtkMult;
            this.throwBomb(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
          }
        }
      } else if (enemy.kind === 'chaser') {
        moveTo(70);
        enemy.shotTimer -= delta;
        // 前摇先行：先亮出红圈预警、到点才结算。原先是「距离够就直接扣血，红圈事后补播」，
        // 玩家既无法提前得知也无法学习规避。
        if (enemy.shotTimer <= 0 && distance < 100 && enemy.windupTimer <= 0) {
          enemy.shotTimer = 2.8 * heatAtkMult;
          this.startMeleeWindup(enemy, 100, P.combat.meleeWindupSec);
        }
      } else if (enemy.kind === 'acid') {
        // 酸怪：2/3 层周期释放酸雾区域（DoT）
        moveTo(240);
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0 && gameState.layer >= 1 && distance < 480) {
          enemy.shotTimer = (4 + this.rng.float() * 2) * heatAtkMult;
          const ox = enemy.view.x + (this.rng.float() * 2 - 1) * 40;
          const oy = enemy.view.y + (this.rng.float() * 2 - 1) * 40;
          this.spawnAcidPool(ox, oy);
        }
      } else {
        moveTo(70);
      }
      if (enemy.kind === 'healer') {
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0) {
          enemy.shotTimer = 3 * heatAtkMult;
          const wounded = this.enemies
            .filter((ally) => ally !== enemy && ally.view.visible && ally.orbit.count < ally.orbit.capacity)
            .sort((left, right) => Phaser.Math.Distance.Between(enemy.view.x, enemy.view.y, left.view.x, left.view.y) - Phaser.Math.Distance.Between(enemy.view.x, enemy.view.y, right.view.x, right.view.y))[0];
          if (wounded) {
            // 治疗者不再「回血」，改为给友方轨道补 1 颗电子（不超容量、不触发惰化）
            wounded.orbit.count = Math.min(wounded.orbit.capacity, wounded.orbit.count + 1);
            this.pulseEnemyOrbit(wounded);
            this.spawnElectronFlow(enemy.view.x, enemy.view.y, wounded.view.x, wounded.view.y, 0x5cffb1, 4);
            this.damageImpact(wounded.view.x, wounded.view.y - 30, 1, '#5CFFB1');
          }
        }
      } else if (enemy.kind === 'sniper') {
        // 狙击手：保持远距离，蓄力射击高伤害单发
        moveTo(580);
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0 && distance < 900) {
          enemy.shotTimer = 4.0 * heatAtkMult;
          const angle = Phaser.Math.Angle.Between(enemy.view.x, enemy.view.y, this.player.x, this.player.y);
          // 蓄力激光：先显示瞄准线
          const laser = this.ephemeralFx(this.add.graphics().setDepth(105).setBlendMode(Phaser.BlendModes.ADD), 400 + 200);
          laser.lineStyle(2, 0x38bdf8, 0.9);
          laser.beginPath();
          laser.moveTo(enemy.view.x, enemy.view.y);
          laser.lineTo(enemy.view.x + Math.cos(angle) * 900, enemy.view.y + Math.sin(angle) * 900);
          laser.strokePath();
          this.tweens.add({ targets: laser, alpha: 0, duration: 400, onComplete: () => laser.destroy() });
          // 延迟后发射高伤弹
          this.time.delayedCall(400, () => {
            if (!enemy.view.visible) return;
            this.enemyProjectiles.push(this.enemyShotData(enemy.view.x, enemy.view.y, angle, 420, 0x38bdf8, 7, 3, 0xe0f2fe, 18, 0.2));
          });
          this.playSfx('hit-heavy'); // 语义同 Chemic：敌人攻击音
          this.playTone(600, 0.15, 'sine', 0.06);
        }
      } else if (enemy.kind === 'summoner') {
        // 召唤者：保持距离，周期性召唤小型 minions
        moveTo(400);
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0 && this.enemies.length < 12) {
          enemy.shotTimer = 6.0 * heatAtkMult;
          // 召唤 1-2 个小怪
          const count = this.rng.float() < 0.4 ? 2 : 1;
          for (let s = 0; s < count; s += 1) {
            const sa = this.rng.float() * Math.PI * 2;
            const sx = enemy.view.x + Math.cos(sa) * 80;
            const sy = enemy.view.y + Math.sin(sa) * 80;
            this.spawnElectronFlow(enemy.view.x, enemy.view.y, sx, sy, 0xc084fc, 3);
            this.telegraphSpawn({ key: 'free-radical', kind: 'chaser', baseHp: 18, baseSpeed: 72, weight: 1 }, sx, sy, 18, 72);
          }
          this.playTone(440, 0.12, 'triangle', 0.05);
        }
      } else if (enemy.kind === 'shielder') {
        // 护盾者：给附近友军加临时护盾（吸收一次伤害）
        moveTo(70);
        enemy.shotTimer -= delta;
        if (enemy.shotTimer <= 0) {
          enemy.shotTimer = 4.5 * heatAtkMult;
          const nearby = this.enemies
            .filter((ally) => ally !== enemy && ally.view.visible && Phaser.Math.Distance.Between(enemy.view.x, enemy.view.y, ally.view.x, ally.view.y) < 300)
            .slice(0, 2);
          for (const ally of nearby) {
            // 护盾视觉：原为金色描边光环缩放两次（yoyo），换成两批金色碎片
            // —— 一次打击感的「上盾」动作，而不是一圈会呼吸的环。
            this.shatterAt(ally.view.x, ally.view.y, 0xfbbf24, 12, { size: 74, life: 0.5, speed: 1.8, up: 1.0 });
            this.shatterAt(ally.view.x, ally.view.y, 0xfff7c2, 4, { size: 50, life: 0.34, speed: 2.4, up: 1.2 });
            // 护盾 = 额外 1 颗轨道电子（先于本体电子被氧化抵消），不触发惰化
            ally.orbit.count = Math.min(ally.orbit.capacity, ally.orbit.count + 1);
            this.pulseEnemyOrbit(ally);
          }
          if (nearby.length > 0) this.playTone(520, 0.1, 'sine', 0.04);
        }
      }
      const inside = projectInside(this.diamond, enemy.view.x, enemy.view.y, 0.96);
      enemy.view.setPosition(inside.x, inside.y);
      if (enemy.isElite) {
        // 精英仍是真 Image（Glow 滤镜），深度**锚定**到玩家两侧而不是 100+q 动态：
        // 固定深度的敌人带无法与动态深度交错，锚定保住「精英在玩家前/后」的遮挡。
        // 量化粒度与 depthFromXZ 一致（10px 桶），同桶归前（与旧插入序一致）。
        const eliteFront = Math.round(enemy.view.y * 0.01) >= Math.round(this.player.y * 0.01);
        enemy.view.setDepth(eliteFront ? 100.6 : 99.6);
        if (enemy.eliteRing) enemy.eliteRing.setDepth(eliteFront ? 100.5 : 99.5);
      } else {
        // 成员位：setDepth 只是 flush 的带内排序键（depth→y→seq），不再是显示树深度
        this.applyDepthLayer(enemy.view, enemy.view.y, 100);
      }
      if (enemy.eliteRing) {
        enemy.eliteRing.setPosition(enemy.view.x, enemy.view.y);
      }
      this.applyDepthLayer(enemy.aura, enemy.view.y, 90);
      this.applyDepthLayer(enemy.glow, enemy.view.y, 89);
      enemy.aura.setPosition(enemy.view.x, enemy.view.y);
      enemy.glow.setPosition(enemy.view.x, enemy.view.y);
      // glow **不并入 arcBatch**：它是纯填充大圆，而 Shape 会缓存 Earcut 结果、
      // Graphics.fillCircle 每帧重新三角化 —— 真机 21 只怪（63 圆）实测
      // 「留在显示列表」76.4fps vs 「合并成 1 个 Graphics」70.3fps。
      // 多层电子圆点跟随敌人生成位置上方
      if (enemy.layerPips.length > 0) {
        const pips = enemy.layerPips;
        const pipX = enemy.view.x - ((pips.length - 1) * 12) / 2;
        pips.forEach((pip, i) => pip.setPosition(pipX + i * 12, enemy.view.y - 74));
      }
      enemy.attackTimer -= delta;
      const meleeContact = enemy.kind === 'chaser' || enemy.kind === 'tank' || enemy.kind === 'acid';
      // 同上：贴身接触伤害也给前摇。这一路原先连红圈都没有，纯粹无预警扣血。
      if (meleeContact && distance < 76 && enemy.attackTimer <= 0 && enemy.windupTimer <= 0) {
        enemy.attackTimer = 1.5;
        this.startMeleeWindup(enemy, 76, P.combat.contactWindupSec);
      }
    });
  }


  private pulseEnemyOrbit(target: RuntimeEnemy): void {
    if (!target.orbit || !target.enteredCombat) return;
    // 命中反馈：原来是「轨道弧缩放到 1.9 再弹回」——那是一圈**缩放**的环，
    // 正是用户要求去掉的形态；而且这些弧是「还剩几颗电子」的读数，
    // 让它变形反而会让人错读电子数。现在只做一次**亮度闪烁**（几何不变）。
    target.orbitArcs.forEach((arc) => {
      if (!arc.visible) return;
      arc.setFillStyle(0xffffff);
      arc.setStrokeStyle(1.5, 0xffffff, 1);
      this.tweens.add({
        targets: arc,
        alpha: { from: 0.45, to: 1 },
        duration: 170,
        ease: 'Cubic.out',
        onComplete: () => {
          arc.setFillStyle(0xff5c7a);
          arc.setStrokeStyle(1.5, 0xffffff, 0.85);
          arc.setAlpha(1);
        }
      });
    });
  }

  private activateOrbitArcs(enemy: RuntimeEnemy): void {
    if (!enemy.orbit || enemy.orbitArcs.length > 0) return;
    for (let index = 0; index < ORBIT_CAPACITY; index += 1) {
      // 只作数据用（不进显示列表）：真机实测每个显示对象约 0.066 ms，
      // 12 敌 × 8 颗粒子 = 96 个对象，改由 arcBatch 一次画完。
      const arc = this.dataCircle(4.5, 0xff5c7a, 0.95)
        .setStrokeStyle(2.5, 0xffffff, 0.85)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(120)
        .setVisible(false)
        .setPosition(enemy.view.x, enemy.view.y);
      enemy.orbitArcs.push(arc);
    }
  }

  private updateOrbitVisual(enemy: RuntimeEnemy, delta: number): void {
    const orbit = enemy.orbit;
    if (!orbit || !enemy.enteredCombat) return;
    if (orbit.count <= 0 || enemy.stunTimer > 0) return;
    enemy.orbitAngle += delta * 1.8;
    const radius = enemy.view.displayWidth / 2 + 14;
    for (let index = 0; index < ORBIT_CAPACITY; index += 1) {
      const arc = enemy.orbitArcs[index];
      // 轨道弧尚未建好（enteredCombat 被外部提前置位等）：跳过而不是崩掉整个 update
      if (!arc) break;
      if (index < orbit.count) {
        const angle = enemy.orbitAngle + (index / orbit.count) * Math.PI * 2;
        arc.setPosition(
          enemy.view.x + Math.cos(angle) * radius,
          enemy.view.y + Math.sin(angle) * radius * 0.85
        );
        this.applyDepthLayer(arc, arc.y, 120);
        arc.setVisible(true);
      } else if (arc.visible) {
        arc.setVisible(false);
      }
      if (arc.visible) this.arcBatch?.drawWorld(arc);
    }
  }

  /**
   * 攻击方向瞄准：碰撞判定只针对敌人本体，命中后从该敌人的轨道电子中
   * 自动选取与攻击方向夹角最小的电子，返回其槽位索引（无可选电子返回 -1）。
   */
  private pickOrbitArcIndexToward(target: RuntimeEnemy, px: number, py: number): number {
    const orbit = target.orbit;
    if (!orbit || orbit.count <= 0) return -1;
    const indices: number[] = [];
    const angles: number[] = [];
    for (let index = 0; index < orbit.count; index += 1) {
      const arc = target.orbitArcs[index];
      if (!arc || !arc.visible) continue;
      indices.push(index);
      angles.push(Phaser.Math.Angle.Between(target.view.x, target.view.y, arc.x, arc.y));
    }
    if (indices.length === 0) return -1;
    const picked = pickSlotToward(angles, Phaser.Math.Angle.Between(target.view.x, target.view.y, px, py));
    return picked >= 0 ? indices[picked] : -1;
  }

  private oxidizeInteraction(target: RuntimeEnemy, hitX: number, hitY: number): void {
    const orbit = target.orbit!;
    const index = this.pickOrbitArcIndexToward(target, hitX, hitY);
    if (index < 0) {
      this.registerHit(target, hitX - target.view.x, hitY - target.view.y);
      return;
    }
    const px = hitX;
    const py = hitY;
    const arc = target.orbitArcs[index];
    const ax = arc.x;
    const ay = arc.y;
    // 与最后一个活跃槽位交换后弹出被湮灭电子，保持 arcs[0..count-1] 为活跃区
    const lastIndex = orbit.count - 1;
    const moved = target.orbitArcs[lastIndex];
    target.orbitArcs[lastIndex] = arc;
    target.orbitArcs[index] = moved;
    // 一次有效击中形成一对：仅抵消一颗
    annihilatePair(orbit);
    this.gainReactionLayers(1);
    // 电子对立即从轨道脱离：对应轨道槽位渐隐
    this.tweens.add({
      targets: arc,
      alpha: 0,
      scale: 0.4,
      duration: 260,
      ease: 'Sine.in',
      onComplete: () => {
        arc.setVisible(false);
        arc.setScale(1);
        arc.setAlpha(1);
      }
    });
    const mx = (px + ax) / 2;
    const my = (py + ay) / 2;
    // 氧化打击 Zap 线：从我方核心拉向命中电子的高亮电弧——
    // 「攻击从我出发」的方向性反馈，与敌人来袭弹（自外向内）形成明确区分
    const zap = this.ephemeralFx(this.add.graphics().setDepth(105).setBlendMode(Phaser.BlendModes.ADD), 150 + 200);
    zap.lineStyle(10, this.orbitColor, 0.4);
    zap.beginPath();
    zap.moveTo(this.player.x, this.player.y);
    zap.lineTo(ax, ay);
    zap.strokePath();
    zap.lineStyle(3.5, 0xfff7c2, 0.95);
    zap.beginPath();
    zap.moveTo(this.player.x, this.player.y);
    zap.lineTo(ax, ay);
    zap.strokePath();
    this.tweens.add({ targets: zap, alpha: 0, duration: 150, onComplete: () => zap.destroy() });
    const ghostMine = this.ephemeralFx(this.add.circle(px, py, 4.5, 0xfde047).setBlendMode(Phaser.BlendModes.ADD).setDepth(6), CAPTURE_ANIM.flyMs / 2 + 200);
    const ghostEnemy = this.ephemeralFx(this.add.circle(ax, ay, 4.5, 0xff5c7a).setBlendMode(Phaser.BlendModes.ADD).setDepth(6), CAPTURE_ANIM.flyMs / 2 + 200);
    this.tweens.add({
      targets: [ghostMine, ghostEnemy],
      x: mx,
      y: my,
      duration: CAPTURE_ANIM.flyMs / 2,
      ease: 'Cubic.in',
      onComplete: () => {
        ghostMine.destroy();
        ghostEnemy.destroy();
        // 湮灭爆发：白核闪光 + 扩张冲击环，强化「这是我打出的电子对」的存在感
        const burstCore = this.ephemeralFx(this.add.circle(mx, my, 8, 0xffffff, 0.95).setBlendMode(Phaser.BlendModes.ADD).setDepth(7), 180 + 200);
        this.tweens.add({ targets: burstCore, scale: { from: 0.5, to: 2.2 }, alpha: 0, duration: 180, onComplete: () => burstCore.destroy() });
        this.shatterAt(mx, my, 0xfde047, 12, { size: 64, life: 0.42, speed: 2.4 });
        // 电子对脱离轨道，互绕漂浮至存在时间结束
        this.spawnReactionPair(mx, my);
        this.playTone(1400, 0.04, 'square', 0.05);
        this.playTone(150, 0.09, 'sawtooth', 0.06);
      }
    });
    const speed = Math.hypot(px - target.view.x, py - target.view.y) || 1;
    target.pushX += ((px - target.view.x) / speed) * 120;
    target.pushY += ((py - target.view.y) / speed) * 120;
    this.feedbackElectron(target.view.x, target.view.y - 56, -1, 0xE0AAFF);
    this.cameraShake(40, 0.0015);
    this.spawnReaction(target.view.x, target.view.y, target.kind === 'ranged' ? 'O' : 'C');
    // 全部 N 颗电子成对抵消后，死亡判定
    if (orbit.count <= 0) this.breakLayerOrKill(target);
    // 暴击判定（活性位点 + 遗物「量子共振器」）
    // 进化的暴击率加成（S1.4）：纯度越高暴击率越高，与活性位点/遗物加算
    const isCrit = this.rng.float() < (this.boonCritChanceVal + this.relicCritChance / 100 + this.evolutionStats.critRateBonus);
    // 本作的「暴击」不是伤害倍率，而是额外夺取电子层（见 describeEvolution 的文案）。
    // 因此 EvolutionStats.critMult（主通道强度）作用在暴击的额外层数上，
    // 而不是套一个不存在的暴击伤害系数 —— 否则该属性就是永远不生效的死属性。
    const critExtra = isCrit
      ? this.boonCritBonus * Math.max(0.1, this.evolutionStats.critMult)
      : 0;
    const extraHits = Math.floor((this.boonExtraElectronOxidize + this.relicOxidizeBonus / 10 + critExtra) * this.electronMult);
    for (let i = 0; i < extraHits && orbit.count > 0; i++) {
      annihilatePair(orbit);
      this.feedbackElectron(target.view.x + (i + 1) * 12, target.view.y - 56, -1, 0xE0AAFF);
    }
    if (orbit.count <= 0) this.breakLayerOrKill(target);
    // 电子压制：伤害%加成转译为额外夺取（氧化态/装备/武器形态在此真实生效）
    this.applyElectronPressure(orbit, 'oxidized', () => {
      this.feedbackElectron(target.view.x + 12, target.view.y - 56, -1, 0xE0AAFF);
    }, undefined, this.boonOverloadPressure);
    if (orbit.count <= 0) this.breakLayerOrKill(target);
    if (isCrit) {
      this.feedbackPop(target.view.x, target.view.y - 72, 0xFBBF24, 1);
      // 暴击是全场最高频的爽点之一，必须有专属音色——原先它复用 alert（警示音），
      // 等于每次暴击都在喊"注意"，听感上反而削弱了爽感。
      this.playSfx('crit');
      this.playTone(1800, 0.06, 'square', 0.06);
      // 震动同理：暴击用三段递增波形（末段最长）读作「多打穿一层」，
      // 与 light/heavy 的单/双段区分开。穿透轻击的冷却，保证它不会被压掉。
      hapticStrike('crit');
    }
    // 点燃DOT（o-atk-ignite）：附加燃烧，每秒夺取1颗电子
    if (this.boonIgniteDuration > 0 && orbit.count > 0) {
      this.applyDotEffect(target, this.boonIgniteDuration, 1000, (t) => {
        if (t.orbit && t.orbit.count > 0 && t.view.visible) {
          annihilatePair(t.orbit);
          this.feedbackElectron(t.view.x, t.view.y - 56, -1, 0xFF6B35);
          if (t.orbit.count <= 0) this.breakLayerOrKill(t);
        }
      }, 0xff6b35);
    }
    // 酸蚀DOT（o-atk-acid）：减速+每秒夺取1颗电子
    if (this.boonAcidDuration > 0 && orbit.count > 0) {
      target.slowMult = 0.5;
      this.time.delayedCall(2000, () => { if (target.view) target.slowMult = 1; });
      this.applyDotEffect(target, this.boonAcidDuration, 1000, (t) => {
        if (t.orbit && t.orbit.count > 0 && t.view.visible) {
          annihilatePair(t.orbit);
          this.feedbackElectron(t.view.x, t.view.y - 56, -1, 0x22C55E);
          if (t.orbit.count <= 0) this.breakLayerOrKill(t);
        }
      }, 0x34d399);
    }
    // 链式反应弹射（h-atk-chain）：弹射夺取最近敌人 n 颗电子
    if (this.boonChainCount > 0 && orbit.count > 0) {
      let nearest: RuntimeEnemy | null = null;
      let nearestDist = P.boon.chainRange;
      for (const e of this.enemies) {
        if (e === target || !e.view.visible || !e.orbit || e.orbit.count <= 0) continue;
        const d = Phaser.Math.Distance.Between(target.view.x, target.view.y, e.view.x, e.view.y);
        if (d < nearestDist) { nearestDist = d; nearest = e; }
      }
      if (nearest) this.stealElectrons(nearest, this.boonChainCount, '#FF5C7A');
    }
    // 散热涂层联动：温度每低10度额外夺取1颗
    if (this.boonHeatReduction > 0 && gameState.temperature < 50) {
      const bonusFromTemp = Math.floor((50 - gameState.temperature) / 10);
      for (let i = 0; i < bonusFromTemp && orbit.count > 0; i++) {
        annihilatePair(orbit);
        this.feedbackElectron(target.view.x + (i + 1) * 12, target.view.y - 56, -1, 0x67E8F9);
      }
      if (orbit.count <= 0) this.breakLayerOrKill(target);
    }
    // 晶格冲击：20%概率眩晕1秒，并额外夺取 n 颗电子（氧化攻击通用）
    if (this.boonLatticeBonus > 0 && orbit.count > 0 && this.rng.float() < 0.2) {
      target.stunTimer = Math.max(target.stunTimer, 1);
      this.feedbackPop(target.view.x, target.view.y - 72, 0xFBBF24, 1);
      this.stealElectrons(target, this.boonLatticeBonus, '#FBBF24');
    }
  }

  /** 生成一对已脱离轨道的电子对，互绕漂浮，存在时间结束后自动破碎。 */
  private spawnReactionPair(x: number, y: number): void {
    // 用户 m18021 第 1 条：登记墙钟兜底。电子对的常规销毁挂在 updateReactionPairs 上，
    // 而它排在 update() 的 playerDying / 升级选卡早退之后 —— 早退时这两个圆会永久留在显示列表。
    const pairTtl = ELECTRON_PAIR_LIFETIME * 1000 + 600;
    const mine = this.ephemeralFx(this.add.circle(x, y, 4.5, 0xfde047).setBlendMode(Phaser.BlendModes.ADD).setDepth(6), pairTtl);
    const theirs = this.ephemeralFx(this.add.circle(x, y, 4.5, 0xff5c7a).setBlendMode(Phaser.BlendModes.ADD).setDepth(6), pairTtl);
    this.reactionPairs.push({
      x,
      y,
      angle: this.rng.float() * Math.PI * 2,
      spin: Phaser.Math.FloatBetween(ELECTRON_PAIR_ANIM.spinMin, ELECTRON_PAIR_ANIM.spinMax),
      life: ELECTRON_PAIR_LIFETIME,
      mine,
      theirs
    });
  }

  /** 电子对状态更新：互绕、脉冲；存在时间结束自动破碎并清除。 */
  private updateReactionPairs(dt: number): void {
    this.reactionPairs = this.reactionPairs.filter((pair) => {
      pair.life -= dt;
      pair.angle += pair.spin * dt;
      const rx = Math.cos(pair.angle) * ELECTRON_PAIR_ANIM.radius;
      const ry = Math.sin(pair.angle) * ELECTRON_PAIR_ANIM.radius;
      const pulse = 1 + Math.sin(this.time.now * 0.02) * 0.15;
      pair.mine.setPosition(pair.x + rx, pair.y + ry).setScale(pulse);
      pair.theirs.setPosition(pair.x - rx, pair.y - ry).setScale(pulse);
      if (pair.life > 0) return true;
      this.shatterPair(pair.x, pair.y, pair.mine, pair.theirs);
      return false;
    });
  }

  /** 电子对到期破碎：十字闪光 + 火花，随后清除实体。 */
  private shatterPair(mx: number, my: number, mine: Phaser.GameObjects.Arc, theirs: Phaser.GameObjects.Arc): void {
    mine.destroy();
    theirs.destroy();
    const flash = this.ephemeralFx(this.add.circle(mx, my, 16, 0xffffff, 0.9).setBlendMode(Phaser.BlendModes.ADD), 200 + 200);
    this.tweens.add({
      targets: flash,
      alpha: 0,
      scale: 1.8,
      duration: 200,
      onComplete: () => {
        flash.destroy();
      }
    });
    for (let index = 0; index < 8; index += 1) {
      const spark = this.ephemeralFx(this.add.circle(mx, my, 3, index % 2 === 0 ? 0xe0aaff : 0xffffff)
        .setBlendMode(Phaser.BlendModes.ADD), 240 + 200);
      this.tweens.add({
        targets: spark,
        x: mx + this.fxRng.between(-60, 60),
        y: my + this.fxRng.between(-60, 60),
        alpha: 0,
        scale: 0.2,
        duration: 240,
        onComplete: () => spark.destroy()
      });
    }
    this.playTone(1200, 0.05, 'square', 0.04);
    this.playTone(140, 0.08, 'sawtooth', 0.05);
  }

  private reduceInteraction(target: RuntimeEnemy, hitX: number, hitY: number): void {
    const orbit = target.orbit!;
    const px = hitX;
    const py = hitY;
    // 目标电子 = 最接近攻击方向的轨道电子；无既有电子时落在攻击方向对应的轨道槽位
    const aimIndex = this.pickOrbitArcIndexToward(target, px, py);
    const aimed = aimIndex >= 0 ? target.orbitArcs[aimIndex] : null;
    const radius = target.view.displayWidth / 2 + 14;
    const angle = Phaser.Math.Angle.Between(target.view.x, target.view.y, px, py);
    const slotX = aimed ? aimed.x : target.view.x + Math.cos(angle) * radius;
    const slotY = aimed ? aimed.y : target.view.y + Math.sin(angle) * radius;
    const ghost = this.ephemeralFx(this.add.circle(px, py, 4.5, 0xfde047).setBlendMode(Phaser.BlendModes.ADD).setDepth(6), CAPTURE_ANIM.flyMs + 200);
    this.tweens.add({
      targets: ghost,
      x: slotX,
      y: slotY,
      duration: CAPTURE_ANIM.flyMs,
      ease: CAPTURE_ANIM.flyEase,
      onComplete: () => {
        ghost.destroy();
        const result = captureElectron(orbit);
        const arc = target.orbitArcs[result.count - 1];
        if (arc) {
          // 入场动画：从槽位缩放弹入，透明度渐显，参数可配
          arc.setPosition(slotX, slotY);
          arc.setVisible(true);
          arc.setAlpha(0);
          arc.setScale(0.3);
          this.tweens.add({
            targets: arc,
            alpha: 1,
            scale: 1,
            duration: CAPTURE_ANIM.settleMs,
            ease: CAPTURE_ANIM.settleEase
          });
          this.shatterAt(slotX, slotY, 0xfde047, 5, { size: CAPTURE_ANIM.settleMs * 1.2, life: 0.34, speed: 1.9, up: 0.2 });
        }
        if (aimed && aimed !== arc && aimed.visible) {
          // 同行电子共鸣脉冲
          aimed.setScale(CAPTURE_ANIM.resonateScale);
          this.tweens.add({ targets: aimed, scale: 1, duration: CAPTURE_ANIM.resonateMs, ease: 'Cubic.out' });
        }
        this.playTone(660, 0.06, 'sine', 0.05);
        // 还原态吸热降温（§2.2）：注入即吸热，还原是本作唯一的主动控温手段
        this.coolFromReduction(target.view.x, target.view.y);
        if (result.inertified) {
          this.overloadEnemy(target);
        } else {
          this.feedbackElectron(target.view.x, target.view.y - 56, 1, 0xFDE047);
        }
        // 祝福额外填充 + 遗物「还原稳定器」：散热涂层联动等（受共振冲刺倍率影响）
        const extraHits = Math.floor((this.boonExtraElectronReduce + this.relicReduceBonus / 10) * this.electronMult);
        for (let i = 0; i < extraHits; i++) {
          const extraResult = captureElectron(orbit);
          this.feedbackElectron(target.view.x + (i + 1) * 12, target.view.y - 56, 1, 0xFDE047);
          this.coolFromReduction(target.view.x, target.view.y);
          if (extraResult.inertified) {
            this.overloadEnemy(target);
            break;
          }
        }
        // 电子压制：伤害%加成转译为额外注入（还原态在此真实生效）
        if (!target.dead) {
          this.applyElectronPressure(orbit, 'reduced', () => {
            this.feedbackElectron(target.view.x + 12, target.view.y - 56, 1, 0xFDE047);
            this.coolFromReduction(target.view.x, target.view.y);
          }, () => this.overloadEnemy(target));
        }
      }
    });
  }

  /**
   * 还原满 8 颗电子：立即触发死亡判定，并播放惰化破碎动画。
   */
  private overloadEnemy(target: RuntimeEnemy): void {
    const orbit = target.orbit!;
    const removed = orbit.count;
    for (let index = 0; index < ORBIT_CAPACITY; index += 1) {
      const arc = target.orbitArcs[index];
      if (!arc.visible) continue;
      for (let shard = 0; shard < 4; shard += 1) {
        const particle = this.ephemeralFx(this.add.circle(arc.x, arc.y, 5, shard % 2 === 0 ? 0xff5c7a : 0xfde047)
          .setBlendMode(Phaser.BlendModes.ADD), 300 + 200);
        this.tweens.add({
          targets: particle,
          x: arc.x + this.fxRng.between(-92, 92),
          y: arc.y + this.fxRng.between(-92, 92),
          alpha: 0,
          scale: 0.25,
          duration: 300,
          onComplete: () => particle.destroy()
        });
      }
      arc.setVisible(false);
    }
    orbit.count = 0;
    target.stunTimer = 2.5;
    this.feedbackElectron(target.view.x, target.view.y - 40, -removed, 0xFDE047);
    this.cameraShake(60, 0.003);
    this.playTone(90, 0.25, 'sawtooth', 0.08);
    this.playTone(1320, 0.12, 'sine', 0.05);
    this.shatterAt(target.view.x, target.view.y, 0xfde047, 18, { size: 96, life: 0.5, speed: 2.9 });
    // 电子塞满容量 → 死亡判定（多层怪破层而非秒杀）
    this.breakLayerOrKill(target);
  }

  /**
   * 轨道电子归零 / 惰化后的统一入口：**先破层，层尽才死**。
   *
   * 用户 m18101「多层电子似乎未生效，打完一层怪就死了」：纯电子体系重构时这里被简化成
   * 直接 kill，但 `spawnEnemy` 仍在头顶按层数生成 pip —— 视觉说有 2~3 层、实际只有一个
   * 电子池。现在把总电子按层均分成若干段（`layerSize`）：打空一段就消耗一层、把电子
   * 回满到该段大小，并销毁一颗 pip；`layersLeft` 归零才真正死亡。
   */
  private breakLayerOrKill(target: RuntimeEnemy): void {
    if (target.layersLeft > 1) {
      target.layersLeft -= 1;
      target.orbit.count = Math.min(target.orbit.capacity, target.layerSize);
      const pip = target.layerPips.pop();
      if (pip) pip.destroy();
      this.pulseEnemyOrbit(target);
      this.shatterAt(target.view.x, target.view.y, target.glowTint, 16, { size: 84, life: 0.4, speed: 2.8, up: 0.6 });
      this.playSfx('hit-heavy');
      this.cameraShake(90, 0.0026);
      hapticStrike('heavy');
      // 破层给 0.25s 僵直：让玩家看清「这一层破了、怪还在」
      target.stunTimer = Math.max(target.stunTimer, 0.25);
      return;
    }
    this.killEnemy(target, target.view.x, target.view.y);
  }

  /** 氧化：逐颗湮灭轨道电子，返回实际抵消数（只改轨道，不判死）。 */
  private annihilateEnemyElectrons(target: RuntimeEnemy, count: number): number {
    let removed = 0;
    for (let i = 0; i < count && target.orbit.count > 0; i += 1) {
      if (!annihilatePair(target.orbit)) break;
      removed += 1;
    }
    if (removed > 0) this.pulseEnemyOrbit(target);
    return removed;
  }

  /** 还原：注入 1 颗电子；填满容量触发惰化，由 overloadEnemy 走完整死亡演出。 */
  private injectEnemyElectron(target: RuntimeEnemy): void {
    const result = captureElectron(target.orbit);
    this.pulseEnemyOrbit(target);
    if (result.inertified) this.overloadEnemy(target);
  }

  /**
   * 对敌人结算一次「电子层面的伤害」。
   * amount 不再是血量点数，只用于判定一次抵消 1 颗还是 2 颗电子
   * （沿用旧重击阈值 60，保持轻/重击分档手感不变）。
   */
  private damageEnemy(target: RuntimeEnemy, amount: number): number {
    if (target.dead) return 0;
    if (gameState.mode === 'reduced') {
      this.injectEnemyElectron(target);
      return 0;
    }
    const removed = this.annihilateEnemyElectrons(target, amount >= 60 ? 2 : 1);
    if (removed > 0 && target.orbit.count <= 0) this.breakLayerOrKill(target);
    return removed;
  }

  /**
   * 破碎粒子爆发：**替代一切「圆形环扩散」**的通用形体反馈。
   *
   * 用户 m03170 要求「不保留单纯圆形环的缩放、平移类特效」，m03752 又指出
   * 旧的圆环还在（敌人死亡与命中处）。与其逐个改，这里给一个统一出口：
   * 任何原本用 `add.circle(...).setStrokeStyle(...)` + `tween scale` 表达的
   * 「有事情发生了」，一律换成一批 `fx-shard`。
   *
   * 为什么是碎片而不是圆环：
   *  - 圆环只说明**位置**；碎片同时说明**材质**（硬、有棱角）与**方向**（被抛出去）；
   *  - 圆环在密集交火时会叠成同心圆噪声，碎片则自然散开；
   *  - 碎片走 `FxPool` 的粒子预算，低配档会自动少发，圆环是一人一个 GameObject。
   */
  private shatterAt(
    x: number,
    y: number,
    tint: number,
    n = 14,
    o: { size?: number; speed?: number; life?: number; up?: number } = {}
  ): void {
    this.fxKit?.particles.shatter(x, y, tint, n, o);
  }

  private killEnemy(target: RuntimeEnemy, x: number, y: number): void {
    if (target.dead) return;
    target.dead = true;
    // 死亡残渣：地面留一撮暗色碎屑 + 一块焦痕（搜打撤的「搜」记忆锚点）。
    // 取敌人光晕色作底，读起来是「这只怪留下的灰」而不是通用白点。
    this.deathResidue.spawn(x, y, target.glowTint || 0x8a94a6, target.isElite ? 1.16 : 1);
    // 击杀前把窗口内累加的伤害数字吐出来，否则最后一段伤害会随敌人消失而丢失
    this.flushHitFeedback(target);
    // 蓄力被打断：预警圈跟着一起收掉，不能留一个"要打人"的红圈在空地上
    this.cancelMeleeWindup(target);
    this.endChargeWindup(target);
    target.layerPips.forEach((pip) => pip.destroy());
    target.eliteRing?.destroy();
    target.eliteRing = null;
    // 用户 m18021 第 1 条：精英怪的 view 是**真实 Image**（普通怪是 WorldLayer 成员位，
    // 由世界层统一管理），击杀路径里只 setVisible(false)、没有任何销毁路径 ——
    // 每次精英击杀都会在显示列表留下一个隐形对象（含 Glow 滤镜）。补墙钟兜底回收。
    if (target.isElite) this.ephemeralFx(target.view as unknown as Phaser.GameObjects.Image, 1200);
    // 击杀专属音（计划 §5.2）：与普通命中分开，否则"打死了"没有确认感
    this.playSfx('kill');
    target.aura.setVisible(false);
    target.glow.setVisible(false);
    target.orbitArcs.forEach((arc) => arc.setVisible(false));
    const heatBonus = Math.floor(gameState.temperature / P.samples.killHeatDivisor);
    // 装备（低温样本仓）提升样本收益
    const killSamples = Math.round((P.samples.killBase + heatBonus) * this.gearSampleMult);
    gameState.samples += killSamples;
    gameState.kills += 1;
    // 遗物「电子心脏」：击杀回血
    if (this.relicHealOnKill > 0) {
      const healAmount = this.relicHealOnKill;
      // 击杀回复的是当前电子的电荷，不再有独立的 HP 条
      restorePlayerCharge(healAmount);
      this.feedbackPop(this.player.x, this.player.y - 40, 0x22C55E, 1);
      this.pulseHud('ehp');
    }
    this.playSfx('alert');
    this.playTone(pitchJitter(110), 0.18, 'sawtooth', 0.08);
    // 击杀反馈：按层级给出定格 + 屏震 + 缩放冲击（精英怪更高一级）
    this.applyFeedback(target.isElite ? 'elite' : 'kill');
    if (target.electronCapacity <= MIN_ENEMY_ELECTRONS) {
      const view = target.view;
      this.tweens.add({
        targets: view,
        scale: 0.05,
        alpha: 0,
        duration: 130,
        ease: 'Cubic.in',
        onComplete: () => view.setVisible(false)
      });
      this.playTone(500, 0.05, 'square', 0.05);
    } else {
      target.view.setVisible(false);
      // 击杀的形体反馈 = **破碎粒子**（用户：环状扩大特效换成破碎粒子）。
      //
      // 旧实现是一个 `add.circle` 描边圈从 0.5 放大到 5 —— 正是 m03170 点名
      // 要删除的「单纯圆形环的缩放」：它只说明了「这里有事情发生」，却不说明
      // 怪物是被打碎的。碎屑则同时交代了**材质**（硬、有棱角、会往下掉）与
      // **方向**（从命中点向外抛），与本作「深色底 + 亮描边几何」的语言一致。
      //
      // 参数取向：整批都用 `fx-shard`（10×10 多边形，不是柔边圆点），
      // 上抛 0.5 让几片先飞起来，重力 900 让它们砸回地面，寿命 0.55s。
      // 精英怪多给 10 片（26 vs 16），尺寸同档 —— 数量而不是体积表达「更强」。
      const shardColor = target.glowTint || 0x8a94a6;
      // 击杀的形体反馈 = **破碎粒子**（用户：环状扩大特效换成破碎粒子）。
      //
      // 旧实现是一个 `add.circle` 描边圈从 0.5 放大到 5 —— 正是 m03170 点名
      // 要删除的「单纯圆形环的缩放」：它只说明了「这里有事情发生」，却不说明
      // 怪物是被打碎的。碎屑则同时交代了**材质**（硬、有棱角、会往下掉）与
      // **方向**（从命中点向外抛），与本作「深色底 + 亮描边几何」的语言一致。
      //
      // 参数取向：整批都用 `fx-shard`（10×10 多边形，不是柔边圆点），
      // 上抛 0.5 让几片先飞起来，重力 900 让它们砸回地面，寿命 0.55s。
      // 精英怪多给 10 片（26 vs 16），尺寸同档 —— 数量而不是体积表达「更强」。
      // 少数几片亮色晶体在碎屑里闪一下，避免整批碎屑色发闷（仍不是圆环）。
      this.emitVisual('world.enemy.death', x, y, { tint: shardColor, elite: target.isElite });
    }
    if (target.kind === 'acid') this.spawnAcidPool(x, y);
    // 击杀 40% 概率掉落自由电子（特殊攻击的强化资源，可囤积在地面）
    this.spawnElectronDrop(x, y);
  }

  /**
   * 受伤屏幕红闪（Hades 复盘 P1-5）：复用 UIScene 已有的危险 vignette，不新增贴图与
   * GameObject。用 `TutorialController` 那套结构化可选访问（`?.()`），UIScene 不在时
   * 静默跳过 —— 玩家死亡收尾等阶段确实会先停掉 UIScene。
   */
  private flashDamageScreen(): void {
    const hud = this.scene.get('UIScene') as unknown as { flashDamage?: (seconds?: number) => void };
    hud.flashDamage?.();
  }

  /**
   * 玩家受伤的唯一入口。
   *
   * `segments` 是**同一次伤害事件内的段数**（默认 1）：玩家熔毁 3 段、Boss 熔毁 3 段、
   * Boss AOE 2 段。整段事件按总伤害一次性结算，不能再靠同帧里反复调用本方法 ——
   * 那样第 1 段点亮 0.7s 受击无敌帧后，后几段会被它原样吞掉（#46）。
   * 普通单段受击仍受受击无敌帧保护；冲刺/挥刀无敌对任何来源照旧生效。
   */
  /**
   * 遗物「价电子护盾」反伤（2026-12-12 按文案补实现）。
   *
   * 卡面写的是「受到伤害时，30% 概率反弹 50% 伤害」，但旧实现只是「概率触发后固定抵消
   * 最近敌人 1 颗轨道电子」——百分比与「反弹伤害」这两件事都没发生。
   *
   * 敌人血量以电子为单位（一颗 ≈ `P.relic.thornsDamagePerElectron` 点伤害），
   * 所以反伤走**伤害累计器**：每次触发的伤害记在目标头上，累计满一颗电子才真正扣除。
   * 这样「反弹 50%」在数学上是真的，特效上也能逐次看到伤害数字。
   */
  private applyThornsReflect(incoming: number): void {
    if (this.relicThornsChance <= 0 || this.relicThornsReflectPct <= 0) return;
    if (this.rng.float() * 100 >= this.relicThornsChance) return;
    const reflected = Math.max(1, Math.round((incoming * this.relicThornsReflectPct) / 100));
    let target: RuntimeEnemy | null = null;
    let nearestDist = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy.view.visible) continue;
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
      if (d < nearestDist && d < P.relic.thornsRange) {
        nearestDist = d;
        target = enemy;
      }
    }
    // 触发就该有反馈：无论打没打满一颗电子，都先让玩家看见「盾弹回去了」
    this.feedbackPop(this.player.x, this.player.y - 80, 0x8B5CF6, 1);
    this.pulseHud('ehp');
    if (!target) return;
    const pooled = (this.relicThornsPools.get(target) ?? 0) + reflected;
    const electrons = Math.floor(pooled / P.relic.thornsDamagePerElectron);
    this.relicThornsPools.set(target, pooled - electrons * P.relic.thornsDamagePerElectron);
    if (electrons <= 0) return;
    const removed = this.annihilateEnemyElectrons(target, electrons);
    if (removed > 0) {
      this.damageImpact(target.view.x, target.view.y - 30, removed, '#8B5CF6');
      if (target.orbit.count <= 0) this.breakLayerOrKill(target);
    }
  }

  private damagePlayer(segments = 1): void {
    if (this.playerDying) return;
    // 冲刺全程无敌：本作主输出是 360° 近战挥斩，玩家必须贴脸；没有切入资本时
    // "靠近"是纯亏的。此处免疫来自敌人、弹幕、陷阱的全部伤害。
    if (this.dashMotionTimer > 0) return;
    // 受伤后的短暂无敌：挡住贴身连击的逐次结算与反馈轰炸，给玩家一个能退出来的空档。
    // 多段事件是脚本化重击，整段一次结算，不受这条无敌帧拦截（#46）。
    if (segments <= 1 && this.playerHurtIFrameTimer > 0) return;
    // 挥刀瞬间无敌（用户 m17949）：冲锋与挥砍本身就是「用进攻换安全」的手段。
    if (this.playerSwingIFrameTimer > 0) return;
    // 温度档位（设计文档 §6.1）：过热(60-80)敌人伤害 +10%，临界(80+) +20%
    const heatDmgMult = gameState.temperature >= 80 ? 1.2 : gameState.temperature >= 60 ? 1.1 : 1;
    const incoming = Math.round(10 * heatDmgMult) * segments;
    // 玻璃大炮的额外价电子代价由 damagePlayerState 结算：只有护盾没全额吸收时才扣
    //（用户：完全吸收则不扣价电子）。这里只在实际吃到伤害时补反馈。
    const result = damagePlayerState(incoming, { glassCannonPenalty: this.boonGlassCannonPenalty });
    if (result.died) {
      this.playerDeath();
      return;
    }
    if (this.boonGlassCannonPenalty > 0 && result.absorbed < incoming) {
      this.feedbackPop(this.player.x, this.player.y - 80, 0xFF4D2E, 2);
      this.pulseHud('danger');
    }
    this.applyFeedback('playerHurt');
    this.flashDamageScreen();
    // 受击僵直 0.1s：只锁玩家自己的移动输入，不触碰敌人（m17275）
    this.playerStaggerTimer = 0.1;
    this.playerHurtIFrameTimer = P.player.hurtIFrameSec;
    // 受击形变：向内挤压一下，配合屏震把"被打到"的信息做实
    this.playPlayerSquash(0.16, 0.2);
    this.playTone(pitchJitter(180), 0.1, 'square', 0.08);
    emit('damage', { amount: incoming, mode: 'enemy' });
    // 受击即时的电子反馈：轨道转为受击/失电子状态 + 本体白闪 + 一团受击雾。
    // 白闪只 120ms、面积小，是「我挨打了」的硬提示，必须留在 ADD 层；
    // 至于「被打中的那团东西」，改由逸散光雾承担——失电子时雾更浓、更红。
    this.setPlayerOrbitState(result.lostElectron ? 'lost' : 'hurt', result.lostElectron ? 0.45 : 0.24);
    this.attackRecoil = Math.max(this.attackRecoil, 0.5);
    // 玩家受击白闪（半径 56 / alpha .4 / 120ms / ×1.3 / 深度 5）走 VisualEvent：
    // 与「扣血」「轨道态切换」同源，换房/重开时能被 director 一并作废。
    this.emitVisual('player.hurt', this.player.x, this.player.y, undefined, 'player');
    this.player.setTint(0xff8a8a);
    this.time.delayedCall(110, () => {
      if (!this.playerDying) this.applyModeTint();
    });
    // 飞散电子仍要能数出「掉了几颗」：这一小簇**清晰的**微粒是数量线索，
    // 交给共享粒子池（原先是每个电子一个 Circle + 一个 tween，逐次新建）。
    if (result.lostElectron) {
      this.fx.burst(this.player.x, this.player.y, 130, 8, 0xfde047, { speed: 5.2, life: 0.34, size: 0.06 });
    }
    if (result.lostElectron) {
      this.feedbackElectron(this.player.x, this.player.y - 62, -1, 0xFF5C7A, true);
      this.cameraShake(80, 0.004);
      this.playTone(120, 0.2, 'sawtooth', 0.09);
      this.orbitColor = 0xff5c7a;
      this.shatterAt(this.player.x, this.player.y, 0xff5c7a, 18, { size: 104, life: 0.55, speed: 3.2, up: 0.6 });
      this.time.delayedCall(400, () => {
        if (!this.playerDying) this.orbitColor = gameState.dyeColor || 0x67e8f9;
      });
    }
    // 遗物「价电子护盾」反伤：按文案实现——概率触发、按比例反弹伤害
    this.applyThornsReflect(incoming);
  }

  private applyModeTint(): void {
    this.player.setTint(gameState.mode === 'oxidized' ? 0xffb08a : 0xfff7c2);
  }

  private playerDeath(): void {
    if (this.playerDying) return;
    this.playerDying = true;
    this.upgradeSelectionActive = false;
    this.removeBoonKeyHandler();
    this.playSfx('hurt');
    // 关闭祝福选择面板（防止死亡时残留）
    const overlay = document.getElementById('upgrade-overlay');
    if (overlay) overlay.classList.remove('show', 'fade-out');
    // 只清选中态：卡片节点留在缓存里，下局直接复用（清空会让下次开面板重建）
    this.upgradeView?.setSelection(null);
    gameState.valence = 0;
    gameState.charge = 0;
    this.playerBody.setAcceleration(0, 0);
    this.playerBody.setVelocity(0, 0);
    this.orbitElectrons.forEach((sat) => {
      this.tweens.add({
        targets: sat.electron,
        x: sat.electron.x + this.fxRng.between(-160, 160),
        y: sat.electron.y + this.fxRng.between(-160, 160),
        alpha: 0,
        duration: 600,
        ease: 'Cubic.out'
      });
      this.tweens.add({ targets: sat.glow, alpha: 0, duration: 300 });
    });
    this.tweens.add({
      targets: this.player,
      scale: 0.05,
      alpha: 0,
      angle: 360,
      duration: 700,
      ease: 'Cubic.in'
    });
    const flash = this.ephemeralFx(this.add.circle(this.player.x, this.player.y, 40, 0xffffff, 0.85)
      .setBlendMode(Phaser.BlendModes.ADD), 500 + 200);
    this.tweens.add({ targets: flash, alpha: 0, scale: 3, duration: 500, onComplete: () => flash.destroy() });
    this.cameraShake(150, 0.006);
    this.playTone(60, 0.6, 'sawtooth', 0.1);
    this.time.delayedCall(1000, () => this.settleDeathOnce());
  }

  /**
   * 死亡延迟结算（playerDeath 的 1s 延迟回调）。
   * 首行闩检查：撤离（或死亡）已结算时直接返回——撤离成功后战报仍在展示，
   * 延迟死亡回调不得二次兑现样本、重复扣装备或覆写战报；
   * 普通死亡（runSettled 在 run 开始时为 false）照常结算。
   */
  private settleDeathOnce(): void {
    if (this.runSettled) return;
    emit('death', { samples: gameState.samples });
    // §13.1 + 核心循环「死亡丢失未保险样本」：携带样本随死亡丢失，
    // 但累计击杀/深度/Boss 进度照常记录（Fail forward 体现在成长而非样本）。
    // 修正前死亡会把携带样本全额存入档案，导致"送死比撤离更赚"，直接破坏搜打撤循环。
    const lostSamples = P.progression.loseCarriedSamplesOnDeath ? gameState.samples : 0;
    applyProgress({
      samples: lostSamples > 0 ? 0 : gameState.samples,
      kills: gameState.kills,
      bestDepth: Math.max(1, gameState.roomIndex),
      bestLayer: gameState.layer
    });
    // 隐藏关保护：在隐藏关（最终 Boss 房）或隐藏撤离点死亡，本局收益不丢失
    // （样本/战利品入库）。判据必须包含房间类型：终极 Boss 战里死亡时
    // `extractionDef` 还停在上一间房的类型上，只判 def.id 永远不成立——
    // 这正是「终极 Boss 失败保护未生效」（用户 2026-12-12 上报）的根因。
    const hiddenProtection = this.roomDef?.type === 'finalBoss' || this.extractionDef.id === 'hidden';
    let protectedSamples = 0;
    if (hiddenProtection) {
      protectedSamples = gameState.samples;
      profileState.samples += protectedSamples;
      this.feedbackPop(this.player.x, this.player.y - 40, 0xFFD700, 1);
    }
    // 搜打撤：死亡时 loadout 来源按 source 扣仓库（含已替换进携带格的），loot 来源丢失；
    // 隐藏关保护把 loot 全部入库（含穿戴中的），loadout 来源的死亡风险不变。
    // 与撤离路径同构：结算与落闩拆成 try/finally——settleGearForRun 若抛错，
    // 闩已生效、局内装备已清空，重入路径拿不到可二次结算的实例（极端路径也不再重复结算）。
    let deathGear: { lost: string[]; banked: string[] };
    try {
      deathGear = settleGearForRun('death', gameState.wornGear, gameState.carriedGear, {
        protectLoot: hiddenProtection,
        disposed: gameState.disposedGear
      });
    } finally {
      // 无论成败都清空局内装备：入账后清场，抛错也不留可二次结算的现场。
      this.markRunSettled();
    }
    // 死亡战报：丢失明明白白划线呈现，保留的成长给出 Fail forward 安慰
    this.showRunReport(
      '实验事故',
      '#FF5C7A',
      [
        { label: lostSamples > 0 ? '丢失样本' : '样本', value: hiddenProtection ? `+${protectedSamples}（入库）` : lostSamples > 0 ? `-${lostSamples}` : `${gameState.samples}` },
        // 隐藏关保护只救 loot：入库与丢失必须同时列出，不能把仍扣仓库的 loadout 写成「已入库」
        ...(hiddenProtection
          ? [{ label: '入库装备', value: deathGear.banked.length > 0 ? `${deathGear.banked.length} 件` : '—' }]
          : []),
        { label: '丢失装备', value: deathGear.lost.length > 0 ? `${deathGear.lost.length} 件` : '—' },
        { label: '本次击杀', value: `${gameState.kills}` },
        { label: '到达深度', value: `第 ${gameState.layer + 1} 层 · 房间 ${gameState.roomIndex + 1}` },
        { label: '保留进度', value: '已记录', total: true }
      ],
      [
        ...deathGear.banked.map((id) => ({ id, lost: false })),
        ...deathGear.lost.map((id) => ({ id, lost: true }))
      ],
      hiddenProtection
        ? deathGear.banked.length > 0
          ? '隐藏关保护生效 · 战利品已入库 · 出击装备仍按死亡扣除'
          : '隐藏关保护生效 · 本局无战利品入库 · 出击装备仍按死亡扣除'
        : '实验数据已保留 · 死亡永远带来成长'
    );
    resetRun();
    this.resetBoonState();
    this.reportContinue = () => this.transitionToLobby();
  }

  /**
   * 战斗 → 大厅的统一过渡（用户 m07910 第 2 条）。
   * 死亡与撤离两处原先各写一份 `fadeOut(900, 10,14,26)` + `delayedCall(950)`，
   * 与 LobbyScene 的 `fadeIn(1000, 7,21,34)` 颜色差一档、时长各说各话，
   * HUD 还被硬切——整段读作「跳」而不是「回」。
   */
  private transitionToLobby(): void {
    const out = SCENE_TRANSITION.out;
    // 幕布落下：z-index 高于结算遮罩，所以整屏（含结算单）一起渐暗，
    // 读作一次「熄灯」；相机同步压暗只是极慢设备上幕布迟到时的兜底。
    void curtainDown(out);
    this.cameras.main.fadeOut(out, SCENE_TRANSITION.color.r, SCENE_TRANSITION.color.g, SCENE_TRANSITION.color.b);
    // **必须用 DOM 计时器**：结算/状态遮罩开着时 renderGate 把 Phaser 主循环 sleep 掉了，
    // this.time.delayedCall 根本不会推进（第一版就卡在幕布全黑处不动）。
    window.setTimeout(() => {
      // 先唤醒主循环，再摘遮罩、切场景：scene.start 需要下一帧的 SceneManager 处理。
      releaseRenderGate();
      this.hideRunReport(true);
      this.scene.stop('UIScene');
      this.scene.start('LobbyScene');
    }, out + 90);
  }

  // 冲刺引爆（h-dash-detonate）：冲刺「结束」时爆炸，夺取范围内敌人各 n 颗电子。
  // 由 update 中 dashControlActive 的收尾分支（dashMotionTimer 归零那一刻）调用，对齐文案「冲刺结束爆炸」。
  private dashDetonate(): void {
    if (this.boonDetonateCount <= 0) return;
    const detonateRadius = P.boon.detonateRadius * this.boonAoeMult;
    for (const enemy of this.enemies) {
      if (!enemy.view.visible) continue;
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, enemy.view.x, enemy.view.y);
      if (d < detonateRadius) {
        const mode = gameState.mode;
        if (enemy.orbit && enemy.enteredCombat) {
          if (mode === 'oxidized') this.oxidizeInteraction(enemy, enemy.view.x, enemy.view.y);
          else this.reduceInteraction(enemy, enemy.view.x, enemy.view.y);
          // 基础互动已取 1 颗，剩余按强化等级补齐
          this.stealElectrons(enemy, this.boonDetonateCount - 1, '#FF8A4C');
        } else {
          const spectralBonus = 1 + this.getSpectralBonus(enemy);
          const finalDmg = 5 * spectralBonus;
          const detonateRemoved = this.damageEnemy(enemy, finalDmg);
          this.damageImpact(enemy.view.x, enemy.view.y - 30, detonateRemoved, '#FF8A4C');
        }
      }
    }
  }

  private doDash(): void {
    const isSecondDash = this.dashCount === 1;
    this.dashCount = isSecondDash ? 0 : 1;
    this.dashNextReadyTimer = isSecondDash ? 0 : P.dash.nextReadySec;
    this.dashWindowTimer = isSecondDash ? 0 : P.dash.windowSec;
    if (isSecondDash) gameState.dashCd = this.dashCooldownSeconds();
    const dir = this.lastDirection.clone();
    // 二段冲刺更远更快（用户 m02094）：位移与速度都按二段专用参数走
    const dashMotion = isSecondDash ? P.dash.secondMotionSec : P.dash.motionSec;
    const dashVelocity = isSecondDash ? P.dash.secondVelocity : P.dash.velocity;
    const dashMaxVelocity = isSecondDash ? P.dash.secondMaxVelocity : P.dash.maxVelocity;
    // 无敌窗口仍是 motionSec（起步加速不应该额外送无敌时间）
    this.dashMotionTimer = dashMotion;
    // 速度控制窗口 = 运动时长 + 起步加速段：起步是「平滑升速」而不是 0 → 峰值一跳，
    // 多出来的 ramp 时长用来补偿升速段少走的距离，整体位移基本不变。
    const dashScale = this.fxKit?.timeWarp.playerScale ?? 1;
    this.dashDirX = dir.x;
    this.dashDirY = dir.y;
    this.dashPeakSpeed = dashVelocity * dashScale;
    // 起步速度取「当前速度在冲刺方向上的投影」：从奔跑切冲刺是连续加速，不是从 0 起跳
    this.dashStartSpeed = dashStartSpeed(
      this.playerBody.velocity.x * dashScale,
      this.playerBody.velocity.y * dashScale,
      dir.x,
      dir.y,
      this.dashPeakSpeed
    );
    this.dashControlTotal = dashMotion;
    this.dashControlTimer = this.dashControlTotal;
    this.dashControlActive = true;
    // 加速段截到运动窗口之内：窗口结束时正好顶到峰值（详见 dashRampSec 的注释）
    this.dashRampSec = Math.min(P.dash.rampInSec, dashMotion);
    // 收尾时长按段选：一段 1s 的长减速滑行，二段是「空爆」所以急收（0.05s）。
    this.dashExitBlendSec = isSecondDash ? P.dash.secondExitBlendSec : P.dash.exitBlendSec;
    // **打断**上一段的减速：一段的 1s 收尾还在跑时按二段，必须在同一帧清掉，
    // 否则两段减速会叠加成一条又长又慢的曲线（用户 2026-12-12 明确要求不叠加）。
    this.dashExitTimer = 0;
    this.dashExitFromSpeed = 0;
    // 冲刺拉伸：沿移动方向拉长本体，让位移方向与速度感一致
    this.playPlayerSquash(0.16, 0.2, true);
    // 冲刺音（语义修正）：原先借用 collapse（Chemic 的"面板收起"），
    // 玩家会把冲刺听成关面板。dash 是清单里为冲刺准备的语义。
    this.playSfx('dash');
    // 冲刺速度同样跟玩家自己的时间步（慢放里玩家也慢时，冲刺不会跑出「世界时间」）
    this.playerBody.setMaxVelocity(dashMaxVelocity * dashScale, dashMaxVelocity * dashScale);
    this.playerBody.setVelocity(this.dashDirX * this.dashStartSpeed, this.dashDirY * this.dashStartSpeed);
    // ---- 冲刺祝福 ----
    // 碳纤冲刺：冲刺获得护盾（先于 EHP 吸收伤害）
    if (this.boonDashShield > 0) {
      this.gainShield(this.boonDashShield, 'dash');
      const ring = this.ephemeralFx(this.add.circle(this.player.x, this.player.y, 70, 0x67e8f9, 0)
        .setStrokeStyle(3, 0x67e8f9, 0.8)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(90), 300 + 200);
      this.tweens.add({ targets: ring, scale: 2, alpha: 0, duration: 300, onComplete: () => ring.destroy() });
    }
    // 氧化雾：冲刺起点留下毒雾（每秒夺取敌人电子）
    if (this.boonMistDps > 0) {
      this.spawnMist(this.player.x, this.player.y, this.boonMistDps);
    }
    // 冲刺引爆：已移到「冲刺结束」触发（见 dashDetonate()，由 update 中 dashControlActive 的收尾分支调用），
    // 对齐文案 h-dash-detonate「冲刺结束爆炸」；不再于冲刺开始时结算。
    // 共振冲刺：下一次攻击电子夺取倍率
    if (this.boonEchoMult > 1) {
      this.nextAttackBoost = this.boonEchoMult;
      this.feedbackPop(this.player.x, this.player.y - 62, 0xA78BFA, 1);
    }
    // 冲刺表现走事件（`player.dash`）：二段是「空爆」，一段只是一圈小气环。
    // 形状由 ShockFx/GlintFx 决定，这里只声明「发生了哪种冲刺、朝哪儿」。
    this.emitVisual('player.dash', this.player.x, this.player.y, {
      second: isSecondDash ? 1 : 0,
      tint: 0x67e8f9,
      dirX: dir.x,
      dirY: dir.y
    });
    if (isSecondDash) {
      // 空爆的「力量感」有一半在镜头与节奏里，不在形状里：
      //  - 强屏震 + 推近（受屏震开关控制）
      //  - 世界慢放 0.3s（`P.dash.secondWarp`，与切换氧化/还原同一套 timeWarp，
      //    但玩家豁免：世界被炸得让了一下路，而玩家自己的冲刺不被减速，
      //    否则会打断位移手感）
      //  - 玩家本体沿冲刺方向再硬拉一次（冲锋的形变）
      this.fxKit?.cinematic.shake(140, 0.0045);
      this.fxKit?.cinematic.punchZoom(1.03, 160);
      const warp = P.dash.secondWarp;
      this.fxKit?.timeWarp.burst({
        scale: warp.scale,
        holdMs: warp.holdMs,
        rampInMs: warp.rampInMs,
        rampOutMs: warp.rampOutMs,
        includePlayer: warp.includePlayer
      });
      this.playPlayerSquash(0.34, 0.18, true);
      this.setPlayerOrbitState('attack', 0.34);
      this.playTone(520, 0.12, 'triangle', 0.08);
    } else {
      this.setPlayerOrbitState('attack', 0.18);
      this.playTone(340, 0.1, 'triangle', 0.05);
    }
  }

  private requestDash(): void {
    // 冷却中不丢弃输入：记入缓冲窗口，冷却一结束立即兑现（宽容 ≠ 纵容，窗口仅 DASH_BUFFER_SEC）
    if (gameState.dashCd > 0) {
      this.dashBufferTimer = DASH_BUFFER_SEC;
      return;
    }
    if (this.dashCount === 1 && this.dashNextReadyTimer > 0) {
      this.dashBufferTimer = DASH_BUFFER_SEC;
      return;
    }
    if (this.dashCount > 1) return;
    this.doDash();
  }

  private updateEnemyProjectiles(delta: number): void {
    // B2-2a：弹体无显示对象；批已在 updateProjectiles（本帧首个消费者）清空
    this.enemyProjectiles = this.enemyProjectiles.filter((shot) => {
      const view = shot;
      view.x += shot.vx * delta;
      view.y += shot.vy * delta;
      // 护盾墙拦截
      for (const wall of this.shieldWalls) {
        const dx = view.x - wall.x;
        const dy = view.y - wall.y;
        const cos = Math.cos(-wall.angle);
        const sin = Math.sin(-wall.angle);
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        if (Math.abs(lx) < wall.halfW && Math.abs(ly) < wall.halfH) {
          const hit = this.ephemeralFx(this.add.circle(view.x, view.y, 12, 0x67e8f9, 0.7)
            .setBlendMode(Phaser.BlendModes.ADD).setDepth(92), 200 + 200);
          this.tweens.add({ targets: hit, scale: 2.2, alpha: 0, duration: 200, onComplete: () => hit.destroy() });
          return false;
        }
      }
      if (Phaser.Math.Distance.Between(view.x, view.y, this.player.x, this.player.y) < 50) {
        this.damagePlayer();
        return false;
      }
      if (computeDiamondS(this.diamond, view.x, view.y) > 1.05) {
        return false;
      }
      // 存活的弹体：SDF 三件套（光晕 + 填充 + 描边），与旧 2-Arc 视觉一致
      if (this.shotBatch) {
        const b = this.shotBatch;
        b.disc(view.x, view.y, shot.glowR, shot.color, shot.glowA);
        b.disc(view.x, view.y, shot.r, shot.color, 1);
        b.ring(view.x, view.y, shot.r, shot.strokeW, shot.strokeColor, 1);
      }
      return true;
    });
  }

  private updateShieldWalls(delta: number): void {
    this.shieldWalls = this.shieldWalls.filter((wall) => {
      wall.ttl -= delta;
      if (wall.ttl <= 0) {
        this.tweens.killTweensOf(wall.view);
        this.ephemeralFx(wall.view, 160 + 200);
        this.tweens.add({ targets: wall.view, alpha: 0, scale: 0.6, duration: 160, onComplete: () => wall.view.destroy() });
        return false;
      }
      return true;
    });
  }

  private spawnAcidPool(x: number, y: number): void {
    this.acidPools.push({ x, y, radius: 90, ttl: 6, tick: 0 });
  }

  private updateAcidPools(delta: number): void {
    this.acidPools = this.acidPools.filter((pool) => {
      pool.ttl -= delta;
      if (pool.ttl <= 0) return false;
      if (Phaser.Math.Distance.Between(this.player.x, this.player.y, pool.x, pool.y) < pool.radius) {
        pool.tick -= delta;
        if (pool.tick <= 0) {
          pool.tick = 1.2;
          this.damagePlayer();
        }
      }
      return true;
    });
  }

  /** 投掷炸弹：向落点抛出一枚炸弹，飞行到点后 AoE 爆炸伤害玩家。 */
  private throwBomb(fromX: number, fromY: number, toX: number, toY: number): void {
    const total = 1.1;
    // 用户 m18021 第 1 条：炸弹体由 updateBombs 回收（位于 update() 早退之后）；补墙钟兜底。
    const view = this.ephemeralFx(this.add.circle(fromX, fromY, 9, 0x2f2f3a, 1)
      .setStrokeStyle(2, 0xff4d6d, 0.95)
      .setDepth(120), total * 1000 + 400);
    this.bombs.push({ view, fromX, fromY, toX, toY, ttl: total, total, radius: 130 });
    this.playTone(140, 0.1, 'square', 0.05);
  }

  private updateBombs(delta: number): void {
    this.bombs = this.bombs.filter((bomb) => {
      bomb.ttl -= delta;
      const p = 1 - Math.max(0, bomb.ttl / bomb.total);
      // 直线插值轨迹：屏幕上就是一条线，没有高度项。
      // （原注释写「抛物线…高度随 p 波动」但代码里并无该项，
      //   注释与实现自相矛盾；此处如实描述实现，不擅自改成真抛物线——
      //   那属于玩法/观感改动，需另行确认。）
      const x = bomb.fromX + (bomb.toX - bomb.fromX) * p;
      const y = bomb.fromY + (bomb.toY - bomb.fromY) * p;
      bomb.view.setPosition(x, y);
      // 用权威模拟时钟而不是挂钟：暂停/定格时炸弹闪烁随之冻结，
      // 且不会因浏览器节流产生与模拟不一致的观感（规格 §I.1 时钟分离）。
      bomb.view.setAlpha(0.5 + 0.5 * Math.sin(this.clock.sim * 12.6));
      if (bomb.ttl <= 0) {
        bomb.view.destroy();
        this.shatterAt(x, y, 0xff4d6d, Math.round(bomb.radius / 6), { size: bomb.radius * 1.5, life: 0.45, speed: 3.0, up: 0.5 });
        // 圆环预知区：0.45s 后二次判定，此处即时爆炸
        if (Phaser.Math.Distance.Between(this.player.x, this.player.y, x, y) < bomb.radius) {
          this.cameraShake(90, 0.005);
          this.damagePlayer();
        }
        return false;
      }
      return true;
    });
  }

  /** 生成烟雾云：深色遮罩模糊玩家视野，持续 fadeOut。 */
  private spawnSmoke(x: number, y: number, radius = 230, ttl = 5): void {
    // 用户 m18021 第 1 条：烟雾云由 updateSmokeClouds 回收，而它排在 update() 的早退之后；
    // 补墙钟兜底，任何路径下都会销毁。
    const view = this.ephemeralFx(this.add.circle(x, y, radius, 0x0b1220, 0.42)
      .setDepth(115), ttl * 1000 + 400);
    this.smokeClouds.push({ view, ttl, maxTtl: ttl });
  }

  private updateSmokeClouds(delta: number): void {
    this.smokeClouds = this.smokeClouds.filter((cloud) => {
      cloud.ttl -= delta;
      cloud.view.setAlpha(0.42 * Math.max(0, cloud.ttl / cloud.maxTtl));
      if (cloud.ttl <= 0) {
        cloud.view.destroy();
        return false;
      }
      return true;
    });
  }

  /** 敌人/射线攻击：0.55s 瞄准预警（红色线束收缩提示）→ 发射光束 → 两次命中判定，玩家可闪避。 */
  private enemyBeamAttack(fx: number, fy: number, angle: number): void {
    const beamLen = 720;
    const width = 34;
    const warnMs = 550;

    // 1. 预警：红色细线从发射点指向命中方向，逐渐变亮收缩（提示玩家移开）
    const warn = this.add.graphics().setDepth(103).setBlendMode(Phaser.BlendModes.ADD);
    warn.lineStyle(2, 0xff4d6d, 0.45);
    warn.beginPath();
    warn.moveTo(fx, fy);
    warn.lineTo(fx + Math.cos(angle) * beamLen, fy + Math.sin(angle) * beamLen);
    warn.strokePath();
    this.tweens.add({
      targets: warn,
      alpha: { from: 0.3, to: 0.9 },
      duration: warnMs / 3,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.inOut'
    });
    // 预警期结束销毁
    this.time.delayedCall(warnMs, () => {
      if (warn.active) {
        this.ephemeralFx(warn, 80 + 200);
        this.tweens.add({ targets: warn, alpha: 0, duration: 80, onComplete: () => warn.destroy() });
      }
    });

    // 2. 真实光束（延迟到预警之后）
    this.time.delayedCall(warnMs, () => {
      const laser = this.ephemeralFx(this.add.graphics().setDepth(104).setBlendMode(Phaser.BlendModes.ADD), 480 + 200);
      laser.lineStyle(4, 0x38bdf8, 0.95);
      laser.beginPath();
      laser.moveTo(fx, fy);
      laser.lineTo(fx + Math.cos(angle) * beamLen, fy + Math.sin(angle) * beamLen);
      laser.strokePath();
      this.tweens.add({ targets: laser, alpha: 0, duration: 480, onComplete: () => laser.destroy() });

      const trigger = (): void => {
        const dxv = Math.cos(angle);
        const dyv = Math.sin(angle);
        const rx = this.player.x - fx;
        const ry = this.player.y - fy;
        const t = Math.max(0, Math.min(1, (rx * dxv + ry * dyv) / beamLen));
        const px = fx + t * dxv * beamLen;
        const py = fy + t * dyv * beamLen;
        if (Phaser.Math.Distance.Between(this.player.x, this.player.y, px, py) < width + 20) {
          this.damagePlayer();
          this.cameraShake(60, 0.004);
        }
      };
      trigger();
      this.time.delayedCall(440, () => { if (laser.active) trigger(); });
      this.playTone(700, 0.12, 'sine', 0.06);
    });
  }

  /** 生成一片持续结算的场地池（氧化雾 / 腐蚀酸池）：范围内每秒夺取 count 颗电子。 */
  private spawnMist(x: number, y: number, count: number, color = 0x67e8f9, radius = 70, ttl = 4.5): void {
    // 用户 m18021 第 1 条：毒雾池由 updateMistPools 回收（位于 update() 早退之后），
    // 且 mistPools 不在清场列表里 —— 给 view/halo 补墙钟兜底，保证任何路径下都会销毁。
    const mistTtl = ttl * 1000 + 800;
    const halo = this.ephemeralFx(this.add.circle(x, y, radius + 20, color, 0.1)
      .setBlendMode(Phaser.BlendModes.ADD), mistTtl);
    const view = this.ephemeralFx(this.add.circle(x, y, radius, color, 0.22)
      .setStrokeStyle(2.5, color, 0.75)
      .setBlendMode(Phaser.BlendModes.ADD), mistTtl);
    this.mistPools.push({ view, halo, x, y, radius, ttl, maxTtl: ttl, tick: 0, count, color });
    this.tweens.add({ targets: [view, halo], scale: { from: 0.4, to: 1 }, alpha: { from: 0, to: 1 }, duration: 300, ease: 'Cubic.out' });
  }

  private updateMistPools(delta: number): void {
    this.mistPools = this.mistPools.filter((pool) => {
      pool.ttl -= delta;
      const life = pool.ttl / pool.maxTtl;
      pool.view.setAlpha(0.16 + Math.min(0.4, life * 0.4));
      pool.halo.setAlpha(0.04 + Math.min(0.08, life * 0.08));
      // 池内上浮气泡（用户 2026-10-25：毒雾要有可读的「存在感」）——fx 池零对象
      pool.bubbleAcc = (pool.bubbleAcc ?? 0) - delta;
      if (pool.bubbleAcc <= 0 && this.fx.hasCosmeticRoom()) {
        pool.bubbleAcc = 140;
        const po = this.fx.opts();
        po.tint = pool.color;
        po.vx = this.fxRng.between(-10, 10);
        po.vy = this.fxRng.between(-34, -16);
        po.life = 0.7;
        po.s0 = 0.3;
        po.s1 = 0.04;
        po.a0 = 0.7;
        po.a1 = 0;
        po.cosmetic = true;
        const ang = this.fxRng.float() * Math.PI * 2;
        const rr = this.fxRng.float() * pool.radius * 0.8;
        this.fx.particle(FX_TEX.spark, pool.x + Math.cos(ang) * rr, pool.y + Math.sin(ang) * rr * 0.6, po);
      }
      if (pool.ttl <= 0) {
        this.ephemeralFx(pool.view, 200 + 200);
        this.ephemeralFx(pool.halo, 200 + 200);
        this.tweens.add({ targets: [pool.view, pool.halo], alpha: 0, duration: 200, onComplete: () => { pool.view.destroy(); pool.halo.destroy(); } });
        return false;
      }
      // 对范围内敌人持续结算（每 POOL_TICK_SEC 秒一次，与描述「每秒」一致）
      pool.tick -= delta;
      if (pool.tick <= 0) {
        pool.tick = POOL_TICK_SEC;
        const css = `#${pool.color.toString(16).padStart(6, '0').toUpperCase()}`;
        for (const enemy of this.enemies) {
          if (!enemy.view.visible) continue;
          const d = Phaser.Math.Distance.Between(pool.x, pool.y, enemy.view.x, enemy.view.y);
          if (d > pool.radius + enemy.view.displayWidth / 2) continue;
          const mode = gameState.mode;
          if (enemy.orbit && enemy.enteredCombat) {
            if (mode === 'oxidized') this.oxidizeInteraction(enemy, enemy.view.x, enemy.view.y);
            else this.reduceInteraction(enemy, enemy.view.x, enemy.view.y);
            // 池子标称「每秒夺取 count 颗」，基础互动已取 1 颗，剩余补齐
            this.stealElectrons(enemy, pool.count - 1, css);
          } else {
            const spectralBonus = 1 + this.getSpectralBonus(enemy);
            const finalDmg = pool.count * 5 * spectralBonus;
            const poolRemoved = this.damageEnemy(enemy, finalDmg);
            this.damageImpact(enemy.view.x, enemy.view.y - 30, poolRemoved, css);
          }
        }
      }
      return true;
    });
  }

  /** 击杀掉落自由电子（40% 概率）：接触拾取 +1，可囤积在地面作为特殊攻击资源。 */
  private spawnElectronDrop(x: number, y: number): void {
    if (this.rng.float() > 0.4) return;
    const world = this.world;
    if (!world) return;
    // 成员位（M1 路线 B）：光晕 + 主体各占 world-atlas 一个帧槽，两个带成员
    // 而不是两个显示对象；浮动 tween 写的是 MemberSprite 的 y/scale 访问器。
    // 光晕帧整框 48px 内 r22、主体帧 32px 内 r13——scale 1 即原 Arc 半径，
    // 原样保留 from 1 → to 1.15 的浮动补间参数。
    const halo = world.spawn('drops', WL_TEX.halo, x, y)
      .setTint(0x67e8f9)
      .setAlpha(0.1);
    const view = world.spawn('drops', WL_TEX.electron, x, y);
    this.tweens.add({
      targets: [view, halo],
      y: y - 10,
      scale: { from: 1, to: 1.15 },
      duration: 700,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.inOut'
    });
    this.electronDrops.push({ view, halo, fullHintCd: 0 });
  }

  private updateElectronDrops(delta: number): void {
    this.electronDrops = this.electronDrops.filter((drop) => {
      const dist = Phaser.Math.Distance.Between(this.player.x, this.player.y, drop.view.x, drop.view.y);
      // 磁吸：靠近时掉落物加速飞向玩家（商业动作游戏标准拾取手感）
      if (dist < 170 && dist > 1) {
        const pull = 260 + (170 - dist) * 3.2;
        const ang = Phaser.Math.Angle.Between(drop.view.x, drop.view.y, this.player.x, this.player.y);
        drop.view.x += Math.cos(ang) * pull * delta;
        drop.view.y += Math.sin(ang) * pull * delta;
      }
      if (dist >= 46) {
        drop.fullHintCd = Math.max(0, drop.fullHintCd - delta);
        return true;
      }
      // 已满时保留地面囤积（离开上限后再来拾取），节流提示
      if (gameState.freeElectrons >= gameState.maxFreeElectrons) {
        if (drop.fullHintCd <= 0) {
          drop.fullHintCd = 1.5;
          this.feedbackPop(this.player.x, this.player.y - 70, 0x94A3B8, 1);
          this.pulseHud('electron');
        }
        return true;
      }
      gainFreeElectrons(1);
      this.feedbackElectron(this.player.x, this.player.y - 62, 1, 0x67E8F9, true);
      this.spawnElectronFlow(drop.view.x, drop.view.y, this.player.x, this.player.y, 0x67e8f9, 5);
      this.playTone(990, 0.12, 'sine', 0.06);
      drop.view.destroy();
      drop.halo.destroy();
      return false;
    });
  }

  private trySpawnBoss(): void {
    if (gameState.bossActive || this.boss) return;
    gameState.bossActive = true;
    const isFinal = this.roomDef.type === 'finalBoss';
    const layer = this.roomDef.layer;
    const bossConfig = getBossConfigForLayer(layer, isFinal);
    const bossScale = isFinal ? 1.4 : 1 + layer * 0.15;
    const pos = this.clampToPlayArea(this.diamondCx, this.diamondCy - 700);
    const aura = this.add.image(pos.x, pos.y, bossConfig.sprite)
      .setDisplaySize(250 * bossScale, 250 * bossScale)
      .setAlpha(0.15)
      .setTint(bossConfig.color)
      .setBlendMode(Phaser.BlendModes.ADD);
    const view = this.add.image(pos.x, pos.y, bossConfig.sprite)
      .setDisplaySize(220 * bossScale, 220 * bossScale)
      .setTint(bossConfig.color)
      // Boss 主体同样改普通混合（计划 §4.3）：tint 在 ADD 下会被加白冲到发灰，
      // 换成普通混合后才能读出配色与体积。发光由下面的 bossGlow + Glow 滤镜负责。
      .setBlendMode(Phaser.BlendModes.NORMAL);
    // Boss 是本局最强的视觉焦点：挂真实 Glow 滤镜（WebGL + 中高质量档）
    this.attachGlowFor(view, bossConfig.color, 6);
    const bossGlow = this.add.circle(pos.x, pos.y, 180 * bossScale, bossConfig.color, entityGlow(0.1))
      .setBlendMode(Phaser.BlendModes.ADD);
    // Boss 的内外光晕（0.06/0.04 的 ADD 大圆）同样整层删除：与敌人同因（真机冻帧
    // A/B 实测肉眼不可见），省 2 个绘制对象；Boss 的存在感由 aura + bossGlow +
    // Glow 滤镜 + 轨道环共同承担。
    const orbits: OrbitState[] = bossConfig.orbitCounts.map((count) => ({ count, capacity: ORBIT_CAPACITY, inertCount: 0 }));
    const orbitArcs = orbits.map(() => [] as Phaser.GameObjects.Arc[]);
    const orbitRings = BOSS_ORBIT_RADII.map((radius, idx) => this.add.ellipse(pos.x, pos.y, radius * 2, radius * 1.44, 0xffffff, 0)
      .setStrokeStyle(3.5, BOSS_ORBIT_COLORS[idx], 0.72)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(1));
    const boss: RuntimeBoss = {
      view, aura, glow: bossGlow,
      config: bossConfig, phase: 1, slamTimer: 2.5, slamTelegraph: null,
      orbits, orbitArcs, orbitRings, orbitAngle: 0, shotTimer: 3,
      aoeTimer: 6, splitTimer: 10, meltdownTimer: 60, stunTimer: 0, specialtyTimer: 5, layer
    };
    this.boss = boss;
    this.activateBossOrbitArcs(boss);
    emit('boss', { type: 'spawn', layer, final: isFinal, name: bossConfig.name });
    this.cameras.main.flash(250, isFinal ? 120 : 80, isFinal ? 20 : 40, isFinal ? 20 : 120);
    this.cameraShake(100, 0.004);
    this.punchZoom(1.06, 240);
    this.playTone(90, 0.5, 'sawtooth', 0.09);
    this.playTone(60, 0.4, 'sine', 0.06);
    this.shatterAt(pos.x, pos.y, bossConfig.color, 30, { size: 210, life: 0.75, speed: 3.4, up: 0.8 });
    this.shatterAt(pos.x, pos.y, 0xffffff, 8, { size: 150, life: 0.5, speed: 4.2, up: 0.5 });
  }

  private updateBoss(delta: number): void {
    const boss = this.boss;
    if (!boss || !boss.view.visible) return;
    const phaseCfg = boss.config.phases[boss.phase - 1];
    boss.orbitAngle += delta * (boss.phase === 1 ? 0.8 : boss.phase === 2 ? 1.2 : 1.6);
    this.updateBossOrbitVisual(boss);
    const distance = Phaser.Math.Distance.Between(this.player.x, this.player.y, boss.view.x, boss.view.y);
    const heatRatio = Phaser.Math.Clamp(gameState.temperature / 100, 0, 1);
    const heatAtkMult = 1 - heatRatio * 0.45;
    const speed = phaseCfg.speed * (1 + heatRatio * 0.7);

    // Boss 麻痹（电解领主阶段3效果）
    if (boss.stunTimer > 0) {
      boss.stunTimer -= delta;
    } else if (distance > 260) {
      const angle = Phaser.Math.Angle.Between(boss.view.x, boss.view.y, this.player.x, this.player.y);
      boss.view.x += Math.cos(angle) * speed * delta;
      boss.view.y += Math.sin(angle) * speed * delta;
      const inside = projectInside(this.diamond, boss.view.x, boss.view.y, 0.9);
      boss.view.setPosition(inside.x, inside.y);
      boss.aura.setPosition(boss.view.x, boss.view.y);
      boss.glow.setPosition(boss.view.x, boss.view.y);
    }

    // ===== 通用攻击：Slam =====
    boss.slamTimer -= delta;
    if (boss.slamTimer <= 0 && !boss.slamTelegraph) {
      boss.slamTimer = phaseCfg.slamCooldown * heatAtkMult;
      const slamRadius = boss.config.id === 'oxidation' ? 280 : 220;
      const telegraph = this.add.circle(boss.view.x, boss.view.y, slamRadius, 0xff4d6d, 0.05)
        .setStrokeStyle(4, 0xff4d6d, 0.8)
        .setBlendMode(Phaser.BlendModes.ADD);
      boss.slamTelegraph = telegraph;
      this.tweens.add({ targets: telegraph, alpha: { from: 0.25, to: 0.85 }, duration: 300, yoyo: true, repeat: 2 });
      this.time.delayedCall(900, () => {
        boss.slamTelegraph = null;
        telegraph.destroy();
        if (!boss.view.visible) return;
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, boss.view.x, boss.view.y);
        if (d < slamRadius + 20) {
          this.damagePlayer();
          this.cameraShake(90, 0.004);
        }
        this.playTone(70, 0.3, 'sawtooth', 0.1);
        this.shatterAt(boss.view.x, boss.view.y, boss.config.color, 26, { size: 170, life: 0.55, speed: 3.6, up: 0.6 });
      });
    }

    // ===== 通用攻击：Shot =====
    boss.shotTimer -= delta;
    if (boss.shotTimer <= 0) {
      boss.shotTimer = phaseCfg.shotCooldown * heatAtkMult;
      const baseAngle = Phaser.Math.Angle.Between(boss.view.x, boss.view.y, this.player.x, this.player.y);
      for (let i = 0; i < phaseCfg.shotCount; i += 1) {
        const angle = baseAngle + (i - (phaseCfg.shotCount - 1) / 2) * phaseCfg.shotSpread;
        const shotColor = boss.config.id === 'electrolysis' ? 0x67e8f9 : boss.config.id === 'oxidation' ? 0xff6b35 : 0xff5c7a;
        this.enemyProjectiles.push(this.enemyShotData(boss.view.x, boss.view.y, angle, 300, shotColor, 7, 3, 0xfff7c2, 16, 0.15));
      }
      this.playSfx('hit-heavy'); // 语义同 Chemic：敌方攻击音
      this.playTone(380, 0.1, 'sawtooth', 0.05);
    }

    // ===== 阶段转换 =====
    if (boss.phase === 1 && phaseCfg.transitionElectronThreshold !== undefined && this.bossElectronCount(boss) <= phaseCfg.transitionElectronThreshold) {
      boss.phase = 2;
      boss.view.setTint(Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.IntegerToColor(boss.config.color),
        Phaser.Display.Color.IntegerToColor(0xffffff), 100, 30
      ).color);
      // 各Boss阶段2特殊效果
      if (boss.config.id === 'titration') {
        this.spawnEnemy('free-radical', boss.view.x + 220, boss.view.y, 'chaser', 10, 90);
        this.spawnEnemy('free-radical', boss.view.x - 220, boss.view.y, 'chaser', 10, 90);
      } else if (boss.config.id === 'chain') {
        this.spawnEnemy('polymer', boss.view.x + 200, boss.view.y, 'tank', 15, 50);
        this.spawnEnemy('polymer', boss.view.x - 200, boss.view.y, 'tank', 15, 50);
        this.spawnEnemy('free-radical', boss.view.x, boss.view.y + 200, 'chaser', 10, 80);
      } else if (boss.config.id === 'oxidation') {
        gameState.temperature = Math.min(100, gameState.temperature + 30);
      }
      emit('boss', { type: 'phase', bossId: boss.config.id, phase: 2 });
      this.playTone(150, 0.4, 'sawtooth', 0.09);
    }

    // 阶段3转换（阶段2→3，电子数≤10）
    if (boss.phase === 2 && this.bossElectronCount(boss) <= 10) {
      boss.phase = 3;
      boss.view.setTint(0xffffff);
      if (boss.config.id === 'oxidation') {
        boss.meltdownTimer = 60;
        this.feedbackPop(boss.view.x, boss.view.y - 120, 0xFF3B30, 2);
        this.pulseHud('danger');
      } else if (boss.config.id === 'electrolysis') {
        boss.stunTimer = 3;
        // 真实缺陷：提示写「全屏麻痹！」，但 boss.stunTimer 的唯一消费者
        // （updateBoss 里的移动分支）只会让 **Boss 自己**停下 3 秒，
        // 玩家完全不受影响。也就是说这条提示宣告了一个根本不存在的威胁，
        // 而实际给玩家的却是 3 秒免费输出窗口——提示与效果方向相反。
        // 先把话说准：如实描述为 Boss 过载锁定。若确实想要「麻痹玩家」，
        // 那是玩法改动（涉及输入锁定，须评估是否恶心），不夹带在此修复里。
        this.feedbackPop(boss.view.x, boss.view.y - 120, 0x67E8F9, 2);
        this.pulseHud('danger');
        this.cameras.main.flash(500, 100, 200, 255);
      } else if (boss.config.id === 'chain') {
        this.feedbackPop(boss.view.x, boss.view.y - 120, 0xFDE047, 2);
        this.pulseHud('danger');
      } else if (boss.config.id === 'titration') {
        this.feedbackPop(boss.view.x, boss.view.y - 120, 0x9D4EDD, 2);
        this.pulseHud('danger');
      }
      emit('boss', { type: 'phase', bossId: boss.config.id, phase: 3 });
      this.playTone(100, 0.5, 'sawtooth', 0.12);
    }

    // ===== Boss专属攻击 =====
    // 特色攻击：按层分发（titration→酸雾, electrolysis→射线, chain→投弹, oxidation→烟雾）
    boss.specialtyTimer -= delta;
    if (boss.specialtyTimer <= 0) {
      const cooldown = { titration: 7, electrolysis: 6, chain: 5, oxidation: 4 }[boss.config.id] ?? 6;
      boss.specialtyTimer = cooldown;
      const bx = boss.view.x;
      const by = boss.view.y;
      if (boss.config.id === 'titration') {
        // 酸雾：围绕 Boss 撒三片酸池 + 伴随烟雾
        for (let i = 0; i < 3; i += 1) {
          const ang = (Math.PI * 2 * i) / 3 + this.rng.float() * 0.5;
          const dx = bx + Math.cos(ang) * 200;
          const dy = by + Math.sin(ang) * 200;
          this.spawnAcidPool(dx, dy);
        }
        this.spawnSmoke(bx, by, 220, 4);
        this.playTone(260, 0.3, 'sine', 0.05);
      } else if (boss.config.id === 'electrolysis') {
        // 射线：朝玩家方向扇形多道短促光束
        const base = Phaser.Math.Angle.Between(bx, by, this.player.x, this.player.y);
        const shots = 3;
        for (let i = 0; i < shots; i += 1) {
          this.enemyBeamAttack(bx, by, base + (i - (shots - 1) / 2) * 0.25);
        }
        this.playTone(700, 0.15, 'sine', 0.05);
      } else if (boss.config.id === 'chain') {
        // 投弹：向玩家抛多枚炸弹，爆炸伴随烟雾
        const count = boss.phase >= 3 ? 4 : boss.phase === 2 ? 3 : 2;
        for (let i = 0; i < count; i += 1) {
          const tx = this.player.x + (this.rng.float() - 0.5) * 120;
          const ty = this.player.y + (this.rng.float() - 0.5) * 120;
          this.throwBomb(bx, by, tx, ty);
          this.spawnSmoke(tx, ty, 160, 3.5);
        }
        this.playTone(140, 0.3, 'square', 0.05);
      } else if (boss.config.id === 'oxidation') {
        // 烟雾：模糊玩家视野 + 小幅震屏
        this.spawnSmoke(this.player.x, this.player.y, 260, 4.5);
        this.cameraShake(40, 0.003);
        this.playTone(110, 0.4, 'sawtooth', 0.05);
      }
    }

    // 链式反应母体：分裂小怪
    if (boss.config.id === 'chain' && boss.phase >= 1) {
      boss.splitTimer -= delta;
      if (boss.splitTimer <= 0) {
        boss.splitTimer = boss.phase === 1 ? 10 : boss.phase === 2 ? 7 : 5;
        const addCount = boss.phase === 1 ? 2 : boss.phase === 2 ? 3 : 4;
        for (let i = 0; i < addCount; i++) {
          const angle = (Math.PI * 2 * i) / addCount;
          this.spawnEnemy('free-radical', boss.view.x + Math.cos(angle) * 180, boss.view.y + Math.sin(angle) * 180, 'chaser', 8, 85);
        }
        this.playTone(500, 0.15, 'sine', 0.06);
      }
    }

    // 氧化之主：温度熔毁倒计时
    if (boss.config.id === 'oxidation' && boss.phase === 3) {
      boss.meltdownTimer -= delta;
      gameState.temperature = Math.min(100, gameState.temperature + delta * 0.8);
      if (boss.meltdownTimer <= 0) {
        // Boss 熔毁 3 段：同上，一次结算总伤害（#46）
        this.damagePlayer(3);
        // 熔毁是全屏级危险：用最高的反馈层级（重定格 + 强震 + 缩放冲击）宣告
        this.applyFeedback('meltdown');
        this.cameras.main.flash(300, 255, 100, 50);
        boss.meltdownTimer = 15;
      }
    }

    // ===== 通用攻击：AOE =====
    boss.aoeTimer -= delta;
    if (boss.aoeTimer <= 0) {
      boss.aoeTimer = phaseCfg.aoeCooldown * heatAtkMult;
      const aoeRadius = boss.config.id === 'oxidation' ? 400 : 340;
      const telegraph = this.add.circle(boss.view.x, boss.view.y, aoeRadius, 0xff4d6d, 0)
        .setStrokeStyle(5, 0xff4d6d, 0.9)
        .setFillStyle(0xff4d6d, 0.08)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: telegraph, alpha: { from: 0.2, to: 0.9 }, duration: 400, yoyo: true, repeat: 3 });
      this.playTone(200, 0.3, 'sine', 0.06);
      this.time.delayedCall(1600, () => {
        telegraph.destroy();
        if (!boss.view.visible) return;
        const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, boss.view.x, boss.view.y);
        if (d < aoeRadius) {
          // Boss AOE 2 段：一次结算总伤害（#46）
          this.damagePlayer(2);
          this.cameraShake(130, 0.006);
        }
        for (let r = 0; r < 3; r += 1) {
          this.time.delayedCall(r * 80, () => {
            this.shatterAt(boss.view.x, boss.view.y, boss.config.color, 20 - r * 4, {
              size: 150 + r * 30,
              life: 0.5 + r * 0.08,
              speed: 3.8 + r * 0.5,
              up: 0.45
            });
          });
        }
        this.playTone(80, 0.4, 'sawtooth', 0.1);
      });
    }
  }

  private activateBossOrbitArcs(boss: RuntimeBoss): void {
    boss.orbits.forEach((_, layer) => {
      for (let index = 0; index < ORBIT_CAPACITY; index += 1) {
        // 同样只作数据用：Boss 8 层 × 8 颗 = 64 个对象，合并绘制后是 1 个。
        const arc = this.dataCircle(5, BOSS_ORBIT_COLORS[layer], 0.95)
          .setStrokeStyle(2.5, 0xffffff, 0.85)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(3)
          .setVisible(true);
        boss.orbitArcs[layer].push(arc);
      }
    });
  }

  private updateBossOrbitVisual(boss: RuntimeBoss): void {
    boss.aura.setPosition(boss.view.x, boss.view.y);
    boss.glow.setPosition(boss.view.x, boss.view.y);
    boss.orbitRings.forEach((ring, layer) => {
      const orbit = boss.orbits[layer];
      const hasElectrons = orbit.count > 0;
      ring.setPosition(boss.view.x, boss.view.y);
      ring.setRotation(boss.orbitAngle * (layer % 2 === 0 ? 0.35 : -0.28));
      ring.setAlpha(hasElectrons ? 0.72 : 0.12);
    });
    boss.orbits.forEach((orbit, layer) => {
      const radius = BOSS_ORBIT_RADII[layer];
      for (let index = 0; index < ORBIT_CAPACITY; index += 1) {
        const arc = boss.orbitArcs[layer][index];
        const angle = boss.orbitAngle * (layer % 2 === 0 ? 1 : -1) + (index / ORBIT_CAPACITY) * Math.PI * 2;
        arc.setPosition(
          boss.view.x + Math.cos(angle) * radius,
          boss.view.y + Math.sin(angle) * radius * 0.72
        );
        arc.setVisible(index < orbit.count);
        if (arc.visible) this.arcBatch?.drawWorld(arc);
      }
    });
  }

  private bossElectronCount(boss: RuntimeBoss): number {
    return boss.orbits.reduce((total, orbit) => total + orbit.count, 0);
  }

  private hitBoss(_damage: number, hitX: number, hitY: number): void {
    const boss = this.boss;
    if (!boss || !boss.view.visible) return;
    const layer = this.pickBossOrbitLayer(boss, hitX, hitY);
    const orbit = boss.orbits[layer];
    if (gameState.mode === 'oxidized') {
      if (orbit.count <= 0) return;
      orbit.count -= 1;
      const arc = boss.orbitArcs[layer][orbit.count];
      this.tweens.add({ targets: arc, alpha: 0, scale: 0.3, duration: 220, onComplete: () => arc.setVisible(false) });
      this.feedbackElectron(boss.view.x, boss.view.y - 190, -1, 0xE0AAFF);
      // 电子压制：伤害%加成对 Boss 同样生效（额外夺取）
      this.applyElectronPressure(orbit, 'oxidized', () => {
        const arc2 = boss.orbitArcs[layer][orbit.count];
        this.tweens.add({ targets: arc2, alpha: 0, scale: 0.3, duration: 220, onComplete: () => arc2.setVisible(false) });
        this.feedbackElectron(boss.view.x, boss.view.y - 190, -1, 0x67E8F9);
      }, undefined, this.boonOverloadPressure);
    } else {
      const result = captureElectron(orbit);
      if (result.inertified) {
        this.overloadBoss(boss, layer);
      } else {
        const arc = boss.orbitArcs[layer][result.count - 1];
        arc.setVisible(true).setAlpha(0).setScale(0.3);
        this.tweens.add({ targets: arc, alpha: 1, scale: 1, duration: CAPTURE_ANIM.settleMs, ease: CAPTURE_ANIM.settleEase });
        this.feedbackElectron(boss.view.x, boss.view.y - 190, 1, 0xFDE047);
        // 电子压制：还原态对 Boss 额外注入（惰化则结束本次）
        this.applyElectronPressure(orbit, 'reduced', () => {
          const arc2 = boss.orbitArcs[layer][Math.max(0, orbit.count - 1)];
          arc2.setVisible(true).setAlpha(0).setScale(0.3);
          this.tweens.add({ targets: arc2, alpha: 1, scale: 1, duration: CAPTURE_ANIM.settleMs, ease: CAPTURE_ANIM.settleEase });
          this.feedbackElectron(boss.view.x, boss.view.y - 190, 1, 0xFDE047);
        }, () => this.overloadBoss(boss, layer));
      }
    }
    // Boss 受击白闪：半径 110 / alpha .5 / 120ms / ×1.3（沿用改造前手调值，线性）
    this.fxKit?.glint.pop(hitX, hitY, 0xffffff, 110, 'G1', {
      alpha: 0.5,
      scaleTo: 1.3,
      durationMs: 120,
      ttlMs: 120 + 200,
      depth: 5,
      ease: 'Linear'
    });
    const bossBaseScale = boss.view.scale;
    this.tweens.add({ targets: boss.view, scale: { from: bossBaseScale * 1.07, to: bossBaseScale }, duration: 140, ease: 'Cubic.out' });
    this.damageImpact(hitX, hitY - 60, 1, gameState.mode === 'oxidized' ? '#E0AAFF' : '#FDE047');
    this.applyFeedback(hitTierFor(true, false));
    this.playTone(pitchJitter(200), 0.06, 'square', 0.07);
    this.gainFreeElectronsWithFeedback(this.player.x, this.player.y - 62);
    this.spawnElectronFlow(hitX, hitY, this.player.x, this.player.y, 0x67e8f9, 5);
    this.checkBossDefeated(boss);
  }

  /** 特殊攻击强化（氧化态）：额外夺取 Boss 轨道电子，并结算击败判定。 */
  private stealBossElectrons(boss: RuntimeBoss, count: number): void {
    // 失控取消：Boss 同样受「过量试剂」规则约束（单发 ≥ 阈值且储备 ≥80%）
    const bossCap = boss.orbits.reduce((sum, o) => sum + o.capacity, 0);
    if (isRunawayCancel(count, this.bossElectronCount(boss), bossCap, {
      threshold: P.combat.runawayCancelThreshold,
      fullRatio: P.combat.runawayFullRatio
    })) {
      this.feedbackPop(boss.view.x, boss.view.y - 220, 0xFF4D6D, 2);
      this.pulseHud('danger');
      this.playSfx('deny');
      emit('reaction', { type: 'runaway' });
      return;
    }
    let stolen = 0;
    for (let i = 0; i < count; i += 1) {
      const layer = this.pickBossOrbitLayer(boss, boss.view.x, boss.view.y);
      const orbit = boss.orbits[layer];
      if (orbit.count <= 0) break;
      orbit.count -= 1;
      const arc = boss.orbitArcs[layer][orbit.count];
      this.tweens.add({ targets: arc, alpha: 0, scale: 0.3, duration: 220, onComplete: () => arc.setVisible(false) });
      this.feedbackElectron(boss.view.x, boss.view.y - 190, -1, 0x67E8F9);
      stolen += 1;
    }
    this.gainReactionLayers(stolen);
    this.playTone(500, 0.06, 'square', 0.05);
    this.checkBossDefeated(boss);
  }

  /** Boss 全部轨道电子被夺取后的击败演出与结算。 */
  private checkBossDefeated(boss: RuntimeBoss): void {
    if (!boss.view.visible || this.bossElectronCount(boss) > 0) return;
    this.cameraShake(110, 0.005);
    this.playTone(60, 0.6, 'sawtooth', 0.1);
    this.shatterAt(boss.view.x, boss.view.y, 0x9d4edd, 34, { size: 280, life: 0.8, speed: 4.0, up: 0.7 });
    this.shatterAt(boss.view.x, boss.view.y, 0xffffff, 10, { size: 200, life: 0.5, speed: 4.6, up: 0.5 });
    this.defeatBoss(boss);
  }

  private pickBossOrbitLayer(boss: RuntimeBoss, x: number, y: number): number {
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    boss.orbits.forEach((orbit, layer) => {
      if (orbit.count <= 0) return;
      const radius = BOSS_ORBIT_RADII[layer];
      const distance = Math.abs(Phaser.Math.Distance.Between(boss.view.x, boss.view.y, x, y) - radius);
      if (distance < bestDistance) {
        best = layer;
        bestDistance = distance;
      }
    });
    return best;
  }

  private overloadBoss(boss: RuntimeBoss, layer: number): void {
    const orbit = boss.orbits[layer];
    orbit.inertCount += 1;
    orbit.count = 0;
    boss.orbitArcs[layer].forEach((arc, i) => {
      arc.setVisible(false);
      this.time.delayedCall(i * 20, () => {
        this.shatterAt(arc.x, arc.y, BOSS_ORBIT_COLORS[layer], 4, { size: 46, life: 0.36, speed: 2.6, up: 0.3 });
      });
    });
    this.shatterAt(boss.view.x, boss.view.y, BOSS_ORBIT_COLORS[layer], 30, { size: 250, life: 0.7, speed: 4.0, up: 0.6 });
    this.feedbackElectron(boss.view.x, boss.view.y - 190, -ORBIT_CAPACITY, 0xFDE047);
    this.cameraShake(70, 0.003);
    this.playTone(100, 0.3, 'sawtooth', 0.08);
  }

  private defeatBoss(boss: RuntimeBoss): void {
    boss.view.setVisible(false);
    boss.aura.setVisible(false);
    boss.glow.setVisible(false);
    // 用户 m18021 第 1 条：Boss 的 view/aura/glow 都是真实 GameObject，击败后只隐藏、无人销毁
    //（清场只销毁 aura/glow/orbitRings，不清真实 Image 的 view/aura/glow）→ 补墙钟兜底，
    // 2s 足够放完崩解演出再回收，避免每次 Boss 战都在显示列表留下隐形对象。
    this.ephemeralFx(boss.view as unknown as Phaser.GameObjects.Image, 2000);
    this.ephemeralFx(boss.aura as unknown as Phaser.GameObjects.Image, 2000);
    this.ephemeralFx(boss.glow as unknown as Phaser.GameObjects.Image, 2000);
    boss.slamTelegraph?.destroy();
    boss.slamTelegraph = null;
    boss.orbitRings.forEach((ring) => ring.destroy());
    boss.orbitArcs.flat().forEach((arc) => arc.destroy());
    gameState.bossActive = false;
    gameState.samples += Math.round(5 * this.gearSampleMult);
    this.cameraShake(150, 0.008);
    this.punchZoom(1.07, 320);
    this.playTone(60, 0.8, 'sawtooth', 0.12);
    this.playTone(40, 0.6, 'sine', 0.08);
    // 四层电子依次崩解：原来是四圈同心的描边环越扩越大（用户要求去掉的形态），
    // 改成四波碎片，每波颜色对应一层轨道、延迟 80ms 依次炸开。
    for (let i = 0; i < 4; i += 1) {
      this.time.delayedCall(i * 80, () => {
        this.shatterAt(boss.view.x, boss.view.y, BOSS_ORBIT_COLORS[i] ?? 0x9d4edd, 18 + i * 3, {
          size: 170 + i * 40,
          life: 0.6 + i * 0.1,
          speed: 3.4 + i * 0.6,
          up: 0.8
        });
      });
    }
    for (let i = 0; i < 20; i += 1) {
      const angle = this.fxRng.float() * Math.PI * 2;
      const dist = this.fxRng.between(40, 200);
      const spark = this.ephemeralFx(this.add.circle(boss.view.x, boss.view.y, this.fxRng.between(3, 7),
        BOSS_ORBIT_COLORS[i % BOSS_ORBIT_COLORS.length]).setBlendMode(Phaser.BlendModes.ADD), 600 + 200);
      this.tweens.add({
        targets: spark,
        x: boss.view.x + Math.cos(angle) * dist,
        y: boss.view.y + Math.sin(angle) * dist,
        alpha: 0,
        scale: 0.1,
        duration: this.fxRng.between(300, 600),
        ease: 'Cubic.out',
        onComplete: () => spark.destroy()
      });
    }
    const flash = this.ephemeralFx(this.add.circle(boss.view.x, boss.view.y, 30, 0xffffff, 0.95)
      .setBlendMode(Phaser.BlendModes.ADD), 700 + 200);
    this.tweens.add({ targets: flash, alpha: 0, scale: 12, duration: 700, onComplete: () => flash.destroy() });
    emit('boss', { type: 'defeat' });
    // Boss 必掉一件装备（搜打撤：高危换取高价值战利品）
    this.spawnGearDrop(pickGearDrop(), boss.view.x, boss.view.y - 40);
    applyProgress({ bossKills: 1, bestDepth: Math.max(1, gameState.roomIndex), bestLayer: gameState.layer });
    void saveProfile();
  }

  private spawnReaction(x: number, y: number, element: string): void {
    // 语义对应保持原样：氧（'O'）→ R001 氢氧爆鸣；其余元素 → R006 聚合。
    const reaction = getReaction(element === 'O' ? 'R001' : 'R006');
    // 数据缺失属于表配置错误，不应中断战斗：跳过本次反应（无 HUD 脉冲、无碎裂特效）。
    if (!reaction) return;
    // v0.2.2：攻击反应热已移除——温度改由「通关推进速度」驱动（自适应难度，见 applyPacingHeat）
    // 反应只带来电子转移收益，不再直接惩罚输出频率
    emit('reaction', reaction);
    this.shatterAt(x, y, element === 'O' ? 0xff8a4c : 0x5cffb1, 16, {
      size: reaction.radius * 1.6,
      life: 0.6,
      speed: 3.2,
      up: 0.5
    });
  }

  /**
   * 还原态吸热降温（§2.2 还原 = 吸热方向）：每次向敌人注入 1 颗电子触发一次。
   * 还原态不再降温（m17275）：降温只由水池与事件提供。
   */
  private coolFromReduction(_x: number, _y: number): void {
    // m17275：还原态注入**不再降温**。降温改由水池与事件类决策承担，
    // 让「在哪降温」成为可规划的资源，而不是攻击的免费副产品。
    this.gainReactionLayers(1); // 还原注入 = 催化层数 +1
  }

  // 方案 5 的 `modeSwitchCost()` / `hasFinisherWindow()` 已在 m00801 删除：
  // 切态不再收费，代价改为「时间打了个嗝」（见 toggleMode 末尾的 timeWarp.burst）。
  // balance.ts 里的 `modeSwitchCostRatio` 暂时保留为历史配置位，避免存档/配置迁移断档。

  private toggleMode(): void {
    // 用户 m00801：**移除切态条件**（方案 5 的「电荷代价」整条删除，见 git 历史的
    // modeSwitchCost 注释）。切态现在是无条件动作，代价改由「时间打了个嗝」承担 ——
    // 切态瞬间整个世界含玩家一起慢放，见函数末尾的 timeWarp.burst。
    this.playerStaggerTimer = Math.max(this.playerStaggerTimer, P.player.modeSwitchStaggerSec);
    this.tutorial?.notifyModeSwitched();
    this.reactionPairs.forEach((p) => { p.mine.destroy(); p.theirs.destroy(); });
    this.reactionPairs = [];
    const nextMode = gameState.mode === 'oxidized' ? 'reduced' : 'oxidized';
    gameState.mode = nextMode;
    gameState.oxidationState = nextMode === 'oxidized' ? -1 : 1;
    const color = nextMode === 'oxidized' ? 0xff8a4c : 0xfde047;
    const flash = nextMode === 'oxidized' ? [255, 138, 76] : [253, 224, 71];
    this.orbitColor = color;
    this.applyModeTint();
    this.attackRecoil = 1;
    const inhale = this.ephemeralFx(this.add.circle(this.player.x, this.player.y, 60, 0xffffff, 0)
      .setStrokeStyle(3, color, 0.9)
      .setBlendMode(Phaser.BlendModes.ADD), 240 + 200);
    this.tweens.add({
      targets: inhale,
      scale: { from: 2.4, to: 0.15 },
      alpha: { from: 0.95, to: 0 },
      duration: 240,
      ease: 'Cubic.in',
      onComplete: () => {
        inhale.destroy();
        this.spawnModeShards(color);
      }
    });
    this.cameras.main.flash(150, Math.round(flash[0] * 0.4), Math.round(flash[1] * 0.4), Math.round(flash[2] * 0.4));
    this.cameraShake(70, 0.002);
    // 切态慢放（用户 m00801 指定的第一个调用点）：闪屏之外，额外让整个世界慢下来，
    // 且**玩家也慢**（includePlayer）—— 读作「时间停了一瞬」，而不是「敌人被定住」。
    // 0.28×、压入 70ms、保持 220ms、弹回 280ms：总时长约 0.57s，不打断操作节奏。
    this.fxKit?.timeWarp.burst({ scale: 0.28, holdMs: 220, rampInMs: 70, rampOutMs: 280, includePlayer: true });
    this.playTone(nextMode === 'oxidized' ? 660 : 330, 0.12, 'triangle', 0.06);
  }

  /**
   * 切换氧化/还原态时的三角碎片（用户 2026-12-12）：
   * 切态瞬间围着角色**弹出去** 5–10 片三角形，切态完成时再被**吸回角色**，
   * 靠近时沉到角色本体之后（深度低于玩家）被本体挡住，然后消失——
   * 读作「碎片被身体吃回去」，而不是「凭空淡出」。
   */
  private spawnModeShards(color: number): void {
    const px = this.player.x;
    const py = this.player.y;
    const cfg = P.fx.modeShards;
    const behindDepth = this.player.depth + cfg.depthOffset;
    for (const plan of planModeShards(() => this.rng.float())) {
      const sx = px + Math.cos(plan.angle) * plan.startRadius;
      const sy = py + Math.sin(plan.angle) * plan.startRadius;
      const [x1, y1, x2, y2, x3, y3] = plan.points;
      const shard = this.ephemeralFx(
        this.add.triangle(sx, sy, x1, y1, x2, y2, x3, y3, color, 0.95)
          .setStrokeStyle(1.2, 0xffffff, 0.5)
          .setDepth(this.player.depth + 1),
        cfg.flyMs + cfg.retractMs + 200
      );
      const tx = px + Math.cos(plan.angle) * plan.endRadius;
      const ty = py + Math.sin(plan.angle) * plan.endRadius;
      // 阶段一：弹出去（同时自转）
      this.tweens.add({
        targets: shard,
        x: tx,
        y: ty,
        angle: plan.spinDeg,
        alpha: { from: 1, to: 0.85 },
        duration: cfg.flyMs,
        ease: 'Cubic.out',
        // 阶段二：切态完成时被吸回角色；先沉到本体之后，再收缩消失
        onComplete: () => {
          shard.setDepth(behindDepth);
          this.tweens.add({
            targets: shard,
            x: px,
            y: py,
            scale: 0.3,
            angle: plan.spinDeg * 1.6,
            alpha: { from: 0.85, to: 0 },
            duration: cfg.retractMs,
            ease: 'Cubic.in',
            onComplete: () => shard.destroy()
          });
        }
      });
    }
  }

  /**
   * @param forceKind 强制撤离点类型：最终 Boss 房（隐藏关）固定用 `hidden`，
   *   其余房间按实时状态走 `pickExtraction`（§6.4）。
   */
  private createExtractionZone(forceKind?: ExtractionKind): void {
    // 撤离点类型按进房时的实时状态选定（温度/试剂/Boss 进度），§6.4
    this.extractionDef = forceKind
      ? EXTRACTION_DEFS[forceKind]
      : pickExtraction({
          temperature: gameState.temperature,
          freeElectrons: gameState.freeElectrons,
          bossKills: profileState.progress.bossKills
        });
    const def = this.extractionDef;
    const pos = this.clampToPlayArea(2400, 2000);
    // 地面上的光晕：保留压扁形状（它是投在地上的光，不是立起来的物件），
    // 且只呼吸 alpha、几何不动（m03170 要删的是「圆形环的缩放」）。
    const glow = this.add.ellipse(pos.x, pos.y, 380, 236, def.color, 0.1)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.roomProps.push(glow);
    this.tweens.add({ targets: glow, alpha: { from: 0.05, to: 0.18 }, duration: 2000, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    // 立柱本体：与房间门、大堂站点同一套竖立语言（接地影 + 圆顶拱 + 竖直光带 + 图标），
    // 原先只有一个 180×110 的压扁描边矩形，读作「地上的一张贴纸」。
    // 命中判定仍用矩形（updateExtraction 依赖 getBounds），所以先建一个不可见的矩形，
    // 尺寸与立柱底部一致，避免「看得见的立柱」与「判定框」不一致；立柱再按它的位置绘制。
    this.extractZone = this.add.rectangle(pos.x, pos.y, EXTRACT_W, 96, def.color, 0)
      .setStrokeStyle(0, def.color, 0);
    // 实体层走 NORMAL：2.5D 需要「受光面亮、暗面暗、贴边月牙最深」的梯度，
    // ADD 只能往上加光，暗面一律被压平——这正是撤离点读作「一张贴纸」的原因。
    this.extractBeacon = this.add.graphics().setDepth(4);
    // 发光层（通道内的光带/口部辉光）继续走 ADD，只负责「亮」。
    this.extractGlow = this.add.graphics().setDepth(5).setBlendMode(Phaser.BlendModes.ADD);
    this.paintExtractionBeacon(def.color);
    this.roomProps.push(this.extractBeacon, this.extractGlow);
    // 呼吸只作用在发光层：实体层跟着一起变亮变暗会读成「整根柱子在闪」。
    this.tweens.add({
      targets: this.extractGlow,
      alpha: { from: 0.62, to: 1 },
      duration: 1700, yoyo: true, repeat: -1, ease: 'Sine.inOut'
    });
    this.extractionText = this.add.text(pos.x, pos.y - EXTRACT_H - 26, this.extractionLabel(), {
      color: `#${def.color.toString(16).padStart(6, '0')}`, fontFamily: FONT_STACK, fontSize: '18px', align: 'center'
    }).setOrigin(0.5, 1);
    // 图标锚在立柱左侧中部、不依赖文字 bounds：撤离中文案会从多行
    // （名称/E 撤离/说明）切成单行倒计时，宽度每次都变。原先把图标放在立柱
    // 左上角（与文案同高处）会被最宽文案的水平延伸压进图标（半宽约 130 > 91）。
    // 这里改锚到固定的立柱左沿中部：文案保持居中（不随行数改变视觉重心），
    // 与图标在垂直方向完全脱开；立柱位置固定（EXTRACT_W/EXTRACT_H），图标随之稳定。
    this.extractionIcon = this.add.image(pos.x - EXTRACT_W / 2 - 18, pos.y - EXTRACT_H * 0.6, iconTextureKey(def.icon))
      .setDisplaySize(22, 22)
      .setTint(def.color);
    this.roomProps.push(this.extractionText, this.extractionIcon);
  }

  /**
   * 绘制撤离立柱（颜色变化时重绘；形状固定，只换色）。
   *
   * 2026-11-29 第三轮：从「平面描边矩形 + 一条光带」改成 2.5D 站台。
   * 与房间门/大堂站点同一套语言：**接地影 + 有厚度的基座 + 立起来的拱门**，
   * 明暗按五阶梯度铺（受光面 / 暗面 / 贴边月牙 / 亮边 / 通道内光），
   * 而不是只描一圈线。原来整根柱子是 ADD 混合的单一描边，所有面亮度相同，
   * 远看就是「地上一张贴纸」——ADD 画不出暗面，所以实体层改走 NORMAL，
   * 只有通道里的光带留在 ADD 层（见 extractGlow）。
   */
  private paintExtractionBeacon(color: number): void {
    const g = this.extractBeacon;
    if (!g) return;
    const glow = this.extractGlow;
    const zone = this.extractZone;
    const x = zone ? zone.x : 2400;
    const y = zone ? zone.y : 2000;
    // 五阶梯度：0 = 最深，1 = 最亮。两端都从**撤离点自己的颜色**推：
    // 暗端压向近黑（保留一点色相），亮端只提亮到 42% —— 直接混白会把青/蓝/橙
    // 全部洗成灰，撤离点的类型色就没了（第一版实拍就是这个毛病）。
    const tone = (t: number): number => {
      const k = Phaser.Math.Clamp(t, 0, 1);
      const a = Phaser.Display.Color.ValueToColor(color);
      const b = Phaser.Display.Color.ValueToColor(k < 0.5 ? 0x040a12 : 0xffffff);
      const amount = k < 0.5 ? (0.5 - k) * 2 * 0.86 : (k - 0.5) * 2 * 0.42;
      const p = Phaser.Display.Color.Interpolate.ColorWithColor(a, b, 100, Math.round(amount * 100));
      return Phaser.Display.Color.GetColor(p.r, p.g, p.b);
    };
    const poly = (pts: [number, number][], fill: number, alpha = 1): void => {
      g.fillStyle(fill, alpha);
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
      g.fillPath();
    };
    g.clear();

    // ---- 接地影：把立柱「钉」在地面上（压扁的椭圆是投影，不是立起来的物件）----
    g.fillStyle(0x000000, 0.34);
    g.fillEllipse(x, y + 8, EXTRACT_W * 1.06, 48);

    // ---- 基座（2.5D 台）：菱形顶面 + 左右两个侧面，厚度 26 ----
    const halfW = EXTRACT_W / 2;
    const topY = y - 30;          // 顶面菱形中心
    const apexY = y - 64;         // 顶面远端
    const nearY = y - 4;          // 顶面近端
    const thick = 26;
    // 左侧面（最暗）
    poly([[x - halfW, topY], [x, nearY], [x, nearY + thick], [x - halfW, topY + thick]], tone(0.3));
    // 右侧面（中间调）
    poly([[x, nearY], [x + halfW, topY], [x + halfW, topY + thick], [x, nearY + thick]], tone(0.56));
    // 顶面（受光）
    poly([[x - halfW, topY], [x, apexY], [x + halfW, topY], [x, nearY]], tone(0.86));
    // 顶面贴边月牙（远端最暗，交代厚度）
    poly([[x, apexY], [x + halfW, topY], [x + halfW * 0.72, topY - 2], [x, apexY + 6]], tone(0.34), 0.85);
    // 顶面等距排线（暗侧）
    g.lineStyle(1.2, tone(0.14), 0.55);
    for (let i = 1; i <= 3; i += 1) {
      const t = i / 4;
      const lx = x - halfW * (1 - t);
      const ly = topY + (nearY - topY) * t;
      g.lineBetween(lx + 6, ly + 4, x + halfW * 0.34 - 6, ly + 4);
    }
    // 基座亮边（受光的两条上缘）
    g.lineStyle(2.2, tone(0.94), 0.9);
    g.lineBetween(x - halfW, topY, x, apexY);
    g.lineBetween(x, apexY, x + halfW, topY);

    // ---- 拱门（立起来的通道）：先画厚度背板，再画正面 ----
    const archW = 132;
    const archH = 176;
    const archBottom = y - 34;
    const archTop = archBottom - archH;
    const depthX = 18;
    const depthY = 12;
    const r = archW / 2;
    // 背板（厚度，最暗）
    g.fillStyle(tone(0.12), 0.96);
    g.fillRoundedRect(x - archW / 2 + depthX, archTop - depthY, archW, archH,
      { tl: r, tr: r, bl: 8, br: 8 });
    // 正面（中间调）
    g.fillStyle(tone(0.66), 0.98);
    g.fillRoundedRect(x - archW / 2, archTop, archW, archH, { tl: r, tr: r, bl: 8, br: 8 });
    // 正面右侧暗面（硬边分面）
    poly([
      [x + archW * 0.16, archTop + 6],
      [x + archW / 2, archTop + 22],
      [x + archW / 2, archBottom],
      [x + archW * 0.16, archBottom]
    ], tone(0.24), 0.92);
    // 正面左侧受光面
    poly([
      [x - archW / 2, archTop + 22],
      [x - archW * 0.2, archTop + 6],
      [x - archW * 0.2, archBottom],
      [x - archW / 2, archBottom]
    ], tone(0.9), 0.9);
    // 正面暗面排线
    g.lineStyle(1.2, tone(0.1), 0.5);
    for (let i = 1; i <= 5; i += 1) {
      const ly = archTop + 40 + i * 24;
      if (ly > archBottom - 6) break;
      g.lineBetween(x + archW * 0.2, ly, x + archW / 2 - 8, ly);
    }

    // ---- 通道口（内凹）：最深的月牙 + 内部光 ----
    const mouthW = archW - 40;
    const mouthH = archH - 34;
    g.fillStyle(tone(0.03), 1);
    g.fillRoundedRect(x - mouthW / 2, archTop + 16, mouthW, mouthH,
      { tl: mouthW / 2, tr: mouthW / 2, bl: 4, br: 4 });
    // 口部上沿的亮边（受光弧）
    g.lineStyle(2.4, tone(0.98), 0.85);
    g.beginPath();
    g.arc(x, archTop + 16 + mouthW / 2, mouthW / 2, Math.PI * 1.06, Math.PI * 1.94, false);
    g.strokePath();
    // 口部内壁右侧暗面
    poly([
      [x + mouthW * 0.1, archTop + 24],
      [x + mouthW / 2, archTop + 40],
      [x + mouthW / 2, archBottom],
      [x + mouthW * 0.1, archBottom]
    ], tone(0.08), 0.9);

    // ---- 拱门亮边：受光侧的轮廓 ----
    g.lineStyle(2.6, tone(0.92), 0.9);
    g.beginPath();
    g.arc(x, archTop + r, r, Math.PI * 1.02, Math.PI * 1.62, false);
    g.strokePath();
    g.lineBetween(x - archW / 2, archTop + r, x - archW / 2, archBottom);
    // 顶盖（2.5D 上缘厚度）
    poly([
      [x - archW / 2 + 4, archTop + 4],
      [x - archW * 0.1, archTop - depthY + 2],
      [x + archW / 2 + depthX - 4, archTop + 2],
      [x + archW / 2, archTop + 16]
    ], tone(0.84), 0.55);

    // ---- 发光层（ADD）：通道内的光带 + 口部辉光 ----
    if (!glow) return;
    glow.clear();
    // 通道内竖直光带：从地面往上收窄，读作「通道」
    glow.fillStyle(color, 0.3);
    glow.fillRoundedRect(x - mouthW * 0.34, archTop + 24, mouthW * 0.68, mouthH - 12,
      { tl: mouthW * 0.34, tr: mouthW * 0.34, bl: 4, br: 4 });
    glow.fillStyle(color, 0.42);
    glow.fillRoundedRect(x - mouthW * 0.18, archTop + 40, mouthW * 0.36, mouthH - 30,
      { tl: mouthW * 0.18, tr: mouthW * 0.18, bl: 3, br: 3 });
    // 口部辉光
    glow.fillStyle(color, 0.16);
    glow.fillEllipse(x, archBottom - 18, mouthW * 1.5, 56);
    // 基座顶面的一圈环境光
    glow.fillStyle(color, 0.1);
    glow.fillEllipse(x, topY + 6, EXTRACT_W * 0.9, 40);
  }

  /**
   * 撤离点未激活/已激活两种文案。
   *
   * 图标不拼进文案：`def.icon` 是 `ICON_PATHS` 的 key，拼进来就是又一个 R21 违例。
   * 图标改由 `extractionIcon` 贴在这段文字左侧（与 ROOM_THEMES.icon 同源的烘焙勾线纹理）。
   */
  private extractionLabel(): string {
    // 只留名称（用户 2026-11-28）：可用条件与说明交给教程/面板，地图上不写句子。
    return this.extractionDef.name;
  }

  /** 按实时状态复核撤离点类型并同步视觉（类型变化时才重绘）。 */
  private refreshExtractionDef(): void {
    // 最终 Boss 房的撤离点是固定的隐藏撤离：这里若再按实时状态重挑，
    // 一交互就会被换回普通通风橱，隐藏倍率与「隐藏关保护」同时失效。
    if (this.roomDef.type === 'finalBoss') return;
    const next = pickExtraction({
      temperature: gameState.temperature,
      freeElectrons: gameState.freeElectrons,
      bossKills: profileState.progress.bossKills
    });
    if (next.id === this.extractionDef.id) return;
    this.extractionDef = next;
    this.paintExtractionBeacon(next.color);
    this.extractionText
      ?.setColor(`#${next.color.toString(16).padStart(6, '0')}`)
      .setText(this.extractionLabel());
    // 换型后重设显示尺寸：setTexture 只换帧，缩放比不变，图标原始画布尺寸不同时
    // 会漂移成大小不一的图标。
    this.extractionIcon?.setTexture(iconTextureKey(next.icon)).setTint(next.color).setDisplaySize(22, 22);
  }

  /**
   * 撤离装备结算的唯一入口：本局只结算一次。
   * 第二次调用返回 null，调用方据此跳过装备入账（战报仍出，装备区呈现「无装备进出」）。
   */
  private settleExtractionGearOnce(): { lost: string[]; banked: string[] } | null {
    // 闩已落：装备在首次结算的 finally 里已清空，没有可重复结算的实例。
    if (this.runSettled) return null;
    // 先落闩再结算：settleGearForRun 若抛错，闩已生效，战报期间/重入路径都无法二次提现。
    // 保守策略：宁可本局收益作废，也绝不重复扣仓库（双扣比少兑现更难挽回）。
    this.runSettled = true;
    try {
      return settleGearForRun('extraction', gameState.wornGear, gameState.carriedGear, {
        disposed: gameState.disposedGear
      });
    } finally {
      // 无论成败都在此后清空局内装备：入账后清场，抛错也不留可二次结算的现场。
      this.markRunSettled();
    }
  }

  /** 本局结算落闩：清空局内三份装备状态，任何后续路径都拿不到可重复结算的实例。 */
  private markRunSettled(): void {
    this.runSettled = true;
    gameState.carriedGear.length = 0;
    gameState.disposedGear.length = 0;
    gameState.wornGear = emptyWornGear();
  }

  /**
   * 撤离战报的装备摘要：入库与损失并列。
   * 事件卖掉/抵债移出携带格的 loadout 会在撤离结算里扣掉仓库副本，
   * 必须作为「损失」呈现，否则战报会把真实损失写成零。
   */
  private extractionGearReport(settled: { lost: string[]; banked: string[] } | null): {
    rows: { label: string; value: string }[];
    gears: { id: string; lost: boolean }[];
  } {
    // 无装备结算（早退路径）也出战报：两行显示「—」，gears 为空时战报呈现「无装备进出」。
    const gear = settled ?? { lost: [], banked: [] };
    return {
      rows: [
        { label: '入库装备', value: gear.banked.length > 0 ? `${gear.banked.length} 件` : '—' },
        { label: '损失装备', value: gear.lost.length > 0 ? `${gear.lost.length} 件` : '—' }
      ],
      gears: [
        ...gear.banked.map((id) => ({ id, lost: false })),
        ...gear.lost.map((id) => ({ id, lost: true }))
      ]
    };
  }

  private updateExtraction(delta: number): void {
    // 仅在撤离房清怪解锁后生效；本局已结算或玩家已死时彻底停摆——
    // 战报界面仍在这个场景里，任何输入都不能再触发第二次结算。
    if (this.runSettled || this.playerDying) return;
    // 能撤离的两种房间：撤离房（清怪解锁）与最终 Boss 房（通关后开启的隐藏撤离）。
    // 只判 `currentRoomType === 'extraction'` 会让终极 Boss 清房后出现的撤离立柱
    // 完全没反应——判定框在、文案在、按 E 什么都不发生（用户 2026-12-12 上报）。
    const roomAllowsExtraction =
      gameState.currentRoomType === 'extraction' || gameState.currentRoomType === 'finalBoss';
    if (!roomAllowsExtraction || !this.extractionEnabled || !this.extractZone || !this.extractionText) return;
    // 移动端交互容差：判定框外扩 90px（触屏站位精度低，实测反馈「无响应」）
    const zoneBounds = this.extractZone.getBounds();
    zoneBounds.x -= 90;
    zoneBounds.y -= 90;
    zoneBounds.width += 180;
    zoneBounds.height += 180;
    const nearZone = Phaser.Geom.Rectangle.Contains(zoneBounds, this.player.x, this.player.y);
    if (nearZone && (Phaser.Input.Keyboard.JustDown(this.interactKey) || mobileInput.interactQueued) && !gameState.extracting) {
      // 撤离瞬间按实时状态复核撤离点类型（升温/降温或补到试剂都会改变可用类型）
      this.refreshExtractionDef();
      gameState.extracting = true;
      // 试剂在启动瞬间于同一分支内原子扣除：资格已由 refreshExtractionDef 的选点判定
      // 保证（freeElectrons 足够），所以精确扣款、不用 Math.max 掩盖不足。
      // 倒计时内的攻击/新获得电子不会改变已选撤离成本，完成结算也不再二次扣款。
      if (this.extractionDef.reagentCost > 0) {
        gameState.freeElectrons -= this.extractionDef.reagentCost;
      }
      // 设计文档 §6.4：温度超过 95 时，撤离倒计时减半
      const hold = this.extractionDef.holdSeconds * (gameState.temperature >= 95 ? 0.5 : 1);
      gameState.extraction = hold;
      this.extractionPressureTimer = 3;
      emit('extraction', { active: true });
    }
    if (gameState.extracting) {
      gameState.extraction = Math.max(0, gameState.extraction - delta);
      // 撤离压力：稳定化期间每 3s 预告生成一只追击者（最佳实践：撤离不可无压力）
      this.extractionPressureTimer -= delta;
      if (this.extractionPressureTimer <= 0) {
        this.extractionPressureTimer = 3;
        const angle = this.rng.float() * Math.PI * 2;
        const x = this.player.x + Math.cos(angle) * 700;
        const y = this.player.y + Math.sin(angle) * 700 * 0.5;
        const pos = this.clampToPlayArea(x, y);
        const def = COMBAT_POOL[0];
        this.telegraphSpawn(def, pos.x, pos.y, Math.round(def.baseHp * (1 + this.runWaveCounter * 0.1)), def.baseSpeed + gameState.roomIndex * 2);
      }
      this.extractionText.setText(`${this.extractionDef.name}稳定化中 ${gameState.extraction.toFixed(1)}s`);
      this.extractionText.setAlpha(1);
      this.extractionIcon?.setAlpha(1);
      if (gameState.extraction <= 0) {
        gameState.extracting = false;
        const heatBonus = Math.floor(gameState.temperature / P.samples.extractionHeatDivisor);
        // 撤离才是"变现"：携带样本 + 完成奖励，再乘撤离点倍率与损坏率。
        // （修正前只结算完成奖励，携带的战利品反而不入账，与死亡入账形成倒挂）
        const carried = gameState.samples;
        // 装备「样本收益」加成只作用于撤离的基础+温度部分（携带样本已在获取时结算过）
        const settled = Math.round((P.samples.extractionBase + heatBonus) * this.gearSampleMult);
        // 通关撤离：一次性通关奖励（不打折、不吃倍率，账目单列）
        const clearBonus = gameState.runComplete ? P.samples.finalClearBonus : 0;
        // 局内样本只在「活着撤离」这一步按 0.5 折算进局外样本。
        // 折算率就是「局内花掉的样本 = 放弃的撤离收益」，商店因此仍有取舍。
        const couponGain = settleCoupons(gameState.coupons, true);
        const carriedCoupons = gameState.coupons;
        gameState.coupons = 0;
        const gained = settleExtractionSamples(carried + settled + clearBonus + couponGain, this.extractionDef);
        gameState.samples = gained;
        profileState.samples += gained;
        // 定向投资兑现：投入的样本**不吃结算折扣**，也不重复折成样本——
        // 它换的是跨局解锁进度。死亡则一并作废（investedThisRun 随局重置）。
        const totalAfter = settleInvestment(profileState.totalInvested, gameState.investedThisRun);
        const gained2 = unlockedDelta(profileState.totalInvested, totalAfter, unlockedSpectrum);
        profileState.totalInvested = totalAfter;
        if (gained2 > 0) this.feedbackPop(this.player.x, this.player.y - 170, 0xB07CFF, 1);
        applyProgress({
          samples: gained,
          kills: gameState.kills,
          bestDepth: Math.max(1, gameState.roomIndex),
          bestLayer: gameState.layer
        });
        // 搜打撤：撤离按来源结算——loot 入库（穿戴中的同时写入下局 loadout 槽），
        // loadout 来源只更新下局穿戴方案、不重复入库；一次 settle 内完成。
        // 结算即落闩并清空局内装备：战报期间按 E 也不会二次入账。
        // 早退（settledGear 为 null，即本局已结算过）仍要出战报：样本/进度/投资已在上面入账，
        // 静默 return 会让玩家「账已入、报不见」。
        const settledGear = this.settleExtractionGearOnce();
        const gearReport = this.extractionGearReport(settledGear);
        // 结算战报：搜打撤的核心反馈——「带出了什么」必须明明白白
        this.showRunReport(
          gameState.runComplete ? '撤离成功 · 通关结算' : `撤离成功 · ${this.extractionDef.name}`,
          gameState.runComplete ? '#FFD700' : '#5CFFB1',
          [
            { label: '携带样本', value: `+${carried}` },
            { label: '完成奖励', value: `+${settled}` },
            ...(gameState.runComplete ? [{ label: '通关奖励', value: `+${P.samples.finalClearBonus}` }] : []),
            { label: '局内样本', value: `${carriedCoupons} → +${couponGain}（0.5 折算）` },
            { label: '撤离点', value: `×${this.extractionDef.rewardMult}${this.extractionDef.lossRate > 0 ? ` · 损坏 ${Math.round(this.extractionDef.lossRate * 100)}%` : ''}` },
            ...gearReport.rows,
            { label: '总入账样本', value: `+${gained}`, total: true }
          ],
          gearReport.gears,
          gameState.runComplete ? '通关！全部实验成果已入库 · 实验记录永存' : '点「继续」返回大厅 · 装备已存入装备库'
        );
        this.playSfx('synthesize');
        this.playSfx('pickup');
        emit('extraction', { active: false, success: true });
        this.cameras.main.flash(300, 50, 115, 125);
        this.reportContinue = () => {
          resetRun();
          this.resetBoonState();
          this.transitionToLobby();
        };
      }
    } else if (nearZone) {
      this.extractionText.setAlpha(1);
      this.extractionIcon?.setAlpha(1);
    } else {
      // 撤离点也不常驻文字（用户 2026-11-28）：远处只留立柱与图标，
      // 走进交互半径才读得到名字与可用条件。
      this.extractionText.setAlpha(0);
      this.extractionIcon?.setAlpha(0.35);
    }
  }

  // 视差环境雾已移除（用户 m03170 第 1 条「移除自然生成的环境雾」）：它按视差层
  // 在整张地图上撒 42 个 ADD 大圆 + 42 条无限补间，是纯环境雾，也是每帧稳定的
  // 渲染与补间开销。现在画面不生成任何环境雾。

  private createAtmosphere(): void {
    const profile = getVisualProfile();
    // 环境雾点与环境尘埃已移除（用户 m03170 第 1 条）。
    // 前者是三个固定坐标上撒的一簇 ADD 圆（最多 22 个/簇 × 3 簇），
    // 后者是同样数量的 1.2–2.8px 上浮微粒——两者加起来 ~120 个带无限补间的
    // 常驻对象，却是最纯粹的「自然生成的环境雾」，全部删除。
    // ---- 哈迪斯式群系/地形层：柏林噪声一次性生成（群系底色/高地亮块/洼地/液洼/地物）----
    const terrain = generateTerrain(
      this.runSeed, this.worldWidth, this.worldHeight,
      this.diamondA, this.diamondB, this.diamondCx, this.diamondCy
    );
    // T07：把地形块烘成房间级静态 AO（墙脚 / 凹角）。
    // 障碍块在屏幕平面上是「宽 w、高 h 的矩形」，取其半宽作为足迹半径。
    // 只在这里烘一次，运行期只做子窗口拷贝 + 动态接触 splat。
    const terrainGfx = this.add.graphics().setDepth(-1.5); // 网格之下、环境光之上：透过半透明网格读出地形
    for (const t of terrain.tints) {
      terrainGfx.fillStyle(t.color, t.alpha);
      // isometric 菱形块，与网格晶格同构
      terrainGfx.beginPath();
      terrainGfx.moveTo(t.x, t.y - t.h / 2);
      terrainGfx.lineTo(t.x + t.w / 2, t.y);
      terrainGfx.lineTo(t.x, t.y + t.h / 2);
      terrainGfx.lineTo(t.x - t.w / 2, t.y);
      terrainGfx.closePath();
      terrainGfx.fillPath();
    }

    // ---- 体积化地形（v0.2.3）：高地格绘制等距棱柱（顶面菱形 + 左右侧面挤出厚度）----
    // 三阶色板：顶面 = accent 原色，左面 darken(28)，右面 darken(45)；厚度 20/28 两档立体、12px 平铺
    // 12px 是"可走上的浅台"——能走上去的就不该挤出侧壁：侧壁暗示会被挡住，实际却无碰撞，
    // 视觉与通行规则相反。故矮台只画平贴地面的顶面菱形，只有 20/28 的高地才立起来。
    const isoBlock = (gx: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, height: number, top: number, rim: number, collidable: boolean): void => {
      // 顶面菱形：立起的块上移 height，平铺的浅台贴地（height 归零）
      const lift = height <= 12 ? 0 : height;
      gx.fillStyle(top, 1);
      gx.beginPath();
      gx.moveTo(x, y - h / 2 - lift);
      gx.lineTo(x + w / 2, y - lift);
      gx.lineTo(x, y + h / 2 - lift);
      gx.lineTo(x - w / 2, y - lift);
      gx.closePath();
      gx.fillPath();
      // 顶面边缘线（群系强调色，勾勒体积轮廓）。
      // 不可通过的块把描边提亮加粗——这是「这里过不去」最主要的视觉信号：
      // 玩家扫一眼地图，亮边围出来的就是墙，其余全是格栅地。
      gx.lineStyle(collidable ? 2.2 : 1.2, rim, collidable ? 0.85 : 0.5);
      gx.strokePath();
      // 侧壁（= "这里过不去" 的实体暗示）只对真正有碰撞的块画。
      // 计划 §7.2：块可以在 height>=20 时仍 collidable=false（走廊/间距规则），
      // 那种块若也画侧壁，玩家会看到一面穿不过去的墙、却能直接走过去——视觉欺骗。
      // 因此判定用 collidable 而不是 height。
      if (!collidable) return;
      const sideL = Phaser.Display.Color.IntegerToColor(top).darken(28).color;
      const sideR = Phaser.Display.Color.IntegerToColor(top).darken(45).color;
      // 侧面：从顶面（上移 height）的两条前棱，垂直落到地面菱形——上下严丝合缝。
      // 原实现把地面菱形的前棱再往下挤出 height，而顶面在上方 height 处，
      // 两者之间空出 height 像素，渲染成"顶面悬浮在侧壁上方"的缝隙。
      // 左侧面（朝左下的可见面）
      gx.fillStyle(sideL, 1);
      gx.beginPath();
      gx.moveTo(x - w / 2, y - lift);
      gx.lineTo(x, y + h / 2 - lift);
      gx.lineTo(x, y + h / 2);
      gx.lineTo(x - w / 2, y);
      gx.closePath();
      gx.fillPath();
      // 右侧面（朝右下的可见面）
      gx.fillStyle(sideR, 1);
      gx.beginPath();
      gx.moveTo(x + w / 2, y - lift);
      gx.lineTo(x, y + h / 2 - lift);
      gx.lineTo(x, y + h / 2);
      gx.lineTo(x + w / 2, y);
      gx.closePath();
      gx.fillPath();
      // 垂直化（v0.2.4，用户 m03170「房间看起来太扁，改成垂直的正常样式」）：
      // 侧壁此前是两块纯色梯形，除了整体色差没有任何「竖直方向」的信息，
      // 于是整块读作一张压扁的贴图。这里补两样只在竖直面上成立的东西——
      // ① 两条水平层理线（沿侧壁等距横切，像岩层/货架层板，只在立面上成立）；
      // ② 前棱的高光竖线（把左右两个面的交界读成一条真实的角）。
      // 两者都随 lift 等比分布，所以块越高越像墙，矮台自然什么都不会画。
      if (lift > 0) {
        gx.lineStyle(1, rim, 0.16);
        for (let step = 1; step <= 2; step += 1) {
          const yy = y + h / 2 - (lift * step) / 3;
          gx.beginPath();
          gx.moveTo(x - w / 2, y - (lift * step) / 3);
          gx.lineTo(x, yy);
          gx.lineTo(x + w / 2, y - (lift * step) / 3);
          gx.strokePath();
        }
        gx.lineStyle(1.4, rim, 0.3);
        gx.beginPath();
        gx.moveTo(x, y + h / 2 - lift);
        gx.lineTo(x, y + h / 2);
        gx.strokePath();
      }
      // 斜纹警示（仅不可通过的块）：顶面画两条低透明度斜线，与地面的"网格通透"
      // 形成对比。Hades 对不可走区域的惯用做法也是纹理密度差而非颜色突变——
      // 颜色突变会被误读成"另一种地面"，密度差才读作"这里不能走"。
      gx.lineStyle(1.5, rim, 0.35);
      gx.beginPath();
      gx.moveTo(x - w / 4, y - h / 4 - lift);
      gx.lineTo(x + w / 4, y - lift);
      gx.moveTo(x - w / 4, y + h / 4 - lift - 8);
      gx.lineTo(x + w / 4, y - 8 - lift);
      gx.strokePath();
    };
    for (const blk of terrain.blocks) {
      isoBlock(terrainGfx, blk.x, blk.y, blk.w, blk.h, blk.height, blk.top, blk.rim, blk.collidable);
    }
    // 碰撞体积（v0.2.3）：仅较高棱柱可碰撞——静态体略小于视觉（留出贴边走位空间）；
    // 敌人不与之碰撞（电子体穿行，避免 AI 卡死），玩家需要绕行
    const obstacles = this.physics.add.staticGroup();
    for (const blk of terrain.blocks) {
      if (!blk.collidable) continue;
      // 对齐棱柱的**地面投影菱形**：菱形中心就是格心 (blk.x, blk.y)。
      // 原实现写成 blk.y + blk.h/2（菱形前顶点），整块碰撞盒下沉半格 ——
      // 结果菱形上半 33px 没有碰撞（能直接穿到棱柱背后），
      // 下半反而多出 15px 幻影墙。
      const body = obstacles.create(blk.x, blk.y, 'biome-tloor');
      body.setVisible(false);
      // 尺寸取菱形的最大内接轴对齐矩形（w/2 × h/2，四角恰好落在菱形边上）：
      // 既贴合底面轮廓、又不在斜向通道上产生"空气墙"
      body.setDisplaySize(blk.w / 2, blk.h / 2);
      body.refreshBody();
    }
    // 碰撞器**不在这里注册**：本方法在 GameScene.create() 里先于玩家物理体执行
    // （此处 playerBody 仍为 undefined，原 if 守卫恒假 → 碰撞从未生效，玩家能直接穿过棱柱）。
    // 这里只保存障碍组，等玩家物理体就绪后由 setupTerrainCollision() 统一注册。
    this.terrainObstacles = obstacles;

    for (const deco of terrain.decorations) {
      if (deco.puddle) {
        // 液洼：扁椭圆 + ADD 混合，化学溶剂质感
        const puddle = this.add.ellipse(deco.x, deco.y, Phaser.Math.Between(70, 130), Phaser.Math.Between(26, 44), deco.puddleColor, 0.14)
          .setBlendMode(Phaser.BlendModes.ADD).setDepth(-0.5);
        this.registerCullable(puddle, 0, 200);
        this.tweens.add({
          targets: puddle, alpha: { from: 0.08, to: 0.2 }, scaleX: { from: 0.94, to: 1.08 },
          duration: Phaser.Math.Between(2400, 4200), yoyo: true, repeat: -1, ease: 'Sine.inOut'
        });
      }
      // 非液洼的地物已按用户要求移除（2026-10-16）：原纹理改作房间/交互点图标。
      // 见 rooms.ts 的 ROOM_ICON_TEXTURES 与 LobbyScene 的站点图标。
    }

    // ---- 实物瓦片投影（v0.2.3）：群系专属地形实物，iso 倾斜贴地 + 深度按 y 排序 ----
    for (const tile of terrain.tiles) {
      const tileImg = this.add.image(tile.x, tile.y, tile.texture)
        .setOrigin(0.5, 1)
        .setAlpha(0.9)
        .setRotation(tile.rot);
      // 2.5D：scaleY 压缩 + 倾斜固定值模拟斜俯视；depth 按 y（越靠下越靠前）
      tileImg.setScale(0.55, 0.42);
      tileImg.setDepth(tile.y * 0.001 + 0.2);
      this.registerCullable(tileImg, 0, 220);
    }

    // 群系大型地物已移除（用户要求）：原纹理改作图标使用，见 ROOM_ICON_TEXTURES。

    // 化学几何地物已移除（用户要求）：原纹理改作房间图标与大厅交互点图标。

    // 光柱已前移至 WorldLayer 创建处以成员位生成（drops 带，视差 0.4）。
    for (const x of [800, 2400]) {
      const column = this.world?.spawn('drops', WL_TEX.disc, x, this.worldHeight / 2)
        ?.setDisplaySize(50, this.worldHeight)
        ?.setTint(0x06b6d4)
        ?.setAlpha(0.03)
        ?.setScrollFactor(0.4);
      if (column) {
        this.tweens.add({
          targets: column,
          alpha: { from: 0.02, to: 0.1 },
          scaleX: { from: 0.7, to: 1.4 },
          duration: 2800,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.inOut'
        });
      }
    }
    // 体积雾的「雾团」与「水平雾带」已移除（用户 m03170 第 1 条）：这两段在高配档下
    // 合计约 12 + 5×14 = 82 个 ADD 圆，每个都挂 x/y/alpha/scale 四条无限补间，
    // 是环境雾里最贵的一段。
  }

  /**
   * 注册玩家与地形棱柱的碰撞。必须在玩家物理体创建之后调用——
   * createAtmosphere 在 create() 里早于 playerBody 赋值执行，无法在其中注册
   * （原 `if (this.playerBody)` 守卫恒假，碰撞从未生效，玩家可穿过棱柱）。
   * 仅 GameScene 生成 obstacles；LobbyScene 的 createAtmosphere 无地形障碍。
   */
  private setupTerrainCollision(): void {
    if (!this.playerBody || !this.terrainObstacles) return;
    this.physics.add.collider(this.playerBody, this.terrainObstacles);
  }
}
