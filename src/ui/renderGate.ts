import { isClosed } from './panelVisibility';

/**
 * 全屏 DOM 面板期间的渲染门控（用户 m04367「UI 的弹出动画非常卡顿」）。
 *
 * ## 问题
 * 大厅/局内的全屏面板是纯 DOM 的，但 Phaser 仍在每帧重绘整个世界：
 * 那块工作量被面板完全遮住，玩家一点也看不到，却和面板的 CSS 过渡抢同一帧预算。
 * 实测（1280×720、SwiftShader、开设置面板 1.9s 窗口）：
 *   - 游戏循环照常跑：**5 帧 / 1.9s（≈196ms 一帧）**
 *   - 把循环 sleep 掉、只留 DOM 动画：**84 帧 / 1.5s（16.7ms，稳 60fps）**
 * 脚本/布局/样式耗时合计只有 0.05s —— 卡顿全部来自「没被看见的那次重绘」。
 *
 * ## 做法
 * 不删任何动画，只在「全屏层盖住画面」这段时间把 Phaser 的 RAF 停掉：
 * 面板全部可见 → `game.loop.sleep()`；收起 → `game.loop.wake()`。
 * 交互（选中、装备、升级、返回）全在 DOM 里，不依赖游戏循环。
 *
 * 用 MutationObserver 统一看门（面板切 `hidden`、遮罩切 `show`），
 * 而不是在每个开关函数里手写 sleep/wake —— 后者迟早漏一条路径。
 *
 * ## 边界
 * - 只认「整屏盖住」的层；局内 HUD 之类的小浮层不在列表里。
 * - 收起时等退场动画真正结束（`hidden` / 去掉 `show`）才唤醒，
 *   否则退场那 180ms 又会被重绘拖慢。
 * - 页面重新可见时兜底唤醒，避免标签页切回来时停在睡死状态。
 */

/**
 * 大厅面板：靠 `hidden` 属性开关。
 *
 * 顺序即「万一面板同时打开先关哪个」（正常流程互斥，只作兜底）；
 * `Menu.ts` 的 Esc 处理与 `showPanel` 都复用这一份，不再各写一份字面量数组。
 */
export const PANEL_IDS = ['settings-panel', 'dye-panel', 'relic-panel', 'weapon-panel', 'gear-panel'] as const;

export type PanelId = (typeof PANEL_IDS)[number];

/** 局内遮罩：靠 `.show` 类开关。 */
const OVERLAY_IDS = ['upgrade-overlay', 'event-overlay', 'report-overlay', 'status-overlay'] as const;

let game: Phaser.Game | null = null;
let sleptByGate = false;
/**
 * 预热期间挂起门控。
 *
 * 预热要**真实走一遍打开流程**（showPanel 会摘 `hidden`、遮罩会加 `show`），
 * 门控看到这些变化就会把主循环 sleep 掉——而预热发生在启动预载期间，
 * 循环一睡，BootScene 的进度条就冻住了。门控挂起期间只跳过 sleep/wake 判定，
 * 不改变任何面板状态。
 */
let suppressed = false;
let observer: MutationObserver | null = null;

/**
 * 大厅面板的「开放」谓词：可见且不在退场动画中。
 *
 * `is-exiting` 也算「已关」：退场动画一开始就唤醒循环，
 * 那一帧的整世界重建被仍在屏幕上淡出的面板盖住（用户 m07910「祝福关闭时卡一下」）。
 * 非 `PANEL_IDS` 节点一律视为未开放（`Menu.ts` 的 Esc 路径另有缺失节点判空）。
 */
export function isPanelOpen(el: HTMLElement): boolean {
  // 关闭态可能是 `hidden`（初态）或 `is-closed`（接管后，visibility 隐藏但保留布局）
  return (PANEL_IDS as readonly string[]).includes(el.id)
    && !isClosed(el)
    && !el.classList.contains('is-exiting');
}

function isOpen(el: HTMLElement): boolean {
  const c = el.classList;
  if ((OVERLAY_IDS as readonly string[]).includes(el.id)) {
    // 两种退场类都算已关：`fade-out` 是旧写法，`cr-out-fade` 是 playOut 加的类。
    // 状态面板用后者，若只认 fade-out，关闭后 show 还在的 300ms 里主循环继续睡、输入被吞。
    return c.contains('show') && !c.contains('fade-out') && !c.contains('cr-out-fade');
  }
  return isPanelOpen(el);
}

function anyOpen(): boolean {
  for (const id of [...PANEL_IDS, ...OVERLAY_IDS]) {
    const el = document.getElementById(id);
    if (el && isOpen(el)) return true;
  }
  return false;
}

/** 预热/诊断用：挂起门控（true）或恢复（false）。恢复时立刻按当前状态同步一次。 */
export function suppressRenderGate(value: boolean): void {
  suppressed = value;
  if (!value) sync();
}

function sync(): void {
  if (suppressed) return;
  const g = game;
  if (!g || !g.loop) return;
  const open = anyOpen();
  if (open && !sleptByGate) {
    sleptByGate = true;
    g.loop.sleep();
  } else if (!open && sleptByGate) {
    sleptByGate = false;
    g.loop.wake();
  }
}

/** 绑定一次即可（main.ts 建好 game 后调用）。重复调用是无害的。 */
export function attachRenderGate(instance: Phaser.Game): void {
  game = instance;
  if (observer) return;
  observer = new MutationObserver(() => sync());
  const targets = [...PANEL_IDS, ...OVERLAY_IDS]
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => Boolean(el));
  for (const el of targets) {
    observer.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'aria-hidden'] });
  }
  // 页面切回来时兜底：面板已经关了但循环还在睡（例如后台期间事件被合并掉）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sleptByGate && !anyOpen()) {
      sleptByGate = false;
      game?.loop.wake();
    }
  });
  window.addEventListener('pagehide', () => {
    if (sleptByGate) {
      sleptByGate = false;
      game?.loop.wake();
    }
  });
}

/** 供场景销毁时兜底唤醒（正常路径由 observer 负责）。 */
export function releaseRenderGate(): void {
  if (!sleptByGate) return;
  sleptByGate = false;
  game?.loop.wake();
}

/**
 * 同步睡掉游戏循环（面板即将显示的调用方在改 DOM **之前**调）。
 *
 * MutationObserver 的回调是微任务，理论上赶在下一帧绘制前执行，但实测不够：
 * 局内状态面板打开时，那一帧仍会跑完一次整世界 WebGL 提交 + 画布回读
 * （SwiftShader 下 300ms），正好压在 CSS 入场动画的起始帧上。
 * 显式前置 sleep 后同一场景从 300ms 降到 33ms（1280×720 软件渲染实测）。
 *
 * 幂等：已经睡了就什么都不做；唤醒仍只由 observer / releaseRenderGate 负责，
 * 这样「先睡后开」不会和「关了才醒」的逻辑打架。
 */
export function sleepRenderGate(): void {
  const g = game;
  if (!g || !g.loop || sleptByGate) return;
  sleptByGate = true;
  g.loop.sleep();
}
