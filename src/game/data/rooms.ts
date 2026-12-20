import { pickGearDrop } from './gear';
import type { IconName } from '../visual/iconPaths';
import { P } from '../../config/params';

export type EnemyKind = 'chaser' | 'ranged' | 'tank' | 'healer' | 'acid' | 'sniper' | 'summoner' | 'shielder';

export type RoomType = 'combat' | 'treasure' | 'shop' | 'extraction' | 'boss' | 'finalBoss' | 'pool' | 'elite' | 'event' | 'dye';
export type RunRoomState = 'enter' | 'combat' | 'cleared' | 'choose' | 'travel';

export interface RoomEnemyDef {
  key: string;
  kind: EnemyKind;
  baseHp: number;
  baseSpeed: number;
  weight: number;
}

export interface RoomWaveConfig {
  count: number;
  composition: RoomEnemyDef[];
  boss?: boolean;
  /** 精英波：敌人 HP/移速额外强化（精英房专属） */
  elite?: boolean;
}

export interface RoomReward {
  kind: 'samples' | 'freeElectron' | 'temperature';
  amount: number;
}

/**
 * 化学仪器（设计文档 §10.3）：事件房里的一次性交互装置。
 * 每台仪器都是一次明确的取舍 —— 用温度压力换样本，或用样本换稳定。
 */
export interface InstrumentOffer {
  id: string;
  name: string;
  /** 图标名，必须是 `ICON_PATHS` 的 key（由 tests/iconContract.test.ts 锁定）。 */
  icon: IconName;
  desc: string;
  /** 温度变化（正为升温，负为降温） */
  temperature: number;
  /** 样本变化 */
  samples: number;
  /** 是否还原充能：补满价电子并回满 EHP */
  refill?: boolean;
}

/** 事件房仪器池：全部为纯数据，便于单测与平衡调整。 */
export const INSTRUMENT_OFFERS: InstrumentOffer[] = [
  { id: 'bunsen', name: '本生灯', icon: 'burner', desc: '加热：温度 +25，样本 +4', temperature: 25, samples: 4 },
  { id: 'ice-bath', name: '冰浴', icon: 'icebath', desc: '降温：温度 -25，样本 +1', temperature: -25, samples: 1 },
  { id: 'still', name: '蒸馏器', icon: 'still', desc: '提纯：样本 +3', temperature: 0, samples: 3 },
  { id: 'electrolytic', name: '电解池', icon: 'electrolytic', desc: '还原充能：补满价电子并回满电子HP', temperature: 0, samples: 0, refill: true },
  { id: 'reactor', name: '核反应堆', icon: 'reactor', desc: '高危：温度 +35，样本 +8', temperature: 35, samples: 8 }
];

/** 随机取一台仪器（rng 可注入保证确定性）。 */
export function pickInstrument(rng: () => number = Math.random): InstrumentOffer {
  return INSTRUMENT_OFFERS[Math.min(INSTRUMENT_OFFERS.length - 1, Math.floor(rng() * INSTRUMENT_OFFERS.length))];
}

/**
 * 染料房（设计文档 §10.4）：进入后按当前染色槽状态呈现两种形态 ——
 * - 副槽/底槽有空位 → 染缸：3 种基础染料任选其一填入空槽
 * - 两槽已满 → 调色盘：把主槽 + 副槽混色写入底槽
 */
export interface DyeOffer {
  /** 染缸可选的基础染料 id（3 选 1） */
  choices: string[];
}

/** 基础染料 id（与 dyes.ts 的 9 色一一对应，此处只存 id 避免耦合）。 */
export const BASE_DYE_IDS = ['D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09'] as const;

/** 随机取 3 种互不重复的基础染料（rng 可注入保证确定性）。 */
export function pickDyeChoices(rng: () => number = Math.random): string[] {
  const pool: string[] = [...BASE_DYE_IDS];
  const picked: string[] = [];
  while (picked.length < 3 && pool.length > 0) {
    picked.push(pool.splice(Math.min(pool.length - 1, Math.floor(rng() * pool.length)), 1)[0]);
  }
  return picked;
}

export interface RoomDef {
  id: number;
  type: RoomType;
  depth: number;
  layer: number;
  waves: RoomWaveConfig[];
  reward: RoomReward | null;
  /** 事件房的一次性仪器（其他房间为 null） */
  instrument: InstrumentOffer | null;
  /** 染料房的染缸选项（其他房间为 null） */
  dye: DyeOffer | null;
  /**
   * 装备掉落（搜打撤的「搜」）：撤离成功写入局外仓库，死亡丢失。
   * 目前只在宝藏房与精英房产出，其他房间为 null。
   */
  gearDrop: string | null;
  boss?: boolean;
}

export interface RoomTheme {
  boundary: number;
  banner: string;
  /**
   * 房间图标纹理 key。
   *
   * 原先是单个汉字/资源键字符（剑/箱/币/门…），要靠字体渲染——
   * 符号区字符在字体子集里缺失会回退系统字体，且「一个圆 +一个字」信息量很低。
   * 2026-10-16 起改用地物纹理（原 tex-flask / chem-*），战斗场景的地物移除后
   * 这些纹理正好转作图标用；颜色仍由 boundary 承载，语义不丢。
   */
  icon: string;
}

export const ROOM_THEMES: Record<RoomType, RoomTheme> = {
  combat: { boundary: 0xff6a7e, banner: '战斗房', icon: 'room-combat' },
  treasure: { boundary: 0xfde047, banner: '宝藏房', icon: 'room-treasure' },
  shop: { boundary: 0xa78bfa, banner: '商店房', icon: 'room-shop' },
  extraction: { boundary: 0x06b6d4, banner: '撤离房', icon: 'room-extraction' },
  boss: { boundary: 0xff4d6d, banner: 'Boss', icon: 'room-boss' },
  finalBoss: { boundary: 0xff2200, banner: '最终决战', icon: 'room-finalBoss' },
  pool: { boundary: 0x34d399, banner: '水池', icon: 'room-pool' },
  elite: { boundary: 0xffb020, banner: '精英房', icon: 'room-elite' },
  event: { boundary: 0xe879f9, banner: '事件房', icon: 'room-event' },
  dye: { boundary: 0xc084fc, banner: '染料房', icon: 'room-dye' }
};

/** 房间图标在屏幕上占的边长（世界单位），按 2.5D 压扁后仍是正方形轮廓。 */
export const ROOM_ICON_SIZE = P.world.roomIconSize;

/*
 * 层数曲线全部来自 P.room（params.ts 单一真源）。
 *
 * 这五张表决定「一层打多久、越往下难多少、Boss 后能不能走」——它们是玩家体感最强
 * 的一组平衡数字，也是调平衡时最常被一起改的一组。以前它们各写一份在这个文件里，
 * 与 params 里同名的配置并存，改配置不生效；现在这里只做**别名**，保持下文可读性
 * （`ROOMS_PER_LAYER[layer]` 比 `P.room.roomsPerLayer[layer]` 读起来短）。
 */

/** 每层房间数（不含 Boss 房）。 */
const ROOMS_PER_LAYER = P.room.roomsPerLayer;
/** 每层 Boss 后是否提供撤离选择。 */
const LAYER_EXTRACTION = P.room.layerExtraction;
/** 每层难度缩放（HP 倍率 / 移速偏移 / 额外波次）。 */
const LAYER_HP_SCALE = P.room.layerHpScale;
const LAYER_SPEED_SCALE = P.room.layerSpeedScale;
const LAYER_WAVE_SCALE = P.room.layerWaveScale;

export const COMBAT_POOL: RoomEnemyDef[] = [
  { key: 'free-radical', kind: 'chaser',   baseHp: 45, baseSpeed: 82, weight: 1.0 },
  { key: 'oxidizer',     kind: 'ranged',   baseHp: 55, baseSpeed: 66, weight: 1.0 },
  { key: 'polymer',      kind: 'tank',     baseHp: 80, baseSpeed: 42, weight: 0.8 },
  { key: 'acid-drop',    kind: 'acid',     baseHp: 38, baseSpeed: 64, weight: 0.7 },
  { key: 'reducer',      kind: 'healer',   baseHp: 70, baseSpeed: 54, weight: 0.5 },
  { key: 'photom',       kind: 'sniper',   baseHp: 32, baseSpeed: 60, weight: 0.6 },
  { key: 'monomer',      kind: 'summoner', baseHp: 50, baseSpeed: 48, weight: 0.4 },
  { key: 'catalyst',     kind: 'shielder', baseHp: 65, baseSpeed: 52, weight: 0.5 }
];

/**
 * 敌人战力（借鉴卫戍协议 waves 的 BE 公式「换怪不换难度」）：
 * BE = 基础 HP × 行为威胁系数（远程/召唤/治疗类比同血量近战更危险）。
 * 等价替换时按 BE 相近选怪，保证换种类不漂移难度。
 *
 * 8 个系数是纯平衡数值，住在 `P.room.kindThreat`：它们与 COMBAT_POOL 的 baseHp
 * 一起决定每一层的实际压力，调其中一个就得和 params 里的层缩放一起看。
 */
const KIND_THREAT: Record<EnemyKind, number> = P.room.kindThreat;

export function battlePower(def: RoomEnemyDef): number {
  // 兜底取近战（chaser）系数：EnemyKind 是封闭联合，理论上取不到 undefined，
  // 但外部若拼错 kind，用 1 兜底比让 NaN 顺着战力公式污染整波编成要好。
  return def.baseHp * (KIND_THREAT[def.kind] ?? KIND_THREAT.chaser);
}

/**
 * 战力等价替换：从池中挑一个 BE 在 ±tolerance 内、key 不同的敌人随机替换；
 * 无候选时原样返回。调用方控制触发概率（换怪保持总战力与刷新窗口不变）。
 */
export function equivalentSwap(
  def: RoomEnemyDef,
  pool: RoomEnemyDef[],
  rng: () => number = Math.random,
  // 容差来自配置（P.combat.equivalentSwapTolerance）：以前这里写死 0.25，
  // 而 params 里那份同名配置从没被读过——改配置不生效是最坏的一种「可配置」。
  tolerance = P.combat.equivalentSwapTolerance
): RoomEnemyDef {
  const base = battlePower(def);
  const candidates = pool.filter((d) => {
    if (d.key === def.key) return false;
    const power = battlePower(d);
    return Math.abs(power - base) <= base * tolerance;
  });
  if (candidates.length === 0) return def;
  return candidates[Math.floor(rng() * candidates.length) % candidates.length];
}

let nextRoomId = 1;

/** 生成房间战斗波次配置。 */
export function makeCombatWaves(layer: number, boss = false): RoomWaveConfig[] {
  // 每波在前一层基准上额外 +1 敌人，1 层已加成 1 → 1 层更密集，2 层适中
  const extra = (LAYER_WAVE_SCALE[layer] ?? 0) + 1;
  const base = { count: Math.min(4 + extra, 8), composition: COMBAT_POOL };
  if (boss) {
    return [
      base,
      { count: base.count + 1, composition: COMBAT_POOL },
      { count: P.room.bossWaves, composition: COMBAT_POOL, boss: true }
    ];
  }
  // 每层至少 2 波（1 层波数更多，压力更大）
  return extra <= 1 ? [base, { count: base.count + 1, composition: COMBAT_POOL }] : [base, { count: base.count + 1, composition: COMBAT_POOL }, { count: base.count, composition: COMBAT_POOL }];
}

/** 精英房波次：敌人更少但更硬（HP×2、移速 +14），共 2 波，奖励更丰厚。 */
export function makeEliteWaves(layer: number): RoomWaveConfig[] {
  const extra = Math.min(LAYER_WAVE_SCALE[layer] ?? 0, 1);
  // 基础波次来自配置：精英房「少而强」的强度直接由它决定，属于平衡数值。
  const base: RoomWaveConfig = { count: P.room.eliteBaseWaves + extra, composition: COMBAT_POOL, elite: true };
  return [base, { ...base, count: base.count + 1 }];
}

/**
 * 组装一波敌人：count >= 3 时强制包含近战/远程/坦克各一，
 * 其余按 weight 加权填充（加权位按 swapChance 概率做战力等价替换），
 * 返回长度恰为 count。等价替换 = 卫戍协议「换怪不换难度」：替换只发生在
 * 加权位（保底三件套不动），且 BE 容差内才换。
 */
export function buildComposition(
  cfg: RoomWaveConfig,
  count: number,
  rng: () => number = Math.random,
  swapChance = 0
): RoomEnemyDef[] {
  const result: RoomEnemyDef[] = [];
  if (count >= 3) {
    for (const want of [COMBAT_POOL[0], COMBAT_POOL[1], COMBAT_POOL[2]]) {
      const found = cfg.composition.find((d) => d.key === want.key);
      if (found) result.push(found);
    }
  }
  const weightTotal = cfg.composition.reduce((sum, d) => sum + d.weight, 0) || 1;
  while (result.length < count) {
    let r = rng() * weightTotal;
    let pick = cfg.composition[0];
    for (const d of cfg.composition) {
      r -= d.weight;
      if (r <= 0) {
        pick = d;
        break;
      }
    }
    result.push(swapChance > 0 && rng() < swapChance ? equivalentSwap(pick, cfg.composition, rng) : pick);
  }
  return result;
}

/** 创建房间定义（id 自增）。 */
export function createRoom(type: RoomType, depth: number, layer: number, rng: () => number = Math.random): RoomDef {
  const room: RoomDef = { id: nextRoomId++, type, depth, layer, waves: [], reward: null, instrument: null, dye: null, gearDrop: null };
  if (type === 'combat' || type === 'extraction') {
    // 撤离房与战斗房同构：先清怪，清空后才解锁通风橱撤离
    room.waves = makeCombatWaves(layer);
  }
  if (type === 'elite') {
    // 精英房：少而强的敌人，清空后给一笔样本（层数越高越多），并有较高概率掉装备。
    // 样本奖励 = 基础 + 每层递增，两个数字都在 P.room（eliteRewardBase / eliteRewardPerLayer）。
    room.waves = makeEliteWaves(layer);
    room.reward = { kind: 'samples', amount: P.room.eliteRewardBase + layer * P.room.eliteRewardPerLayer };
    if (rng() < P.room.eliteGearRoll) room.gearDrop = pickGearDrop(rng);
  }
  if (type === 'event') {
    // 事件房（化学仪器）：无战斗，一次明确的取舍
    room.instrument = pickInstrument(rng);
  }
  if (type === 'dye') {
    // 染料房：无战斗，染缸 3 选 1（槽位已满时运行时转为调色盘）
    room.dye = { choices: pickDyeChoices(rng) };
  }
  if (type === 'treasure') {
    // 宝箱三档：样本 / 自由电子 / 降温，阈值与数量都在 P.room（chestRoll* / chest*Amount）。
    // 这三档的期望收益是「搜打撤」经济的主要来源，和商店定价必须一起调，所以不能留在代码里。
    const roll = rng();
    if (roll < P.room.chestRollSample) room.reward = { kind: 'samples', amount: P.room.chestSampleAmount };
    else if (roll < P.room.chestRollElectron) room.reward = { kind: 'freeElectron', amount: P.room.chestElectronAmount };
    else if (roll < P.room.chestRollCool) room.reward = { kind: 'temperature', amount: P.room.chestCoolAmount };
    // 剩下的区间（chestRollCool 之后）出装备：宝箱是局内最稳定的「搜」来源
    else room.gearDrop = pickGearDrop(rng);
  }
  // 商店商品已由 data/shop.ts 的 rollShop 按层数生成（含每层保底稀有色），
  // RoomDef 不再携带单件报价——那套「随机抽一件 + 样本定价」已被 4 格样本货架取代。
  return room;
}

/** 创建 Boss 房。 */
export function createBossRoom(layer: number, rng: () => number = Math.random): RoomDef {
  const room = createRoom('boss', ROOMS_PER_LAYER[layer], layer, rng);
  room.boss = true;
  room.waves = makeCombatWaves(layer, true);
  return room;
}

/** 创建最终 Boss 房（第 3 层通关后的最终决战）。 */
export function createFinalBossRoom(rng: () => number = Math.random): RoomDef {
  const room = createRoom('finalBoss', 0, 3, rng);
  room.boss = true;
  room.waves = [
    { count: P.room.finalBossWaves, composition: COMBAT_POOL },
    { count: P.room.bossWaves, composition: COMBAT_POOL, boss: true }
  ];
  return room;
}

/** 起始房恒为第 0 层深度 0 的战斗房。 */
export function generateStartRoom(rng: () => number = Math.random): RoomDef {
  return createRoom('combat', 0, 0, rng);
}

/**
 * 生成当前房间的出口门（下一房间定义列表）。
 *
 * Hades 式三层结构：
 * - 普通房间：2-3 扇门（战斗/宝藏/商店）
 * - Boss 房清空后：撤离门 + 下一层入口门（或最终 Boss）
 * - 最终 Boss 房：无出口，通关结算
 */
export function generateRoomDoors(room: RoomDef, rng: () => number = Math.random): RoomDef[] {
  // 最终 Boss 房没有出口
  if (room.type === 'finalBoss') return [];

  // Boss 房清空后：撤离 + 下一层
  if (room.type === 'boss') {
    const doors: RoomDef[] = [];
    if (LAYER_EXTRACTION[room.layer]) {
      doors.push(createRoom('extraction', room.depth + 1, room.layer, rng));
    }
    if (room.layer < 2) {
      // 下一层入口（第0/1层Boss后）
      doors.push(createRoom('combat', 0, room.layer + 1, rng));
    } else {
      // 第2层Boss后 → 最终 Boss
      doors.push(createFinalBossRoom(rng));
    }
    return doors;
  }

  // 普通房间：根据层内剩余房间数决定门数
  const roomsInLayer = ROOMS_PER_LAYER[room.layer];
  const depthLeft = roomsInLayer - room.depth;

  if (depthLeft <= 1) {
    // 层末 → Boss 房
    return [createBossRoom(room.layer, rng)];
  }
  if (depthLeft === 2) {
    // 倒数第二间：Boss + 宝藏
    return [createBossRoom(room.layer, rng), createRoom('treasure', room.depth + 1, room.layer, rng)];
  }

  // 普通：3 扇门（含精英房/事件房/染料房）
  // **加权去重抽样**：同一类型最多出一次，三扇门必然互不相同。
  // 原先独立随机抽 3 次，实测会出现三扇门全是战斗房 —— 玩家面对的是同一个选项
  // 三次，"选门"形同虚设。权重表本身不动（战斗房仍是最高频的门），重复项即权重：
  // 战斗 3/9，宝藏/商店/事件/精英/染料各 1/9，事件房 1/9、池房 1/9。
  const bag: RoomType[] = ['combat', 'combat', 'combat', 'treasure', 'shop', 'pool', 'elite', 'event', 'dye'];
  const doors: RoomDef[] = [];
  for (let i = 0; i < 3 && bag.length > 0; i += 1) {
    const idx = Math.floor(rng() * bag.length);
    const type = bag[idx];
    doors.push(createRoom(type, room.depth + 1, room.layer, rng));
    // 权重袋里同类型有多个副本，只 splice 一个下标是去不了重的
    // （副本相邻时会连着抽中同一个类型）——必须把该类型整组移出。
    for (let k = bag.length - 1; k >= 0; k -= 1) if (bag[k] === type) bag.splice(k, 1);
  }
  return doors;
}

/** 获取层名。 */
export function getLayerName(layer: number): string {
  return ['第一层 · 初级实验室', '第二层 · 中试车间', '第三层 · 临界反应堆'][layer] ?? '未知层';
}

/** 获取层内进度描述。 */
export function getLayerProgress(layer: number, depth: number): string {
  const total = ROOMS_PER_LAYER[layer] + 1; // +1 for boss
  return `${Math.min(depth + 1, total)}/${total}`;
}

/**
 * 获取层难度倍率（HP 缩放）。
 *
 * 越界兜底写 1.0 而不是抄 LAYER_HP_SCALE[0]：这里的语义是「不缩放」（乘法单位元），
 * 不是「第一层倍率」——哪天配置把第 0 层调成 1.2，越界层不该跟着变成 1.2。
 */
export function getLayerHpScale(layer: number): number {
  return LAYER_HP_SCALE[layer] ?? 1.0;
}

/** 获取层难度倍率（速度偏移）。越界兜底 0 同理：加法单位元 = 不加速。 */
export function getLayerSpeedScale(layer: number): number {
  return LAYER_SPEED_SCALE[layer] ?? 0;
}

/* ── 撤离点类型（设计文档 §6.4）：温度越高，收益越高，风险越大 ────────── */

export type ExtractionKind = 'vent' | 'quench' | 'stabilize' | 'hot' | 'hidden';

export interface ExtractionDef {
  id: ExtractionKind;
  name: string;
  /** 图标名，必须是 `ICON_PATHS` 的 key（由 tests/iconContract.test.ts 锁定）。 */
  icon: IconName;
  /** 可用温度上限（null = 无限制） */
  maxTemperature: number | null;
  /** 可用温度下限（null = 无限制） */
  minTemperature: number | null;
  /** 需要的自由电子（试剂）数量 */
  reagentCost: number;
  /** 需要已击败过 Boss 的次数 */
  bossKills: number;
  /** 样本奖励倍率 */
  rewardMult: number;
  /** 样本损坏比例（0-1，撤离时按此比例损失） */
  lossRate: number;
  /** 稳定化倒计时（秒） */
  holdSeconds: number;
  /** 展示色 */
  color: number;
  desc: string;
}

/**
 * 撤离点的**数值**全部来自 `P.extraction[kind]`。
 *
 * 温度窗口、试剂/击杀门槛、奖励倍率、损坏率、稳定化时长是这套「越贪越久、越贪越险」
 * 的核心平衡：它们必须能和层缩放、样本经济放在同一张表里比较，所以住在 params。
 * 名字、图标、描述与展示色是**内容**，留在下面的表里原地不动。
 *
 * 注意字段名差异：配置里叫 `holdSec`（params 统一用短单位后缀），
 * 对外接口是 `holdSeconds`——在这里显式改名，而不是把两套命名混进同一个类型。
 */
function extractionNumbers(kind: ExtractionKind): Pick<
  ExtractionDef,
  'maxTemperature' | 'minTemperature' | 'reagentCost' | 'bossKills' | 'rewardMult' | 'lossRate' | 'holdSeconds'
> {
  const cfg = P.extraction[kind];
  return {
    maxTemperature: cfg.maxTemperature,
    minTemperature: cfg.minTemperature,
    reagentCost: cfg.reagentCost,
    bossKills: cfg.bossKills,
    rewardMult: cfg.rewardMult,
    lossRate: cfg.lossRate,
    holdSeconds: cfg.holdSec
  };
}

export const EXTRACTION_DEFS: Record<ExtractionKind, ExtractionDef> = {
  vent: {
    id: 'vent', name: '通风橱', icon: 'vent',
    ...extractionNumbers('vent'),
    color: 0x67e8f9,
    desc: '温度 <40 可用 · 标准奖励'
  },
  quench: {
    id: 'quench', name: '淬火池', icon: 'icebath',
    ...extractionNumbers('quench'),
    color: 0x3b82f6,
    desc: '任意温度可用 · 样本损坏 30%'
  },
  stabilize: {
    id: 'stabilize', name: '稳定化反应', icon: 'still',
    ...extractionNumbers('stabilize'),
    color: 0x34d399,
    desc: '消耗 1 自由电子 · 样本完好'
  },
  hot: {
    id: 'hot', name: '高温撤离', icon: 'burner',
    ...extractionNumbers('hot'),
    color: 0xff8a4c,
    desc: '温度 >80 · 双倍奖励'
  },
  hidden: {
    id: 'hidden', name: '隐藏撤离', icon: 'relicCore',
    ...extractionNumbers('hidden'),
    color: 0xffd700,
    desc: '需击败过 Boss · 稀有样本'
  }
};

/** 撤离点可用性判定依据的实时状态。 */
export interface ExtractionContext {
  temperature: number;
  freeElectrons: number;
  bossKills: number;
}

/** 当前条件下该撤离点是否可用。 */
export function canUseExtraction(def: ExtractionDef, ctx: ExtractionContext): boolean {
  if (def.maxTemperature !== null && ctx.temperature >= def.maxTemperature) return false;
  if (def.minTemperature !== null && ctx.temperature < def.minTemperature) return false;
  if (ctx.freeElectrons < def.reagentCost) return false;
  if (ctx.bossKills < def.bossKills) return false;
  return true;
}

/**
 * 挑选当前条件下收益最高的可用撤离点。
 * 优先级：隐藏 > 高温 > 稳定化 > 通风橱 > 淬火池（淬火池恒可用，作为保底）。
 */
export function pickExtraction(ctx: ExtractionContext): ExtractionDef {
  // 用户 m17949：不存在「隐藏撤离」——隐藏内容只在第三层 Boss 后由隐藏房间提供，
  // 因此这里不再把 hidden 纳入自动选取（否则第一层 Boss 后就会误判成隐藏撤离）。
  const priority: ExtractionKind[] = ['hot', 'stabilize', 'vent'];
  for (const id of priority) {
    if (canUseExtraction(EXTRACTION_DEFS[id], ctx)) return EXTRACTION_DEFS[id];
  }
  return EXTRACTION_DEFS.quench;
}

/** 按撤离点结算最终到手的样本数（含奖励倍率与损坏比例）。 */
export function settleExtractionSamples(baseSamples: number, def: ExtractionDef): number {
  return Math.max(1, Math.round(baseSamples * def.rewardMult * (1 - def.lossRate)));
}
