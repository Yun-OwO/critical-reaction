import { UI_SURFACES } from './uiRegistry';

/**
 * 面板「关闭态」的可见性管理。
 *
 * ## 为什么不用 `hidden`（display:none）
 *
 * 2026-12-11 实测：任何 HTML 面板**第一次打开**都会掉一帧 183~233ms
 * （1600×900 / SwiftShader / 无预热）：
 *
 * ```
 * 设置 216ms   染色 200ms   遗物 233ms   武器 183ms   装备 200ms
 * ```
 *
 * 拆开看（同一面板）：
 * - 让它**已经有布局**、只切可见性 → 33ms；
 * - 冷开（display:none → 显示） → 200ms。
 *
 * 也就是说开销的大头是**首次布局**：`hidden` 会把整棵子树踢出布局树，
 * 打开时浏览器要对着 40~200 个节点从头算一遍样式与布局。
 * 换成 `visibility:hidden` 后布局一直有效，打开只花绘制部分（≈33ms，第二帧起就没了）。
 *
 * ## 具体做法
 *
 * 关闭态 = `is-closed` 类：
 *   - CSS：`visibility:hidden; pointer-events:none`（保留布局，不参与绘制与命中）；
 *   - 语义：`aria-hidden="true"` + `inert`（读屏/键盘不会进到隐藏面板）；
 *   - 初次进入页面时仍用 `hidden` 属性（避免 JS 起来前面板闪一下），
 *     `adoptLayoutHiding()` 在 `mountMenuUi` 里把 `hidden` 换成 `is-closed`。
 *
 * 注意：`renderGate` 依赖这些状态判断「面板是否盖住画面」，它认的是同一个谓词
 * （`isClosed`），所以切换隐藏方式不会让主循环的睡眠判定失准。
 */

export const CLOSED_CLASS = 'is-closed';

/** 关闭态谓词：`is-closed` 类或（尚未 adopt 的）`hidden` 属性。 */
export function isClosed(el: HTMLElement | null | undefined): boolean {
  if (!el) return true;
  return el.classList.contains(CLOSED_CLASS) || el.hasAttribute('hidden');
}

/** 设置关闭/打开：同步类、aria-hidden、inert 与 hidden 属性。 */
export function setClosed(el: HTMLElement, closed: boolean): void {
  el.classList.toggle(CLOSED_CLASS, closed);
  // `hidden` 只用于「JS 尚未接管」的初态；一旦走到这里就交给 is-closed，
  // 否则 display:none 会让布局失效，本模块的意义就没了。开/关两个方向都要摘。
  el.removeAttribute('hidden');
  if (closed) {
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('inert', '');
  } else {
    el.removeAttribute('aria-hidden');
    el.removeAttribute('inert');
  }
}

/** 面板/遮罩选择器：与 renderGate 的 PANEL_IDS / OVERLAY_IDS 对齐。 */
/** 由登记表驱动：只把 `hiding: 'class'` 的面板从 hidden 初态迁到 is-closed。 */
const ADOPT_SELECTOR = UI_SURFACES.filter((s) => s.hiding === 'class')
  .map((s) => `#${s.id}`)
  .join(',');

/**
 * 把「hidden 初态」换成「is-closed 关闭态」，并让浏览器算一次布局。
 *
 * 做完之后所有面板都留在布局树里（只是不可见），首次打开不再付首次布局的代价。
 */
export function adoptLayoutHiding(doc: Document): number {
  const nodes = Array.from(doc.querySelectorAll<HTMLElement>(ADOPT_SELECTOR));
  for (const el of nodes) {
    const wasHidden = el.hasAttribute('hidden');
    el.removeAttribute('hidden');
    el.classList.add(CLOSED_CLASS);
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('inert', '');
    // 已经显示着的（理论上不该有）保持原样
    if (!wasHidden && el.classList.contains('show')) {
      el.classList.remove(CLOSED_CLASS);
      el.removeAttribute('aria-hidden');
      el.removeAttribute('inert');
    }
  }
  return nodes.length;
}
