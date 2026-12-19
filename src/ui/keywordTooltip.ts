/**
 * 特殊名词的工具提示（2026-12-12，用户要求「像杀戮尖塔一样」）。
 *
 * 卡面文案里的关键字由 `src/game/data/keywords.ts` 的 `linkKeywords()` 标成
 * `<span class="kw" data-kw="id">`，这里负责在悬停 / 键盘聚焦 / 手指点按时展开解释。
 *
 * 三条设计约束：
 * 1. **事件委托**：卡片是复用的，逐个绑定会在每次重渲染时泄漏监听器；这里只在根节点绑一次。
 * 2. **定位是纯函数**：`planTooltipPosition()` 不碰 DOM，单测直接算数，避免「靠截图猜位置」。
 * 3. **移动端可用**：点按关键字展开、点按空白处收起；触摸设备没有 hover，不能只做 mouseenter。
 */

import { P } from '../config/params';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface TooltipPlacement {
  left: number;
  top: number;
  /** 出现在锚点上方还是下方（决定箭头方向与入场动画）。 */
  side: 'above' | 'below';
}

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);

/**
 * 计算工具提示的位置：优先放在关键字上方，空间不够就翻到下方；
 * 水平方向以关键字为中心，并且**始终夹在视口内**（左右各留 edge 边距）。
 */
export function planTooltipPosition(
  anchor: Rect,
  tooltip: Size,
  viewport: Size,
  options: { gap?: number; edge?: number } = {}
): TooltipPlacement {
  const gap = options.gap ?? P.ui.tooltipGapPx;
  const edge = options.edge ?? P.ui.tooltipEdgePx;
  const spaceAbove = anchor.top;
  const spaceBelow = viewport.height - (anchor.top + anchor.height);
  const wantAbove = spaceAbove >= tooltip.height + gap || spaceAbove >= spaceBelow;
  const side: 'above' | 'below' = wantAbove ? 'above' : 'below';
  const top = side === 'above'
    ? anchor.top - tooltip.height - gap
    : anchor.top + anchor.height + gap;
  const centered = anchor.left + anchor.width / 2 - tooltip.width / 2;
  const left = clamp(centered, edge, Math.max(edge, viewport.width - tooltip.width - edge));
  return {
    left,
    top: clamp(top, edge, Math.max(edge, viewport.height - tooltip.height - edge)),
    side
  };
}

export interface KeywordTooltipHandle {
  /** 主动收起（例如面板关闭时）。 */
  hide(): void;
  /** 解绑监听器并移除节点。 */
  dispose(): void;
}

const TOOLTIP_ID = 'kw-tooltip';

interface DocLike extends Document {}

/**
 * 在 root 上绑定关键字工具提示。
 *
 * @param root 负责承载 `.kw` 的容器（面板或卡片列表都可以；对整块 body 绑定也安全）
 */
export function bindKeywordTooltip(root: HTMLElement, defs: Map<string, { name: string; detail: string }>): KeywordTooltipHandle {
  const doc: DocLike = root.ownerDocument ?? document;
  let tip: HTMLElement | null = doc.getElementById(TOOLTIP_ID);
  if (!tip) {
    tip = doc.createElement('div');
    tip.id = TOOLTIP_ID;
    tip.className = 'kw-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    doc.body.append(tip);
  }
  const el = tip;
  let current: HTMLElement | null = null;
  /** 最近一次展开的时间：用于忽略「刚弹出就被同一手势的滚动收起来」。 */
  let shownAt = 0;
  /** 触摸设备上 pointerup 已经切换过状态的时间：避免随后的 click 再切一次。 */
  let lastTouchToggleAt = 0;

  const show = (kw: HTMLElement): void => {
    const def = defs.get(kw.dataset.kw ?? '');
    if (!def) return;
    current = kw;
    el.innerHTML = '';
    const title = doc.createElement('b');
    title.className = 'kw-tooltip-name';
    title.textContent = def.name;
    const body = doc.createElement('span');
    body.className = 'kw-tooltip-detail';
    body.textContent = def.detail;
    el.append(title, body);
    el.hidden = false;
    el.dataset.side = 'below';
    shownAt = Date.now();
    // 先量尺寸再定位：提示框宽度由 CSS 决定（min/max-width），不能靠猜
    const kwRect = kw.getBoundingClientRect();
    const size: Size = { width: el.offsetWidth, height: el.offsetHeight };
    const viewport: Size = {
      width: doc.documentElement.clientWidth || 0,
      height: doc.documentElement.clientHeight || 0
    };
    const placed = planTooltipPosition(
      { left: kwRect.left, top: kwRect.top, width: kwRect.width, height: kwRect.height },
      size,
      viewport
    );
    el.style.left = `${Math.round(placed.left)}px`;
    el.style.top = `${Math.round(placed.top)}px`;
    el.dataset.side = placed.side;
    kw.classList.add('kw-active');
  };

  const hide = (): void => {
    if (current) current.classList.remove('kw-active');
    current = null;
    el.hidden = true;
  };

  const onOver = (ev: Event): void => {
    const target = (ev.target as HTMLElement | null)?.closest?.('.kw') as HTMLElement | null;
    if (target && target !== current) show(target);
  };
  const onOut = (ev: Event): void => {
    // 触摸设备：手指抬起就会触发 pointerout（真机上还会补一串兼容性鼠标事件），
    // 但玩家还没读完——收起交给「点空白处」那条路径。
    if ((ev as PointerEvent).pointerType === 'touch') return;
    if (Date.now() - lastTouchToggleAt < P.ui.tooltipTouchGraceMs) return;
    const target = (ev.target as HTMLElement | null)?.closest?.('.kw');
    const next = (ev as MouseEvent).relatedTarget as HTMLElement | null;
    // 从词条移到提示框本身不算离开（否则指针一动提示框就没了，读不完）
    if (target && next && el.contains(next)) return;
    hide();
  };
  /**
   * 点击关键字：展开解释，并且**不让这次点击继续冒泡到卡片**。
   *
   * 必须用捕获阶段：卡片是 `<button>`，它自己的委托监听挂在遮罩上（冒泡），
   * 等到 body 再 stopPropagation 就晚了——玩家会「想看点解释，结果把这张卡选了」。
   * 触摸设备没有 hover，这也是它们展开术语的唯一入口。
   */
  const onClickCapture = (ev: Event): void => {
    const target = (ev.target as HTMLElement | null)?.closest?.('.kw') as HTMLElement | null;
    if (!target) {
      if (!el.contains(ev.target as Node)) hide();
      return;
    }
    ev.stopPropagation();
    ev.preventDefault();
    if (Date.now() - lastTouchToggleAt < P.ui.tooltipToggleGuardMs) return; // 触摸的 pointerup 已经切换过了
    if (current === target) hide();
    else show(target);
  };

  /**
   * 触摸展开：很多移动浏览器/模拟环境在 `preventDefault` 之后不再派发 click，
   * 只靠 click 会让手机上「点了没反应」。pointerup 才是可靠的入口。
   */
  const onPointerUp = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'touch') return;
    const target = (ev.target as HTMLElement | null)?.closest?.('.kw') as HTMLElement | null;
    if (!target) return;
    ev.stopPropagation();
    ev.preventDefault();
    lastTouchToggleAt = Date.now();
    if (current === target) {
      // 同一次点按里 pointerover 已经把它展开了（真机上常见）——这时手指抬起不该立刻又收起
      if (Date.now() - shownAt < P.ui.tooltipToggleGuardMs) return;
      hide();
      return;
    }
    show(target);
  };
  const onFocusIn = (ev: Event): void => {
    const target = (ev.target as HTMLElement | null)?.closest?.('.kw') as HTMLElement | null;
    if (target) show(target);
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') hide();
  };

  root.addEventListener('pointerover', onOver);
  root.addEventListener('pointerup', onPointerUp, true);
  root.addEventListener('pointerout', onOut);
  root.addEventListener('click', onClickCapture, true);
  root.addEventListener('focusin', onFocusIn);
  doc.addEventListener('keydown', onKey);
  const onScroll = (): void => {
    // 手指刚点开时浏览器常会跟着触发一次滚动，这次不算「离开」
    if (Date.now() - shownAt < P.ui.tooltipScrollGraceMs) return;
    hide();
  };
  doc.addEventListener('scroll', onScroll, true);

  return {
    hide,
    dispose(): void {
      hide();
      root.removeEventListener('pointerover', onOver);
      root.removeEventListener('pointerup', onPointerUp, true);
      root.removeEventListener('pointerout', onOut);
      root.removeEventListener('click', onClickCapture, true);
      root.removeEventListener('focusin', onFocusIn);
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('scroll', onScroll, true);
      el.remove();
    }
  };
}
