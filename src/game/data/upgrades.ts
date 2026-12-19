/**
 * Hades 式祝福系统 — 化学元素主题（电子轨道核心）
 *
 * 四大元素「学派」：
 *   氢 (H)  — 红/电子夺取
 *   氧 (O)  — 青蓝/持续电子效果
 *   碳 (C)  — 金黄/电子防御/恢复
 *   催化剂   — 紫/速度/功能性
 *
 * 四个装备槽位：
 *   attack  — 攻击祝福
 *   special — 特殊祝福
 *   dash    — 冲刺祝福
 *   passive — 被动祝福
 *
 * 稀有度：普通 → 稀有 → 史诗 → 神话
 */

import type { WeaponType } from './weapons';
import { P } from '../../config/params';
import { linkKeywords } from './keywords';

export type BoonSlot = 'attack' | 'special' | 'dash' | 'passive' | 'vitality' | 'awaken' | 'capacity' | 'might' | 'swift';
export type BoonRarity = 'common' | 'rare' | 'epic' | 'mythic';
export type ElementSchool = 'H' | 'O' | 'C' | 'cat';

export interface BoonDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
  slot: BoonSlot;
  school: ElementSchool;
  rarity: BoonRarity;
  rarityScale: Record<BoonRarity, number>;
  /**
   * 按当前手持武器切换的描述文案。
   * 玩家每局同时持有近战刀与远程炮、可随时切换，同一祝福在两把武器下的实际效果
   * 可能不同（如等离子体：近战加挥斩半径、远程加光束宽度），卡片按当前武器展示，
   * 避免出现「写着加范围、实际加的是宽度」这种对不上的观感。缺省项回落到 desc。
   */
  weaponDesc?: Partial<Record<WeaponType, string>>;
}

/** 学派配色 */
export const SCHOOL_COLORS: Record<ElementSchool, { primary: number; light: string; dark: string; glow: string }> = {
  H:   { primary: 0xff5c7a, light: '#ff5c7a', dark: '#7f2e3d', glow: '#ff5c7a44' },
  O:   { primary: 0x67e8f9, light: '#67e8f9', dark: '#1e5f6e', glow: '#67e8f944' },
  C:   { primary: 0xfbbf24, light: '#fbbf24', dark: '#6b4f0a', glow: '#fbbf2444' },
  cat: { primary: 0xa78bfa, light: '#a78bfa', dark: '#4c3a8a', glow: '#a78bfa44' }
};

export const SCHOOL_NAMES: Record<ElementSchool, string> = {
  H: '氢·爆裂', O: '氧·氧化', C: '碳·结构', cat: '催化·加速'
};

/**
 * 学派图标名。**只作为图标名使用**，不得直接当文字渲染——
 * 旧版祝福面板曾把这些键原样打印出来（画面上出现 "schoolH" 这种技术键名）。
 * 渲染入口一律走 iconSvg(resolveIconName(...))。
 */
export const SCHOOL_SYMBOLS: Record<ElementSchool, string> = {
  H: 'schoolH', O: 'schoolO', C: 'schoolC', cat: 'schoolCat'
};

export const SLOT_ICONS: Record<BoonSlot, string> = {
    vitality: 'vitality', awaken: 'awaken', capacity: 'capacity', might: 'might', swift: 'swift',
  attack: 'attack', special: 'special', dash: 'dash', passive: 'passive'
};

export const SLOT_NAMES: Record<BoonSlot, string> = {
    vitality: '生机', awaken: '觉醒', capacity: '容量', might: '威能', swift: '迅捷',
  attack: '攻击', special: '特殊', dash: '冲刺', passive: '被动'
};

export const RARITY_LABELS: Record<BoonRarity, string> = {
  common: '普通', rare: '稀有', epic: '史诗', mythic: '神话'
};

export const RARITY_COLORS: Record<BoonRarity, string> = {
  common: '#e2e8f0', rare: '#67e8f9', epic: '#a78bfa', mythic: '#fbbf24'
};

/** 所有祝福池 */
export const BOON_POOL: BoonDef[] = [
  // ===== 氢·爆裂 (H) — 直接电子夺取 =====
  {
    id: 'h-atk-overload', name: '过载打击', desc: '氧化攻击获得 {n} × {p}% 压制压力（小数按种子概率结算）',
    icon: 'attack', slot: 'attack', school: 'H', rarity: 'common',
    rarityScale: {common: 1, rare: 2, epic: 3, mythic: 4}
  },
  {
    id: 'h-atk-chain', name: '链式反应', desc: '氧化命中后，弹射夺取 {chain}px 内最近敌人 {n} 颗电子',
    icon: 'attack', slot: 'attack', school: 'H', rarity: 'rare',
    rarityScale: {common: 0, rare: 1, epic: 1, mythic: 1}
  },
  {
    id: 'h-sp-fission', name: '裂变冲击', desc: '特殊攻击命中时，对 {fission}px 内所有敌人各夺取 {n} 颗电子',
    icon: 'special', slot: 'special', school: 'H', rarity: 'common',
    rarityScale: {common: 1, rare: 1, epic: 1, mythic: 2}
  },
  {
    id: 'h-sp-nuke', name: '核聚变', desc: '特殊攻击夺取电子数 ×{n}',
    icon: 'special', slot: 'special', school: 'H', rarity: 'rare',
    rarityScale: {common: 0, rare: 2, epic: 2, mythic: 3}
  },
  {
    id: 'h-dash-detonate', name: '引爆冲刺', desc: '冲刺结束爆炸，夺取 {blast}px 内敌人各 {n} 颗电子',
    icon: 'dash', slot: 'dash', school: 'H', rarity: 'common',
    rarityScale: {common: 1, rare: 1, epic: 1, mythic: 2}
  },
  {
    id: 'h-pass-glass', name: '玻璃大炮', desc: '氧化夺取 +{n} 颗电子，但受伤额外失去1个价电子',
    icon: 'passive', slot: 'passive', school: 'H', rarity: 'epic',
    rarityScale: {common: 0, rare: 0, epic: 1, mythic: 2}
  },

  // ===== 氧·氧化 (O) — 持续/范围电子效果 =====
  {
    id: 'o-atk-ignite', name: '点燃', desc: '攻击附加燃烧，{n} 秒内每秒夺取1颗电子',
    icon: 'attack', slot: 'attack', school: 'O', rarity: 'common',
    rarityScale: { common: 3, rare: 3, epic: 4, mythic: 5 }
  },
  {
    id: 'o-atk-acid', name: '酸蚀', desc: '攻击降低敌人50%移速2秒，{n}秒内每秒额外夺取1颗电子',
    icon: 'attack', slot: 'attack', school: 'O', rarity: 'rare',
    rarityScale: {common: 1, rare: 2, epic: 3, mythic: 4}
  },
  {
    id: 'o-sp-corrode', name: '腐蚀扩散', desc: '特殊攻击留下酸池（半径 {pool}px），范围内每秒夺取 {n} 颗电子',
    icon: 'special', slot: 'special', school: 'O', rarity: 'common',
    rarityScale: { common: 1, rare: 1, epic: 2, mythic: 2 }
  },
  {
    id: 'o-sp-plasma', name: '等离子体', desc: '特殊攻击范围 +50%，命中额外夺取 {n} 颗电子',
    icon: 'special', slot: 'special', school: 'O', rarity: 'rare',
    rarityScale: { common: 0, rare: 1, epic: 1, mythic: 2 },
    // 近战吃的是挥斩半径，远程光束长度固定已满屏、实际吃的是光束宽度
    weaponDesc: {
      melee: '挥斩范围 +50%，命中额外夺取 {n} 颗电子',
      ranged: '光束宽度 +50%，命中额外夺取 {n} 颗电子'
    }
  },
  {
    id: 'o-dash-mist', name: '氧化雾', desc: '冲刺留下毒雾，范围内每秒夺取 {n} 颗电子',
    icon: 'dash', slot: 'dash', school: 'O', rarity: 'common',
    rarityScale: { common: 1, rare: 1, epic: 1, mythic: 2 }
  },
  {
    id: 'o-pass-temp', name: '散热涂层', desc: '温度上升 -{n}%；温度低于 50° 时每低 10° 氧化夺取 +1；过载阈值 {overload}° 不变',
    icon: 'passive', slot: 'passive', school: 'O', rarity: 'rare',
    rarityScale: { common: 0, rare: 30, epic: 40, mythic: 50 }
  },

  // ===== 碳·结构 (C) — 电子防御/恢复 =====
  {
    id: 'c-atk-shield', name: '碳键护甲', desc: '攻击命中生成 {n} 点护盾',
    icon: 'attack', slot: 'attack', school: 'C', rarity: 'common',
    rarityScale: { common: 2, rare: 3, epic: 4, mythic: 6 }
  },
  {
    id: 'c-atk-lattice', name: '晶格冲击', desc: '攻击 20% 概率眩晕 1 秒，并额外夺取 {n} 颗电子',
    icon: 'attack', slot: 'attack', school: 'C', rarity: 'rare',
    rarityScale: {common: 1, rare: 2, epic: 3, mythic: 4}
  },
  {
    id: 'c-sp-wall', name: '分子壁垒', desc: '特殊攻击生成护盾墙（宽 300、厚 190px），阻挡弹幕 {n} 秒',
    icon: 'special', slot: 'special', school: 'C', rarity: 'common',
    rarityScale: { common: 3, rare: 3, epic: 4, mythic: 5 }
  },
  {
    id: 'c-sp-fortify', name: '聚合加固', desc: '永久 +{n} 个价电子上限（每个价电子 +{hp} 点电荷）',
    icon: 'special', slot: 'special', school: 'C', rarity: 'rare',
    rarityScale: { common: 0, rare: 1, epic: 2, mythic: 2 }
  },
  {
    id: 'c-dash-barrier', name: '碳纤冲刺', desc: '冲刺时获得 {n} 点护盾',
    icon: 'dash', slot: 'dash', school: 'C', rarity: 'common',
    rarityScale: { common: 5, rare: 9, epic: 14, mythic: 20 }
  },
  {
    id: 'c-pass-heal', name: '自修复', desc: '每清完一个房间恢复 {n} 点电荷',
    icon: 'passive', slot: 'passive', school: 'C', rarity: 'epic',
    rarityScale: { common: 0, rare: 0, epic: 8, mythic: 15 }
  },

  // ===== 催化剂 (cat) — 速度/功能性 =====
  {
    id: 'cat-atk-speed', name: '催化加速', desc: '攻击冷却缩减 {n}%（所有来源合计上限 80%）',
    icon: 'attack', slot: 'attack', school: 'cat', rarity: 'common',
    rarityScale: { common: 25, rare: 25, epic: 30, mythic: 35 }
  },
  {
    id: 'cat-atk-crit', name: '活性位点', desc: '攻击 {n}% 概率暴击，夺取2颗电子（而非1颗）',
    icon: 'attack', slot: 'attack', school: 'cat', rarity: 'rare',
    rarityScale: { common: 0, rare: 15, epic: 20, mythic: 25 }
  },
  {
    id: 'cat-sp-homing', name: '分子间力', desc: '特殊攻击自动追踪最近敌人',
    icon: 'special', slot: 'special', school: 'cat', rarity: 'common',
    rarityScale: { common: 1, rare: 1, epic: 1, mythic: 1 },
    // 近战特殊是 360° 全周挥斩，本就全方向命中，「追踪」无从谈起；
    // 取名称本义（分子间作用力＝吸引）改为把敌人朝玩家牵引，与挥斩击退相反、负责聚怪
    weaponDesc: {
      melee: '特殊攻击将周围敌人向你牵引',
      ranged: '特殊攻击自动追踪最近敌人'
    }
  },
  {
    id: 'cat-sp-multi', name: '多相催化', desc: '特殊攻击额外发射 {n} 发弹体',
    icon: 'special', slot: 'special', school: 'cat', rarity: 'rare',
    rarityScale: { common: 0, rare: 1, epic: 2, mythic: 3 },
    weaponDesc: {
      melee: '挥斩同时向外甩出 {n} 发弹体',
      ranged: '特殊攻击额外发射 {n} 发弹体'
    }
  },
  {
    id: 'cat-dash-echo', name: '共振冲刺', desc: '冲刺后下一次攻击夺取电子 ×{n}',
    icon: 'dash', slot: 'dash', school: 'cat', rarity: 'common',
    rarityScale: { common: 3, rare: 3, epic: 4, mythic: 5 }
  },
  {
    id: 'cat-pass-movespeed', name: '降低活化能', desc: '移动速度 +{n}%',
    icon: 'passive', slot: 'passive', school: 'cat', rarity: 'rare',
    rarityScale: { common: 0, rare: 20, epic: 25, mythic: 30 }
  }
];

/**
 * 根据稀有度替换描述中的占位符。
 * @param weapon 当前手持武器形态：命中 weaponDesc 时改用该武器的文案
 */
export function formatBoonDesc(boon: BoonDef, weapon?: WeaponType): string {
  const v = boon.rarityScale[boon.rarity];
  const source = (weapon && boon.weaponDesc?.[weapon]) || boon.desc;
  let text = source
    .replace(/\{n\}/g, String(Math.round(v)))
    .replace(/\{pct\}/g, String(Math.round(v)));
  // 占位符约定（2026-12-12 祝福文案审查补齐）：
  //   {n}/{pct} → 该祝福在当前稀有度下的数值
  //   {p}       → 电子类祝福的「压制压力」折算率（P.boon.electronToPressure，%)
  //   {hp}      → 单个价电子折算的电荷量（P.economy.chargePerElectron）
  // 所有占位符都必须在这里被替换掉：卡片上出现 "{v}" 这种残留就是对玩家暴露了实现细节。
  text = text
    .replace(/\{p\}/g, String(Math.round(P.boon.electronToPressure * 100)))
    .replace(/\{hp\}/g, String(P.economy.chargePerElectron))
    // 作用半径与实现共用同一份配置：卡面写 300px，代码里就一定是 300px
    .replace(/\{chain\}/g, String(P.boon.chainRange))
    .replace(/\{blast\}/g, String(P.boon.detonateRadius))
    .replace(/\{fission\}/g, String(P.world.fissionRadius))
    .replace(/\{pool\}/g, String(P.boon.corrodeRadius))
    .replace(/\{overload\}/g, String(P.overload.tempThreshold));
  return text;
}

/**
 * 祝福文案的 HTML 版本：纯文本 → 转义 → 给特殊名词加 `<span class="kw" data-kw>`。
 *
 * 卡片用它渲染（悬停/点按展开解释），`formatBoonDesc` 保持纯文本给测试与提示条使用。
 */
export function formatBoonDescHtml(boon: BoonDef, weapon?: WeaponType): string {
  return linkKeywords(formatBoonDesc(boon, weapon));
}

/**
 * 祝福在指定强化等级下的数值。
 * 取「稀有度阶梯」与「每级 +50% 线性成长」中的较大值，保证每级强化都有实际提升；
 * level=0 即该祝福的基础数值（对应 formatBoonDesc 的默认展示值）。
 */
export function boonRarityValue(def: BoonDef, level: number): number {
  const order: BoonRarity[] = ['common', 'rare', 'epic', 'mythic'];
  const baseIdx = Math.max(0, order.indexOf(def.rarity));
  const base = def.rarityScale[def.rarity];
  const ladder = def.rarityScale[order[Math.min(order.length - 1, baseIdx + level)]];
  return Math.max(ladder, base * (1 + P.boon.levelGrowth * level));
}

/** 按 id 查询祝福定义（用于运行时读取生效数值）。 */
export function getBoonDef(id: string): BoonDef | undefined {
  return BOON_POOL.find((b) => b.id === id);
}

/**
 * 每局随机禁用 N 个不同祝福 id（卫戍协议「每局禁用盟约」简化版）：
 * 强制每局换 build、防背版。Fisher-Yates 洗牌后取前 N。
 */
export function sampleDisabledBoons(pool: BoonDef[], count: number, rng: () => number = Math.random): string[] {
  const ids = Array.from(new Set(pool.map((b) => b.id)));
  for (let i = ids.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, Math.min(count, ids.length));
}

/**
 * 从祝福池中随机选取 n 个不重复的祝福，保证槽位/学派多样性。
 * 优先覆盖不同槽位，其次不同学派。
 */
export function pickBoons(
  count: number,
  rng: () => number = Math.random,
  exclude: ReadonlySet<string> = new Set()
): BoonDef[] {
  const pool = BOON_POOL.filter((b) => !exclude.has(b.id));
  const result: BoonDef[] = [];
  const usedSlots = new Set<BoonSlot>();
  const usedSchools = new Set<ElementSchool>();

  // 第一轮：优先选不同槽位 —— 且**在满足槽位不重复的前提下**尽量也不撞学派。
  // 三级候选收敛，每级都是上一级的超集，因此"槽位优先"的原语义不被削弱：
  //   ① 槽位+学派都未用（最佳） ② 槽位未用（保住槽位多样性） ③ 学派未用 ④ 兜底
  // 此前只记 usedSchools 却从不用于筛选，三张卡常常同属一个学派，
  // "四大化学学派"的主题感会直接崩塌。
  for (let i = 0; i < count && pool.length > 0; i += 1) {
    const candidates =
      pool.filter((b) => !usedSlots.has(b.slot) && !usedSchools.has(b.school));
    const bySlot = candidates.length > 0 ? candidates : pool.filter((b) => !usedSlots.has(b.slot));
    const bySchool = bySlot.length > 0 ? bySlot : pool.filter((b) => !usedSchools.has(b.school));
    const list = bySchool.length > 0 ? bySchool : pool;
    const idx = Math.floor(rng() * list.length);
    const picked = list[idx];
    result.push(picked);
    usedSlots.add(picked.slot);
    usedSchools.add(picked.school);
    pool.splice(pool.indexOf(picked), 1);
  }
  return result;
}


/* ===== 觉醒祝福（每层 Boss 后掉落 · 唯一 · 独立槽位） =====
 * 借鉴卫戍协议：Boss 后不给普通祝福，给改变规则的「觉醒」奖励。
 * 每个觉醒祝福占独立槽位（互不替换），一局各最多拿一次。 */

export const SPECIAL_BOONS: BoonDef[] = [
  {
    id: 'sp-vitality', name: '生机迸发', icon: 'vitality', slot: 'vitality', school: 'O',
    rarity: 'epic', desc: '电子HP上限 +20，并立即回复 20',
    rarityScale: { common: 20, rare: 20, epic: 20, mythic: 20 }
  },
  {
    id: 'sp-awaken', name: '觉醒扩展', icon: 'awaken', slot: 'awaken', school: 'cat',
    rarity: 'epic', desc: '祝福槽位 +1（可多装备一个普通祝福）',
    rarityScale: { common: 1, rare: 1, epic: 1, mythic: 1 }
  },
  {
    id: 'sp-capacity', name: '超价层', icon: 'capacity', slot: 'capacity', school: 'H',
    rarity: 'epic', desc: '自由电子上限 +2（硬上限 7）',
    rarityScale: { common: 2, rare: 2, epic: 2, mythic: 2 }
  },
  {
    id: 'sp-might', name: '催化威能', icon: 'might', slot: 'might', school: 'cat',
    rarity: 'epic', desc: '全局伤害 +15%',
    rarityScale: { common: 0.15, rare: 0.15, epic: 0.15, mythic: 0.15 }
  },
  {
    id: 'sp-swift', name: '分子迁速', icon: 'swift', slot: 'swift', school: 'C',
    rarity: 'epic', desc: '移动速度 +10%',
    rarityScale: { common: 10, rare: 10, epic: 10, mythic: 10 }
  }
];

/** 抽取觉醒祝福（排除已拥有的，剩余不足时全给）；调用方必须提供本局随机源。 */
export function rollSpecialChoices(count: number, owned: readonly string[], rng: () => number): BoonDef[] {
  const pool = SPECIAL_BOONS.filter((b) => !owned.includes(b.id));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}
