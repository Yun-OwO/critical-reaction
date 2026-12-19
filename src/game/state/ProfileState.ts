import { dyes } from '../data/dyes';
import {
  defaultLoadout,
  normalizeLoadout,
  normalizeWarehouse,
  purchaseGear,
  settleRunGear,
  toggleEquipGear,
  type GearLoadout,
  type GearSlot,
  type GearWarehouse,
  type RunGearItem,
  type WornGear
} from '../data/gear';
import {
  clampActiveRelics,
  hasRelicSlot,
  relicDefs,
  isRelicUnlocked,
  EMPTY_RELIC_PROGRESS,
  type RelicDef,
  type RelicProgress
} from '../data/relics';
import { MAX_WEAPON_LEVEL, weaponUpgradeCost, weapons } from '../data/weapons';
import { storageGet, storageSet } from './storage';

const STORAGE_KEY = 'profile';

export interface ProfileState {
  samples: number;
  /**
   * 跨局累计投资额（对标集成战略「前瞻性投资」的储备余额）。
   *
   * 存放在局外档案而非局内 state：它是**进度**而不是可消费的局内资源，
   * 因此不会被死亡清零。解锁进度由它驱动（见 data/shop.ts 的 SPECTRUM_ENTRIES）。
   */
  totalInvested: number;
  equippedDyeId: string;
  /** 染色工作台选择的副染料（与主染料一起混色写入底槽） */
  equippedDyeSubId: string | null;
  /** 累计探险进度（用于遗物解锁） */
  progress: RelicProgress;
  /** 已解锁的遗物 id 列表 */
  unlockedRelics: string[];
  /** 当前激活的遗物 id 列表（多槽，按稀有度上限裁剪）。 */
  activeRelicIds: string[];
  /**
   * @deprecated 旧存档字段：单遗物时代遗留。读取时会被迁移进 activeRelicIds，
   * 之后不再写入。保留是为了让旧存档不至于读不出来。
   */
  activeRelicId?: string | null;
  /** 遗物升级等级（id → level 0-2，用样本在展示柜升级） */
  relicLevels: Record<string, number>;
  /** 武器等级（§7.3：1 起始，满级 3 解锁形态） */
  weaponLevels: Record<string, number>;
  /** 各武器已选形态 id（未满级时无效） */
  weaponForms: Record<string, string | null>;
  /**
   * 装备仓库（永久资产）：装备 id → 持有数量。
   * 用样本在装备库购买获得；撤离带出的战利品也写入这里。
   */
  warehouse: GearWarehouse;
  /** 携带槽：出击时生效的装备，死亡时从仓库扣除（搜打撤的得失来源）。 */
  loadout: GearLoadout;
  /** 新手引导是否已完成/跳过（完成或跳过后永久关闭） */
  tutorialDone: boolean;
}

export const profileState: ProfileState = {
  samples: 0,
  totalInvested: 0,
  equippedDyeId: dyes[0]?.id ?? '',
  equippedDyeSubId: null,
  progress: { ...EMPTY_RELIC_PROGRESS },
  unlockedRelics: [],
  activeRelicIds: [],
  relicLevels: {},
  weaponLevels: Object.fromEntries(weapons.map((w) => [w.id, 1])),
  weaponForms: Object.fromEntries(weapons.map((w) => [w.id, null])),
  warehouse: {},
  loadout: defaultLoadout(),
  tutorialDone: false
};

/**
 * 档案水合状态。
 *
 * `pending` / `loaded` / `empty` 之外的两种状态都**禁止写盘**：
 * `failed` = 读取抛错（打不开库、读事务失败……），此时手上的 profileState 只是
 * 默认值，写下去会把玩家的既有进度整个覆盖掉；`no-save` = 玩家在启动警告里
 * 明确选择「本次不保存」，只有整页重载后才可能恢复。
 */
export type ProfileHydrationStatus = 'pending' | 'loaded' | 'empty' | 'failed' | 'no-save';

export type ProfileHydrationResult = { status: 'loaded' | 'empty' } | { status: 'failed'; error: Error };

let hydrationStatus: ProfileHydrationStatus = 'pending';
let inFlight: Promise<ProfileHydrationResult> | null = null;

const NO_SAVE_ERROR_MESSAGE = 'profile writes disabled for this session';

/** 当前水合状态（只读，供启动分支与测试判断写盘闸门）。 */
export function getProfileHydrationStatus(): ProfileHydrationStatus {
  return hydrationStatus;
}

/**
 * 从 indexedDB 异步加载档案。
 *
 * 幂等：同一时刻只有一次读库在飞，并发调用共享同一个结果；
 * 已经 `loaded`/`empty` 后再调用直接返回现状；`no-save` 后不再重试
 * （玩家已选择放弃本次会话的保存权，恢复的唯一途径是整页重载）。
 * `failed` 后调用即开始一次新的尝试（供启动失败页的重试按钮使用）。
 */
export function loadProfileFromStorage(): Promise<ProfileHydrationResult> {
  if (hydrationStatus === 'loaded' || hydrationStatus === 'empty') {
    return Promise.resolve({ status: hydrationStatus });
  }
  if (hydrationStatus === 'no-save') {
    return Promise.resolve({ status: 'failed', error: new Error(NO_SAVE_ERROR_MESSAGE) });
  }
  if (inFlight) return inFlight;
  const attempt: Promise<ProfileHydrationResult> = readProfile().then((result) => {
    // 「本次不保存」可能在读库飞行途中被选择：迟到的结果一律丢弃，
    // 绝不能再把字段写进活档，也不得把状态改回 loaded/empty。
    if (hydrationStatus === 'no-save') {
      return { status: 'failed', error: new Error(NO_SAVE_ERROR_MESSAGE) };
    }
    if (result.status === 'failed') {
      hydrationStatus = 'failed';
      return result;
    }
    if (result.status === 'loaded') Object.assign(profileState, result.profile);
    hydrationStatus = result.status;
    return { status: result.status };
  });
  inFlight = attempt;
  void attempt.then(() => {
    inFlight = null;
  });
  return attempt;
}

/** 读库的内部结果：loaded 携带完整候选快照，由调用方决定是否提交。 */
type ProfileReadResult =
  | { status: 'loaded'; profile: ProfileState }
  | { status: 'empty' }
  | { status: 'failed'; error: Error };

/** 先在候选快照上改动；确认可写盘后才整体提交给活档。 */
function cloneProfile(source: ProfileState): ProfileState {
  return {
    ...source,
    progress: { ...source.progress },
    unlockedRelics: [...source.unlockedRelics],
    activeRelicIds: [...source.activeRelicIds],
    relicLevels: { ...source.relicLevels },
    weaponLevels: { ...source.weaponLevels },
    weaponForms: { ...source.weaponForms },
    warehouse: { ...source.warehouse },
    loadout: { ...source.loadout }
  };
}

async function readProfile(): Promise<ProfileReadResult> {
  try {
    const stored = await storageGet<Partial<ProfileState>>(STORAGE_KEY);
    // 缺失键 = 新档：默认值就是真档，可以正常落盘
    if (stored === undefined) return { status: 'empty' };
    const next = cloneProfile(profileState);
    if (typeof stored.samples === 'number') next.samples = Math.max(0, stored.samples);
    // 旧存档没有该字段：缺失时按 0 处理，解锁进度自然回退到未解锁
    if (typeof stored.totalInvested === 'number' && Number.isFinite(stored.totalInvested)) {
      next.totalInvested = Math.max(0, Math.floor(stored.totalInvested));
    }
    if (typeof stored.equippedDyeId === 'string' && dyes.some((d) => d.id === stored.equippedDyeId)) {
      next.equippedDyeId = stored.equippedDyeId;
    }
    if (typeof stored.equippedDyeSubId === 'string' && dyes.some((d) => d.id === stored.equippedDyeSubId)) {
      next.equippedDyeSubId = stored.equippedDyeSubId;
    } else if (stored.equippedDyeSubId === null) {
      next.equippedDyeSubId = null;
    }
    if (stored.progress) {
      const p = stored.progress;
      next.progress = {
        samples: typeof p.samples === 'number' ? Math.max(0, p.samples) : 0,
        kills: typeof p.kills === 'number' ? Math.max(0, p.kills) : 0,
        bestDepth: typeof p.bestDepth === 'number' ? Math.max(0, p.bestDepth) : 0,
        bestLayer: typeof p.bestLayer === 'number' ? Math.max(0, p.bestLayer) : 0,
        bossKills: typeof p.bossKills === 'number' ? Math.max(0, p.bossKills) : 0
      };
    }
    if (Array.isArray(stored.unlockedRelics)) {
      next.unlockedRelics = stored.unlockedRelics.filter((id) => relicDefs.some((r) => r.id === id));
    }
    // 多槽激活：先读新字段；旧存档只有 activeRelicId，迁移进来后再裁一次槽位
    if (Array.isArray(stored.activeRelicIds)) {
      next.activeRelicIds = clampActiveRelics(
        stored.activeRelicIds.filter((id) => typeof id === 'string')
      );
    } else if (typeof stored.activeRelicId === 'string' && relicDefs.some((r) => r.id === stored.activeRelicId)) {
      next.activeRelicIds = clampActiveRelics([stored.activeRelicId]);
    }
    if (stored.relicLevels && typeof stored.relicLevels === 'object') {
      const levels: Record<string, number> = {};
      for (const [id, level] of Object.entries(stored.relicLevels)) {
        if (relicDefs.some((r) => r.id === id) && typeof level === 'number') {
          levels[id] = Math.min(2, Math.max(0, Math.floor(level)));
        }
      }
      next.relicLevels = levels;
    }
    if (stored.weaponLevels && typeof stored.weaponLevels === 'object') {
      for (const [id, level] of Object.entries(stored.weaponLevels)) {
        if (weapons.some((w) => w.id === id) && typeof level === 'number') {
          next.weaponLevels[id] = Math.min(MAX_WEAPON_LEVEL, Math.max(1, Math.floor(level)));
        }
      }
    }
    if (stored.weaponForms && typeof stored.weaponForms === 'object') {
      for (const [id, formId] of Object.entries(stored.weaponForms)) {
        const weapon = weapons.find((w) => w.id === id);
        if (!weapon) continue;
        next.weaponForms[id] = typeof formId === 'string' && weapon.forms.some((f) => f.id === formId)
          ? formId
          : null;
      }
    }
    // 旧存档没有这两个字段：normalize* 会把缺失/非法数据清洗成空仓库与空携带槽
    next.warehouse = normalizeWarehouse(stored.warehouse);
    next.loadout = normalizeLoadout(stored.loadout, next.warehouse);
    next.tutorialDone = stored.tutorialDone === true;
    return { status: 'loaded', profile: next };
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/**
 * 玩家在启动警告里选择「本次不保存」（不可逆，整页重载才能恢复）。
 * 已加载/新档/已选择过时忽略——只有启动失败期间的选择才有意义。
 */
export function acknowledgeNoSave(): void {
  if (hydrationStatus === 'failed' || hydrationStatus === 'pending') hydrationStatus = 'no-save';
}

/** 唯一的持久化写入口：只有水合完成（loaded/empty）时才落盘。 */
export async function saveProfile(): Promise<void> {
  if (hydrationStatus !== 'loaded' && hydrationStatus !== 'empty') return;
  try {
    await storageSet(STORAGE_KEY, {
      samples: profileState.samples,
      totalInvested: profileState.totalInvested,
      equippedDyeId: profileState.equippedDyeId,
      equippedDyeSubId: profileState.equippedDyeSubId,
      progress: profileState.progress,
      unlockedRelics: profileState.unlockedRelics,
      activeRelicIds: profileState.activeRelicIds,
      relicLevels: profileState.relicLevels,
      weaponLevels: profileState.weaponLevels,
      weaponForms: profileState.weaponForms,
      warehouse: profileState.warehouse,
      loadout: profileState.loadout,
      tutorialDone: profileState.tutorialDone
    });
  } catch {
    return;
  }
}

export function equipDye(id: string): void {
  if (!dyes.some((dye) => dye.id === id)) return;
  profileState.equippedDyeId = id;
  void saveProfile();
}

/**
 * 保存染色工作台的整套染料搭配（主 + 副）。
 * 底槽混色结果由主副染料唯一确定，不单独存档。
 */
export function equipDyePair(primaryId: string, secondaryId: string | null): void {
  if (!dyes.some((dye) => dye.id === primaryId)) return;
  profileState.equippedDyeId = primaryId;
  profileState.equippedDyeSubId = secondaryId && dyes.some((dye) => dye.id === secondaryId) ? secondaryId : null;
  void saveProfile();
}

/** 遗物升级到下一级的花费（Lv1→2 / Lv2→3）。 */
export function relicUpgradeCost(level: number): number {
  return [15, 30][Math.min(level, 1)] ?? 30;
}

/** 用样本升级遗物（0-2 级）；样本不足返回 false。 */
export function upgradeRelic(id: string): boolean {
  const def = relicDefs.find((r) => r.id === id);
  if (!def) return false;
  const level = profileState.relicLevels[id] ?? 0;
  if (level >= 2) return false;
  const cost = relicUpgradeCost(level);
  if (profileState.samples < cost) return false;
  profileState.samples -= cost;
  profileState.relicLevels[id] = level + 1;
  void saveProfile();
  return true;
}

/** 读取遗物升级等级（0-2）。 */
export function getRelicLevel(id: string): number {
  return profileState.relicLevels[id] ?? 0;
}

/** 读取武器等级（1-3）。 */
export function getWeaponLevel(id: string): number {
  return profileState.weaponLevels[id] ?? 1;
}

/** 用样本升级武器（最高 3 级）；样本不足或已满级返回 false。 */
export function upgradeWeapon(id: string): boolean {
  if (!weapons.some((w) => w.id === id)) return false;
  const level = getWeaponLevel(id);
  const cost = weaponUpgradeCost(level);
  if (cost === null || profileState.samples < cost) return false;
  profileState.samples -= cost;
  profileState.weaponLevels[id] = Math.min(MAX_WEAPON_LEVEL, level + 1);
  void saveProfile();
  return true;
}

/** 选择武器形态（必须已满级且形态存在）；传 null 表示不使用形态。 */
export function setWeaponForm(weaponId: string, formId: string | null): void {
  const weapon = weapons.find((w) => w.id === weaponId);
  if (!weapon) return;
  if (getWeaponLevel(weaponId) < MAX_WEAPON_LEVEL) return;
  if (formId !== null && !weapon.forms.some((f) => f.id === formId)) return;
  profileState.weaponForms[weaponId] = formId;
  void saveProfile();
}

/** 当前武器已选形态 id（未满级时返回 null）。 */
export function getWeaponForm(weaponId: string): string | null {
  if (getWeaponLevel(weaponId) < MAX_WEAPON_LEVEL) return null;
  return profileState.weaponForms[weaponId] ?? null;
}

/** 记录累计进度，并自动解锁满足条件的遗物。返回本次新增解锁的遗物。 */
export function applyProgress(partial: Partial<RelicProgress>): string[] {
  const p = profileState.progress;
  // 计数字段（kills / bossKills）累加增量；记录字段（samples / bestDepth /
  // bestLayer）只保留更优值，传更小值不回退。
  if (typeof partial.samples === 'number') p.samples = Math.max(p.samples, partial.samples);
  // 累加字段先排除 NaN / Infinity：一旦写入会永久污染存档与解锁判定。
  if (typeof partial.kills === 'number' && Number.isFinite(partial.kills)) {
    p.kills += Math.max(0, partial.kills);
  }
  if (typeof partial.bestDepth === 'number') p.bestDepth = Math.max(p.bestDepth, partial.bestDepth);
  if (typeof partial.bestLayer === 'number') p.bestLayer = Math.max(p.bestLayer, partial.bestLayer);
  if (typeof partial.bossKills === 'number' && Number.isFinite(partial.bossKills)) {
    p.bossKills += Math.max(0, partial.bossKills);
  }

  const newlyUnlocked: string[] = [];
  for (const def of relicDefs) {
    if (profileState.unlockedRelics.includes(def.id)) continue;
    if (isRelicUnlocked(def, p)) {
      profileState.unlockedRelics.push(def.id);
      newlyUnlocked.push(def.id);
    }
  }
  if (newlyUnlocked.length > 0) void saveProfile();
  return newlyUnlocked;
}

/**
 * 切换某个遗物的激活状态。
 * 与旧版的差别是**不再替换**：槽位按稀有度分别计数，
 * 只有该稀有度的槽满了才放不进去（返回 false，调用方据此提示）。
 */
export async function toggleRelic(id: string): Promise<boolean> {
  if (!profileState.unlockedRelics.includes(id)) return false;
  const def = relicDefs.find((r) => r.id === id);
  if (!def) return false;
  const idx = profileState.activeRelicIds.indexOf(id);
  if (idx >= 0) {
    profileState.activeRelicIds.splice(idx, 1);
  } else {
    if (!hasRelicSlot(profileState.activeRelicIds, def.rarity)) return false;
    profileState.activeRelicIds.push(id);
  }
  await saveProfile();
  return true;
}

/** 激活指定遗物列表（供测试与旧存档迁移用；会按槽位裁剪）。 */
export async function setActiveRelics(ids: readonly string[]): Promise<void> {
  profileState.activeRelicIds = clampActiveRelics(ids);
  await saveProfile();
}

/** 当前激活的遗物定义列表。 */
export function getActiveRelicDefs() {
  return profileState.activeRelicIds
    .map((id) => relicDefs.find((r) => r.id === id))
    .filter((d): d is RelicDef => !!d);
}

/** 兼容旧调用点：返回第一个激活的遗物（多槽后语义已变，仅用于过渡）。 */
export function getActiveRelicDef() {
  return getActiveRelicDefs()[0];
}

/* ── 装备（搜打撤核心循环）────────────────────────────── */

/** 用样本购买 1 件装备入仓库；样本不足或未知装备返回 false。 */
export function buyGear(id: string): boolean {
  const res = purchaseGear(profileState.warehouse, profileState.samples, id);
  if (!res.ok) return false;
  profileState.warehouse = res.warehouse;
  profileState.samples = res.samples;
  void saveProfile();
  return true;
}

/** 仓库中某装备的持有数量。 */
export function getWarehouseCount(id: string): number {
  return profileState.warehouse[id] ?? 0;
}

/** 切换某槽位的携带装备（同槽同一件再次选择即卸下）。 */
export function toggleGearSlot(slot: GearSlot, id: string): void {
  const next = toggleEquipGear(profileState.loadout, profileState.warehouse, slot, id);
  if (next === profileState.loadout) return;
  profileState.loadout = next;
  void saveProfile();
}

/** 直接卸下某槽位。 */
export function unequipGearSlot(slot: GearSlot): void {
  if (!profileState.loadout[slot]) return;
  profileState.loadout = { ...profileState.loadout, [slot]: null };
  void saveProfile();
}

/**
 * 一局结束的装备结算（死亡 / 撤离 / 隐藏关保护）：
 * 以本局 wornGear + carriedGear 为唯一事实源，一次写回仓库与下一局 loadout，
 * 只触发一次 saveProfile。返回丢失/入库清单供战报展示。
 */
export function settleGearForRun(
  outcome: 'death' | 'extraction',
  worn: WornGear,
  carried: readonly RunGearItem[],
  opts: { protectLoot?: boolean; disposed?: readonly RunGearItem[] } = {}
): { lost: string[]; banked: string[] } {
  const res = settleRunGear(profileState.warehouse, profileState.loadout, worn, carried, {
    outcome,
    ...opts
  });
  profileState.warehouse = res.warehouse;
  profileState.loadout = res.loadout;
  void saveProfile();
  return { lost: res.lost, banked: res.banked };
}

// 兼容旧式同步读取（新数据从 indexedDB 异步加载，启动时先 showStart 默认值）
void loadProfileFromStorage();