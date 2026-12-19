/**
 * HTML UI 登记表 —— **所有** DOM UI 的唯一清单。
 *
 * ## 为什么需要这张表（用户 2026-12-11 明确要求）
 *
 * 「所有 HTML UI 放在同一处方便统一管理」。此前的问题不是没有目录，而是**没有一个地方
 * 列出「到底有哪些 HTML UI」**：优化（保留布局的关闭态、will-change/backface 提升、
 * WAAPI 动画兜底）只套到了我手上正在改的那几个，战斗里的状态/结算/事件/三选一遮罩
 * 就漏了；再加一个新 UI 也没人拦得住。
 *
 * 这张表就是那份清单：**新增任何 DOM UI 必须在这里登记**，`tests/uiRegistry.test.ts`
 * 会拿 `index.html` 里真实存在的 UI 容器 id 与这里比对（双向），漏登记/多登记都会红。
 *
 * ## 各字段的用途
 *
 * - `kind: 'panel'`：大厅里的全屏面板，关闭态 = `is-closed`（visibility 隐藏、保留布局，
 *   见 `panelVisibility.ts`）；
 * - `kind: 'overlay'`：战斗/系统遮罩，关闭态 = 无 `.show`（CSS 里常驻 `display:flex`
 *   + `visibility:hidden`，`.show` 时可见）；
 * - `kind: 'transient'`：过场层（黑幕、场景幕帘、开始画面），只出现一次或由动效驱动，
 *   不做关闭态管理，但要参与「玻璃提升」等统一策略；
 * - `hiding`：该 UI 用哪种关闭方式，`adoptLayoutHiding()` 只处理 `class` 的那类；
 * - `optimized`：是否已套用统一优化（保留布局 / backface-visibility / WAAPI 兜底）。
 *   未套用的项要显式标 false 并写明原因，避免「以为都做了」。
 */

export type UiKind = 'panel' | 'overlay' | 'transient';
export type UiHiding = 'class' | 'show-class' | 'none';

export interface UiSurface {
  /** DOM id */
  id: string;
  kind: UiKind;
  /** 关闭态的实现方式 */
  hiding: UiHiding;
  /** 是否已套用统一优化 */
  optimized: boolean;
  /** 未套用优化时的原因（optimized=false 必填） */
  pending?: string;
  /** 说明 */
  note?: string;
}

export const UI_SURFACES: readonly UiSurface[] = [
  // ── 大厅面板：is-closed（visibility 隐藏、保留布局）──
  { id: 'settings-panel', kind: 'panel', hiding: 'class', optimized: true, note: '设置' },
  { id: 'dye-panel', kind: 'panel', hiding: 'class', optimized: true, note: '染色工作台' },
  { id: 'relic-panel', kind: 'panel', hiding: 'class', optimized: true, note: '圣遗物' },
  { id: 'weapon-panel', kind: 'panel', hiding: 'class', optimized: true, note: '武器' },
  { id: 'gear-panel', kind: 'panel', hiding: 'class', optimized: true, note: '装备库（已模板化 + 增量 patch）' },

  // ── 战斗/系统遮罩：无 .show（CSS 常驻 display:flex + visibility:hidden）──
  { id: 'status-overlay', kind: 'overlay', hiding: 'show-class', optimized: true, note: '状态/角色面板' },
  { id: 'report-overlay', kind: 'overlay', hiding: 'show-class', optimized: true, note: '结算面板' },
  { id: 'event-overlay', kind: 'overlay', hiding: 'show-class', optimized: true, note: '不期而遇事件' },
  { id: 'upgrade-overlay', kind: 'overlay', hiding: 'show-class', optimized: true, note: '三选一' },
  { id: 'save-warning-overlay', kind: 'overlay', hiding: 'show-class', optimized: true, note: '读档失败警告' },
  { id: 'save-warning-panel', kind: 'overlay', hiding: 'show-class', optimized: true, note: '警告内层面板（外层遮罩打开时显示）' },

  // ── 过场层：只出现一次/由动效驱动，不做关闭态 ──
  { id: 'boot-curtain', kind: 'transient', hiding: 'none', optimized: true, note: '开场黑幕' },
  { id: 'start-overlay', kind: 'transient', hiding: 'none', optimized: true, note: '开始画面' },
  { id: 'scene-curtain', kind: 'transient', hiding: 'none', optimized: true, note: '场景切换幕帘' },

  { id: 'kw-tooltip', kind: 'transient', hiding: 'none', optimized: true, note: '特殊名词解释（悬停/点按，z 走 critical）' },

  // ── 明确记录「哪些还没做」 ──
  {
    id: 'status-panel-body',
    kind: 'overlay',
    hiding: 'show-class',
    optimized: true,
    note: '状态面板内容容器（2026-12-11 已归位：src/ui/statusPanelView.ts，template + 节点缓存 + 增量 patch）'
  },
  {
    id: 'report-panel',
    kind: 'overlay',
    hiding: 'show-class',
    optimized: true,
    note: '结算内容（src/ui/reportPanelView.ts：骨架一次、行/芯片按 key 复用、1 层委托）'
  },
  {
    id: 'event-options',
    kind: 'overlay',
    hiding: 'show-class',
    optimized: true,
    note: '事件选项容器（src/ui/eventPanelView.ts：选项按 key 复用、1 层委托）'
  },
  {
    id: 'upgrade-cards',
    kind: 'overlay',
    hiding: 'show-class',
    optimized: true,
    note: '三选一卡片容器（src/ui/upgradePanelView.ts：卡片按 index 复用、1 层委托）'
  }
];

/** 按 id 取登记项（未登记返回 null）。 */
export function findSurface(id: string): UiSurface | null {
  return UI_SURFACES.find((s) => s.id === id) ?? null;
}

/** 需要纳入「关闭态管理」的 id（panel + overlay）。 */
export function managedSurfaceIds(): string[] {
  return UI_SURFACES.filter((s) => s.kind !== 'transient').map((s) => s.id);
}

/** 尚未套用统一优化的项（用于报告/测试断言）。 */
export function pendingSurfaces(): UiSurface[] {
  return UI_SURFACES.filter((s) => !s.optimized);
}
