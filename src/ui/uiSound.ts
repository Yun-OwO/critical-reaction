/**
 * 全局 UI 音效层
 *
 * 问题（用户 m04687）：「UI 操作当前没有音效，音效覆盖面仍不全」。
 * 现状是每个按钮的处理函数里手写 `uiSfx('...')`——只要新增一个按钮忘了写，
 * 那条交互就永久静音，而且没有任何机制能发现漏了。
 *
 * 做法：在 document 上做一次事件委托，凡是被判定为「可交互元素」的都自动发声；
 * 具体交互（升级成功/失败、确认、取消）仍可用 `data-sfx` 覆盖默认键。
 *
 * 两条设计红线：
 *  1. **不能重复发声**。老的 handler 里已经有 `uiSfx(...)`，委托层必须让路：
 *     用 45ms 的去重窗口——同一次点击里先响的那个说了算。
 *  2. **默认键必须"轻"**。UI 点击音是背景性反馈，不是战斗打击音：
 *     音量压在 0.30 左右，不能盖过战斗与音乐。
 */

/** 与 AudioDirector 的最小契约（避免把 Phaser 类型带进这个纯 DOM 模块）。 */
export interface UiSoundSink {
  play(options: { event: string; volume: number; local: boolean }): unknown;
  /**
   * 手势解锁（可选）。移动端 WebView 的 AudioContext 只在真实手势里才能
   * resume；mountMenuUi 构造时的 unlock 发生在页面加载、没有手势上下文，
   * 之后如果不补一次，整轮 UI 音效都是静音（用户 2026-11-20「移动设备仍未听见音效」）。
   */
  unlock?(): void;
}

const CLICK_MIN_GAP_MS = 45;
const HOVER_VOLUME = 0.12;
const DEFAULT_VOLUME = 0.34;

let sink: UiSoundSink | null = null;
let lastAt = -Infinity;
let lastKey = '';
let attached = false;

/** 由 mountMenuUi 注入（与战斗音共用同一个 AudioDirector）。 */
export function setUiSoundSink(next: UiSoundSink | null): void {
  sink = next;
}

/** UI 音效入口。所有面板代码共用一个函数，便于统一音量与去重。 */
export function uiSfx(key: string, volume = DEFAULT_VOLUME): void {
  if (!sink) return;
  const now = nowMs();
  if (now - lastAt < CLICK_MIN_GAP_MS) return;
  lastAt = now;
  lastKey = key;
  sink.play({ event: key, volume, local: true });
}

/** 测试用：读取最近一次播放（不触发声音）。 */
export function lastUiSfx(): { key: string; at: number } {
  return { key: lastKey, at: lastAt };
}

/** 测试用：重置去重窗口与 sink。 */
export function resetUiSfxState(): void {
  lastAt = -Infinity;
  lastKey = '';
  sink = null;
  attached = false;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** 可交互元素的判定：显式标记优先，其次是"长得像按钮"的语义/类名。 */
const INTERACTIVE_SELECTOR = [
  '[data-sfx]',
  'button',
  '[role="button"]',
  '.ui-button',
  '.relic-card',
  '.setting-row',
  '.inv-slot',
  '.inv-cell',
  '.gear-slot',
  '.upgrade-card',
  '.dye-node',
  '.dye-slot',
  '.relic-upgrade',
  '.setting-value',
  '.ui-tabs .ui-button'
].join(',');

/** 明确不发声的元素：拖拽把手、纯展示行、被禁用的控件。 */
function isSilent(el: HTMLElement): boolean {
  if (el.hasAttribute('data-sfx-silent')) return true;
  if (el.closest('[data-sfx-silent]')) return true;
  if (el.matches(':disabled, [aria-disabled="true"]')) return true;
  if (el.classList.contains('disabled') || el.classList.contains('is-empty')) return true;
  // 空物品格/占位槽不是可交互目标（它们只是背景框）
  if (el.classList.contains('inv-cell') && !el.dataset.item) return true;
  if (el.classList.contains('inv-slot') && el.classList.contains('is-empty')) return true;
  return false;
}

/**
 * 默认音色分类：一次点击应该"像什么"。
 * 没有 data-sfx 时按元素的语义/类名推断，保证新增按钮天然有声。
 */
export function classifyUiTarget(el: HTMLElement): { key: string; volume: number } | null {
  const explicit = el.dataset.sfx;
  if (explicit) return { key: explicit, volume: DEFAULT_VOLUME };
  if (el.hasAttribute('data-tab')) return { key: 'toggle', volume: DEFAULT_VOLUME };
  if (el.classList.contains('setting-row') || el.classList.contains('setting-value')) return { key: 'toggle', volume: DEFAULT_VOLUME };
  if (el.classList.contains('dye-node')) return { key: 'toggle', volume: DEFAULT_VOLUME };
  if (el.classList.contains('dye-slot')) return { key: 'toggle', volume: DEFAULT_VOLUME };
  if (el.classList.contains('relic-upgrade')) return { key: 'click', volume: DEFAULT_VOLUME };
  if (el.classList.contains('upgrade-card')) return { key: 'click', volume: DEFAULT_VOLUME };
  if (el.classList.contains('relic-card')) return { key: 'click', volume: DEFAULT_VOLUME };
  if (el.classList.contains('ui-button')) return { key: 'click', volume: DEFAULT_VOLUME };
  if (el.tagName === 'BUTTON') return { key: 'click', volume: DEFAULT_VOLUME };
  return null;
}

function resolveTarget(start: EventTarget | null): HTMLElement | null {
  if (!(start instanceof Element)) return null;
  const el = start.closest<HTMLElement>(INTERACTIVE_SELECTOR);
  return el;
}

/**
 * 挂载全局委托。重复调用安全（只挂一次）。
 * 用 `pointerdown` 而不是 `click`：按下即反馈，和主机/手游的按键手感一致；
 * 同时避开"长按拖拽结束后才 click"的延迟。
 */
export function attachUiSoundLayer(): void {
  if (attached || typeof document === 'undefined') return;
  attached = true;

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!sink) return;
      // 每次按下都补一次解锁：已解锁时是 no-op，未解锁时这是唯一的手势机会。
      sink.unlock?.();
      const el = resolveTarget(event.target);
      if (!el || isSilent(el)) return;
      const tone = classifyUiTarget(el);
      if (!tone) return;
      uiSfx(tone.key, tone.volume);
    },
    { passive: true, capture: true }
  );

  // 悬停：仅桌面指针有效，音量压到"几乎只是确认有东西"。
  // 用 pointerover + 每个元素只响一次的弱节流，避免扫过列表时连成噪声。
  let hovered: HTMLElement | null = null;
  document.addEventListener(
    'pointerover',
    (event) => {
      if (!sink) return;
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const el = resolveTarget(event.target);
      if (!el || el === hovered || isSilent(el)) return;
      hovered = el;
      const tone = classifyUiTarget(el);
      if (!tone) return;
      uiSfx('click', HOVER_VOLUME);
    },
    { passive: true }
  );

  // 离开元素后清空记录，下次再进入才重新响
  document.addEventListener(
    'pointerout',
    (event) => {
      const el = resolveTarget(event.target);
      if (el && el === hovered) hovered = null;
    },
    { passive: true }
  );

  // 关掉浏览器默认的"按钮按下即选中文本"，这是网页感最重的一处
  document.addEventListener('pointerdown', (event) => {
    const el = resolveTarget(event.target);
    if (!el) return;
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
      event.preventDefault();
    }
  }, { passive: false, capture: true });
}