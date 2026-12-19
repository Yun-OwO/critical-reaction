/**
 * 音效调用配置（cue 表）—— 所有播放入口的单一事实源。
 *
 * ## 为什么要有这张表
 *
 * 改造前 78 个调用点各写各的音量：同一条 `panel-open` 在大厅是 0.7、
 * 战斗里是 0.55 / 0.6 / 0.8，还有 5 处干脆不写（吃默认值 0.34）。
 * 结果三个问题：
 *   1. **同一件事听感不一致** —— 玩家按下同一个按钮，换个界面声音大小就变了；
 *   2. **调平衡要翻 78 处** —— 想统一把「拾取」压一点，得改 6 个文件；
 *   3. **无法审计** —— 没人说得清「升级音到底该多响」。
 *
 * 现在：调用点只写 **cue id**（`playSfx('pickup')`），音量与延迟由本表给出。
 *
 * ## 三层分离（不要合并）
 *
 * | 层 | 文件 | 管什么 |
 * |---|---|---|
 * | 资产 | `data/sfx.ts` | 语义事件 ↔ 音频文件、变体族、音高抖动 |
 * | 调用 | 本文件 | 每个播放入口用几档音量、要不要延迟、要不要去重 |
 * | 混音 | `AudioDirector` | 声部预算、抢占、并发上限 |
 *
 * 音量档位是**倍率**，会与清单里的相对音量相乘，所以档位本身只表达
 * 「这声在混音里占多大位置」，不表达「这条音频原始多响」。
 */

/** 音量档位：单一事实源，任何地方都不要再写绝对音量。 */
export type SfxVolumeTier =
  /** 悬停确认：几乎只是"有东西" */
  | 'hover'
  /** 委托层默认点击：轻，背景性反馈 */
  | 'quiet'
  /** 明确的界面动作：点击/开合/切换 */
  | 'ui'
  /** 需要被注意但不抢戏：拒绝、预警、冲刺 */
  | 'cue'
  /** 战斗与状态变更的主力：命中、拾取、升级 */
  | 'normal'
  /** 必须压过一切：受伤、熔毁 */
  | 'critical';

export const SFX_VOLUME_TIERS: Readonly<Record<SfxVolumeTier, number>> = {
  hover: 0.12,
  quiet: 0.3,
  ui: 0.45,
  cue: 0.6,
  normal: 0.8,
  critical: 1
};

/** 一条播放配置。 */
export interface SfxCue {
  /** 语义事件 key（必须是 data/sfx.ts 清单里声明过的） */
  event: string;
  /** 音量档位 */
  tier: SfxVolumeTier;
  /** 延迟多少毫秒再播（跟动画节奏对齐时用，例如升级音比合成音晚 160ms） */
  delayMs?: number;
}

/**
 * cue 表：key = 调用点使用的 id。
 *
 * 绝大多数 cue id 与事件同名（一个事件一个音量）；少量需要区别对待的才另起 id：
 *  - `panel-open-ui`：大厅面板，比战斗内面板轻一档；
 *  - `click-panel`：战斗/大厅里的显式面板交互，比委托层的通用点击重；
 *  - `upgrade-afterglow`：升级后 160ms 的余韵；
 *  - `hover`：悬停确认，复用 click 的资产但压到几乎听不见。
 */
export const SFX_CUES = {
  // ── 界面 ──────────────────────────────────────────────────────────────
  click: { event: 'click', tier: 'quiet' },
  'click-panel': { event: 'click', tier: 'normal' },
  hover: { event: 'click', tier: 'hover' },
  toggle: { event: 'toggle', tier: 'ui' },
  'panel-open': { event: 'panel-open', tier: 'cue' },
  'panel-open-ui': { event: 'panel-open', tier: 'ui' },
  collapse: { event: 'collapse', tier: 'ui' },
  release: { event: 'release', tier: 'ui' },
  confirm: { event: 'confirm', tier: 'normal' },
  deny: { event: 'deny', tier: 'cue' },
  // ── 状态 ──────────────────────────────────────────────────────────────
  pickup: { event: 'pickup', tier: 'normal' },
  upgrade: { event: 'upgrade', tier: 'normal' },
  'upgrade-afterglow': { event: 'upgrade', tier: 'normal', delayMs: 160 },
  synthesize: { event: 'synthesize', tier: 'normal' },
  coupon: { event: 'coupon', tier: 'cue' },
  alert: { event: 'alert', tier: 'cue' },
  // ── 危险 ──────────────────────────────────────────────────────────────
  hurt: { event: 'hurt', tier: 'critical' },
  meltdown: { event: 'meltdown', tier: 'critical' },
  // ── 战斗 ──────────────────────────────────────────────────────────────
  'hit-light': { event: 'hit-light', tier: 'normal' },
  'hit-heavy': { event: 'hit-heavy', tier: 'normal' },
  crit: { event: 'crit', tier: 'normal' },
  kill: { event: 'kill', tier: 'normal' },
  swing: { event: 'swing', tier: 'cue' },
  cast: { event: 'cast', tier: 'normal' },
  charge: { event: 'charge', tier: 'normal' },
  dash: { event: 'dash', tier: 'cue' },
  shield: { event: 'shield', tier: 'cue' },
  spray: { event: 'spray', tier: 'normal' },
  'weapon-swap': { event: 'weapon-swap', tier: 'cue' }
} as const satisfies Record<string, SfxCue>;

export type SfxCueId = keyof typeof SFX_CUES;

/** 解析后的播放参数。 */
export interface ResolvedSfxCue {
  cue: string;
  event: string;
  volume: number;
  delayMs: number;
}

/** 解析 cue：未知 id 返回 null，由调用方走诊断（不允许静默吞掉）。 */
export function resolveSfxCue(id: string): ResolvedSfxCue | null {
  const cue = (SFX_CUES as Readonly<Record<string, SfxCue>>)[id];
  if (!cue) return null;
  const volume = SFX_VOLUME_TIERS[cue.tier];
  if (!(volume > 0)) return null;
  return { cue: id, event: cue.event, volume, delayMs: cue.delayMs ?? 0 };
}

/** 全部 cue id（测试与诊断用）。 */
export const SFX_CUE_IDS = Object.keys(SFX_CUES) as SfxCueId[];

/**
 * 渐强序列的端点（唯一允许「逐次不同音量」的场合）：
 * 连续释放法术时音量从 from 线性升到 to，做出"越来越猛"的听感。
 * 端点放在配置里而不是调用点，是为了这条曲线能被单独调参而不碰逻辑。
 */
export const CAST_RAMP = { from: 0.05, to: 0.9 } as const;

/** 渐强第 t（0→1）次的绝对音量。 */
export function castRampVolume(t: number): number {
  const clamped = Number.isFinite(t) ? (t < 0 ? 0 : t > 1 ? 1 : t) : 0;
  return CAST_RAMP.from + (CAST_RAMP.to - CAST_RAMP.from) * clamped;
}
