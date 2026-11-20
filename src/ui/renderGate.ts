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

/** 大厅面板：靠 `hidden` 属性开关。 */
const PANEL_IDS = ['settings-panel', 'dye-panel', 'relic-panel', 'weapon-panel', 'gear-panel'] as const;

/** 局内遮罩：靠 `.show` 类开关。 */
const OVERLAY_IDS = ['upgrade-overlay', 'event-overlay', 'report-overlay', 'status-overlay'] as const;

let game: Phaser.Game | null = null;
let sleptByGate = false;
let observer: MutationObserver | null = null;

function isOpen(el: HTMLElement): boolean {
  if ((PANEL_IDS as readonly string[]).includes(el.id)) return !el.hasAttribute('hidden');
  if ((OVERLAY_IDS as readonly string[]).includes(el.id)) return el.classList.contains('show');
  return false;
}

function anyOpen(): boolean {
  for (const id of [...PANEL_IDS, ...OVERLAY_IDS]) {
    const el = document.getElementById(id);
    if (el && isOpen(el)) return true;
  }
  return false;
}

function sync(): void {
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
    observer.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });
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
