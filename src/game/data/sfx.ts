/**
 * 音效系统 —— 语义清单与资产映射
 *
 * 改造历史：
 * - 初版有 7 个音效来自 chemic（budong/sa/ding/liang/ga/duong/ta），命名是拼音音节，
 *   **语义完全对不上**，只能靠代码注释硬凑（"仓库无 behit.wav，取 sa 音源"）。
 *   结果是玩家听到的音与它代表的事件没有稳定关联，音效系统等于随机噪声；
 *   2026-11-08 全部替换为 Stronghold-Protocol 音效库（`e_imp_*` 命中 / `e_atk_*` 攻击 /
 *   `b_char_*` 角色 / `*_ui_*` 界面），命名与语义一一对应；
 * - BGM 是 chemic 的 adven 系列，单个 2.5–5.6MB，共 22MB；
 * - 没有「事件 → 声音」的单一事实源，新增事件要在 AssetLoader 和调用点各改一次。
 *
 * 本文件把这个单一事实源建起来：**语义 key（事件）↔ 资产（文件）** 分离，
 * 换素材只改本表，代码永远只说事件语义。
 *
 * 设计原则（借鉴卫戍协议的音效分层）：
 * - **反馈类**短促、干、位置感强（命中/拾取/拒绝）——它们要在混战里被"听见但不糊"；
 * - **状态类**绵长、有记忆点（升级/合成/撤离）——它们承担"发生了什么"的叙事；
 * - **UI 类**极轻、不抢戏（点击/面板）；
 * - 玩家最容易疲劳的是**高频反馈**，所以对攻击音做变体族（多随机 rate）避免机械重复。
 */

/** 音效的语义分类，决定混音取向与并发策略。 */
export type SfxCategory =
  /** 战斗反馈：命中/挥砍/暴击，混战中最常出现，必须短促 */
  | 'impact'
  /** 玩家动作：攻击/冲刺/互动 */
  | 'action'
  /** 状态变化：拾取/升级/合成/充能 */
  | 'state'
  /** 拒绝/失败：券不足/冷却中 */
  | 'deny'
  /** 界面：点击/面板开合 */
  | 'ui'
  /** 危险预警：熔毁/受伤 */
  | 'alert';

/** 一条音效定义：语义 key 绑定到具体资产。 */
export interface SfxDef {
  /** 语义 key（代码只用这个） */
  key: string;
  /** 资产文件名（相对 assets/audio/） */
  file: string;
  category: SfxCategory;
  /** 相对播放音量 */
  volume: number;
  /**
   * 音高随机化范围（rate 抖动）。>0 时每次播放随机取 rate，
   * 用来打散「同一把武器听起来像复读机」的机械感。
   */
  rateJitter?: number;
  /**
   * 变体族：多个候选资产，按序随机取一个。
   * 比 rate 抖动更有效——不同波形之间的差异比同波形的音高偏移更容易被听出区别。
   */
  variants?: string[];
}

const D = 'assets/audio';

/**
 * 音效清单。
 *
 * 资产来自 Stronghold-Protocol 音效库（经 何忆卫/SteamTools 一并整理），**每个都实测过时长**，
 * 分类依据是 act-combat-design skill 的「命中音频段分级」表：
 *   轻击 中高频 2-4kHz 清脆 / 100-200ms
 *   重击 中低频 200-800Hz 沉闷 / 300-500ms
 *   暴击 全频段 + 高频 / 400-600ms
 *   弹反 极高频金属 / 50-150ms
 *   必杀 子低频 50-100Hz + 高频闪光 / 500ms-1.5s
 *
 * 注释里的时长/质心为 ffprobe + Goertzel 实测值，不是猜的。
 */
export const SFX_TABLE: readonly SfxDef[] = [
  // ── 战斗反馈（最高频，必须短促且频段分明）────────────────────
  // 轻击：短剑命中，清脆、干脆（0.50s）
  { key: 'hit-light', category: 'impact', file: 'e_imp_shortsword.mp3', volume: 0.55, rateJitter: 0.14 },
  // 重击：重锤命中，中低频闷响、有分量（0.55s）
  { key: 'hit-heavy', category: 'impact', file: 'e_imp_mace_h.mp3', volume: 0.68, rateJitter: 0.12 },
  // 暴击：大剑重击，全频段、最响（0.73s）
  { key: 'crit', category: 'impact', file: 'e_imp_general_w.mp3', volume: 0.85, rateJitter: 0.08 },
  // 敌人死亡：车体碎裂，低频长音，承担「这一下打死了」的确认（1.46s）
  { key: 'kill', category: 'impact', file: 'e_imp_carcrash.mp3', volume: 0.75, rateJitter: 0.1 },
  // 玩家受击：负伤者（0.70s）—— 与敌人命中的「金属/钝器」明确区分
  { key: 'hurt', category: 'impact', file: 'e_imp_injrdgrdn.mp3', volume: 0.9, rateJitter: 0.06 },

  // ── 玩家动作 ────────────────────────────────────────────────
  {
    key: 'swing',
    category: 'action',
    file: 'e_atk_blade_n.mp3',
    volume: 0.5,
    rateJitter: 0.12,
    // 挥砍是全场最高频音源，rate 抖动不够——不同波形之间的差异更容易被听出区别。
    variants: ['e_atk_blade_n.mp3', 'e_imp_punch_n.mp3', 'e_imp_saw_n.mp3']
  },
  // 释放（激光/炮）：能量发数（0.73s）
  { key: 'cast', category: 'action', file: 'e_atk_energyshotcast.mp3', volume: 0.62, rateJitter: 0.08 },
  // 喷射：短促「喷出」（0.17s）
  { key: 'spray', category: 'action', file: 'e_atk_firespray.mp3', volume: 0.6, rateJitter: 0.14 },
  { key: 'dash', category: 'action', file: 'GUNMech_Mechanical_12.ogg', volume: 0.55, rateJitter: 0.1 },
  // 换武器：装备（0.62s）
  { key: 'weapon-swap', category: 'action', file: 'act1autochess_b_ui_equip.mp3', volume: 0.5, rateJitter: 0.08 },

  // ── 状态变化（承担叙事，长音有记忆点）──────────────────────
  { key: 'shield', category: 'state', file: 'b_char_addshield.mp3', volume: 0.62 },
  { key: 'pickup', category: 'state', file: 'act1autochess_b_ui_getmoney.mp3', volume: 0.6 },
  { key: 'upgrade', category: 'state', file: 'act1autochess_b_ui_characterupgrade.mp3', volume: 0.72 },
  { key: 'synthesize', category: 'state', file: 'act1autochess_b_ui_equipupgrade.mp3', volume: 0.7 },
  { key: 'charge', category: 'state', file: 'e_atk_chargeboost.mp3', volume: 0.5 },
  { key: 'coupon', category: 'state', file: 'h_pick.wav', volume: 0.55, rateJitter: 0.06 },

  // ── 拒绝 / 警告 ─────────────────────────────────────────────
  { key: 'deny', category: 'deny', file: 'act1autochess_b_ui_shop_lock.mp3', volume: 0.55 },
  // 警告：低频短促，比通用 deny 更有「注意」的意味
  { key: 'alert', category: 'alert', file: 'h_scwarning.wav', volume: 0.7 },

  // ── 界面（低频轻量，绝不抢戏）───────────────────────────────
  // 按下
  { key: 'click', category: 'ui', file: 'h_btn_h.wav', volume: 0.3 },
  // 抬起：比按下更轻
  { key: 'release', category: 'ui', file: 'h_btn_u.wav', volume: 0.24 },
  // 切换页
  { key: 'panel-open', category: 'ui', file: 'h_tabswitch.wav', volume: 0.32 },
  { key: 'toggle', category: 'ui', file: 'h_pick.wav', volume: 0.3 },
  { key: 'collapse', category: 'ui', file: 'h_unpick.wav', volume: 0.3 },
  // 确认：明确的「登」一声（0.94s）
  { key: 'confirm', category: 'ui', file: 'g_ui_confirm_h.mp3', volume: 0.45 },

  // ── 危险预警（必须能在混战里穿透出来）──────────────────────
  // 熔毁：爆炸，低频长音 + 最高音量，保证盖得住混战（2.01s）
  { key: 'meltdown', category: 'alert', file: 'e_imp_explo.mp3', volume: 0.95, rateJitter: 0.04 }
];

/** 语义 key → 定义。 */
const SFX_INDEX = new Map(SFX_TABLE.map((d) => [d.key, d]));

export function getSfxDef(key: string): SfxDef | undefined {
  return SFX_INDEX.get(key);
}

/** 语义 key → 实际要加载的文件名（含变体族展开）。 */
export function resolveSfxFiles(def: SfxDef): string[] {
  return def.variants && def.variants.length > 0 ? def.variants : [def.file];
}

/** 全部需要加载的音频文件名（去重）。 */
export function allSfxFiles(): string[] {
  const files = new Set<string>();
  for (const def of SFX_TABLE) for (const f of resolveSfxFiles(def)) files.add(f);
  return [...files];
}

/**
 * 按分类取并发权重建议：反馈类在混战里最容易被糊掉，
 * SfxLimiter 的总并发闸门应该优先放行它们。
 */
export const CATEGORY_PRIORITY: Record<SfxCategory, number> = {
  impact: 100,
  alert: 95,
  action: 70,
  state: 60,
  deny: 40,
  ui: 30
};