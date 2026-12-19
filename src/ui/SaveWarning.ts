/**
 * 启动读档失败警告（用户需求：读档失败不得静默用空档覆盖既有进度）。
 *
 * 三个出口，语义各自独立：
 *  - 重试读取：再走一次 `loadProfileFromStorage()`，成功则关闭并进游戏；
 *  - 重新加载页面：唯一能恢复写盘的状态（页面内一旦选择继续就不再解锁）；
 *  - 继续游戏（本次不保存）：明确告知本页不再落盘，玩家自行承担进度丢失。
 *
 * 纯 DOM 模块：BootScene 只负责把回调接进来，不把菜单面板的 ID 名单扩进来。
 */
import { restartStaticAnimations } from './motion';
import { uiSfx } from './uiSound';

export interface SaveWarningHandlers {
  retry: () => void;
  giveUp: () => void;
}

interface SaveWarningElements {
  overlay: HTMLElement;
  panel: HTMLElement;
  message: HTMLElement;
  retry: HTMLButtonElement;
  reload: HTMLButtonElement;
  giveUp: HTMLButtonElement;
}

let activeHandlers: SaveWarningHandlers | null = null;
/** 警告显示前的 inert 状态，关闭时原样恢复（后台 UI 不得被永久锁死）。 */
let backgroundInert: Array<{ el: HTMLElement; inert: boolean }> = [];

/** 弹窗显示期间，开始界面与 ui-root 必须不可交互（aria-modal 的焦点约束）。 */
function setBackgroundInert(on: boolean): void {
  if (on) {
    backgroundInert = [];
    for (const id of ['start-overlay', 'ui-root']) {
      const el = document.getElementById(id);
      if (!el) continue;
      backgroundInert.push({ el, inert: el.inert });
      el.inert = true;
    }
    return;
  }
  for (const { el, inert } of backgroundInert) el.inert = inert;
  backgroundInert = [];
}

function elements(): SaveWarningElements | null {
  const overlay = document.getElementById('save-warning-overlay');
  const panel = document.getElementById('save-warning-panel');
  const message = document.getElementById('save-warning-error');
  const retry = document.getElementById('save-warning-retry');
  const reload = document.getElementById('save-warning-reload');
  const giveUp = document.getElementById('save-warning-continue');
  if (!overlay || !panel || !message || !retry || !reload || !giveUp) return null;
  return {
    overlay,
    panel,
    message,
    retry: retry as HTMLButtonElement,
    reload: reload as HTMLButtonElement,
    giveUp: giveUp as HTMLButtonElement
  };
}

/**
 * 覆盖层的 `.show` 与面板自身的 `hidden` 必须由同一处切换。
 * 关闭态不是装饰：GameScene 用 `.ui-panel:not(.is-closed)` 判断「是否已有 DOM 面板打开」，
 * （2026-12-11 起关闭态是 `is-closed` 类而非 `hidden` 属性——见 panelVisibility.ts）
 * 关闭的警告若漏带 hidden，就会永久占住那一位，状态面板再也开不出来。
 */
function setShown(els: SaveWarningElements, shown: boolean): void {
  if (shown) {
    els.overlay.classList.add('show');
    // 面板自身的入场动画写在样式表里，祖先 display 开关不会让它重播
    restartStaticAnimations(els.panel);
  } else {
    els.overlay.classList.remove('show');
  }
  els.panel.hidden = !shown;
}

/** 重试在飞时三个出口都禁用，避免连点触发多轮读库。 */
function render(els: SaveWarningElements, error: Error | null, retrying: boolean): void {
  const idle = activeHandlers !== null && !retrying;
  els.retry.disabled = !idle;
  els.reload.disabled = !idle;
  els.giveUp.disabled = !idle;
  if (retrying) els.message.textContent = '正在重新读取存档…';
  else els.message.textContent = error ? `错误：${error.message}` : '';
}

export const saveWarning = {
  /** 显示警告；返回 false 表示页面缺警告 DOM，调用方必须自行走「本次不保存」兜底。 */
  show(next: SaveWarningHandlers, error: Error): boolean {
    const els = elements();
    if (!els) return false;
    const wasHidden = !els.overlay.classList.contains('show');
    activeHandlers = next;
    setShown(els, true);
    render(els, error, false);
    if (wasHidden) {
      setBackgroundInert(true);
      uiSfx('alert');
      els.retry.focus();
    }
    return true;
  },

  /** 重试结果回来：成功则关面板；仍是失败则更新错误行、放开按钮。 */
  settle(error: Error | null): void {
    const els = elements();
    if (!els) return;
    if (!error) {
      saveWarning.close();
      return;
    }
    render(els, error, false);
    els.retry.focus();
  },

  close(): void {
    const els = elements();
    activeHandlers = null;
    setBackgroundInert(false);
    if (!els) return;
    setShown(els, false);
    els.message.textContent = '';
  }
};

/** 事件只绑一次；本模块由 main.ts 侧的 BootScene 导入，DOM 必然已解析。 */
function wire(): void {
  const els = elements();
  if (!els) return;

  els.retry.addEventListener('click', () => {
    const active = activeHandlers;
    if (!active) return;
    render(els, null, true);
    active.retry();
  });

  // 与 Menu.ts 的「重载」先例一致：整页刷新是唯一可靠的恢复路径
  els.reload.addEventListener('click', () => window.location.reload());

  els.giveUp.addEventListener('click', () => {
    const active = activeHandlers;
    if (!active) return;
    saveWarning.close();
    active.giveUp();
  });
}

wire();