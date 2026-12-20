import { describe, expect, it, vi } from 'vitest';
import { prewarmUiAnimations } from '../src/ui/prewarm';

/** 关闭态 = `hidden` 初态 或 接管后的 is-closed（见 panelVisibility.ts）。 */
const isClosed = (el: FakeEl): boolean => el.hasAttribute('hidden') || el.classes.has('is-closed');

/**
 * 预热逻辑的单测。
 *
 * 真实浏览器里「动画有没有真的跑」只能靠 animationstart 事件采样验证（见
 * docs 记录与浏览器实测），这里锁的是**状态机**：每个容器都要被显示出来、
 * 逐个重启动画、然后精确复原——复原错了会让面板在启动屏就漏出来，或永久打不开。
 */

interface FakeEl {
  id: string;
  attrs: Set<string>;
  classes: Set<string>;
  style: { pointerEvents: string };
  offsetWidth: number;
  hasAttribute(name: string): boolean;
  removeAttribute(name: string): void;
  setAttribute(name: string, v: string): void;
  classList: {
    add(n: string): void;
    remove(n: string): void;
    toggle(n: string, force?: boolean): boolean;
    contains(n: string): boolean;
  };
  querySelectorAll(): never[];
}

function fakeEl(id: string, opts: { hidden?: boolean; show?: boolean } = {}): FakeEl {
  const attrs = new Set<string>(opts.hidden ? ['hidden'] : []);
  const classes = new Set<string>(opts.show ? ['show'] : []);
  return {
    id,
    attrs,
    classes,
    style: { pointerEvents: '' },
    offsetWidth: 1,
    hasAttribute: (n) => attrs.has(n),
    removeAttribute: (n) => attrs.delete(n),
    setAttribute: (n) => attrs.add(n),
    classList: {
      add: (n) => classes.add(n),
      remove: (n) => classes.delete(n),
      contains: (n) => classes.has(n),
      toggle: (n, force) => {
        const next = force ?? !classes.has(n);
        if (next) classes.add(n);
        else classes.delete(n);
        return next;
      }
    },
    querySelectorAll: () => []
  };
}

function fakeDoc(elements: Record<string, FakeEl>, opts: { hidden?: boolean; reduced?: boolean } = {}): Document {
  const win = {
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
    matchMedia: () => ({ matches: Boolean(opts.reduced) })
  };
  return {
    visibilityState: opts.hidden ? 'hidden' : 'visible',
    defaultView: win,
    getElementById: (id: string) => (elements[id] ?? null),
    querySelector: () => null
  } as unknown as Document;
}

describe('HTML UI 动画预热', () => {
  it('每个容器都被显示 → 逐个重启 → 精确复原', async () => {
    const els: Record<string, FakeEl> = {
      'settings-panel': fakeEl('settings-panel', { hidden: true }),
      'dye-panel': fakeEl('dye-panel', { hidden: true }),
      'upgrade-overlay': fakeEl('upgrade-overlay'),
      'status-overlay': fakeEl('status-overlay')
    };
    const doc = fakeDoc(els);
    const stats = await prewarmUiAnimations({ doc, gapFrames: 0, settleMs: 0 });

    expect(stats.skipped).toBeNull();
    expect(stats.containers).toBe(4);
    // 桩里没有 getComputedStyle：restartStaticAnimations 退化成「只重启 root」，每个容器计 1
    expect(stats.elements).toBe(4);

    // 复原：面板回到关闭态（is-closed），遮罩不带 show
    expect(isClosed(els['settings-panel'])).toBe(true);
    expect(isClosed(els['dye-panel'])).toBe(true);
    expect(els['upgrade-overlay'].classes.has('show')).toBe(false);
    expect(els['status-overlay'].classes.has('show')).toBe(false);
    // pointer-events 还原
    for (const el of Object.values(els)) expect(el.style.pointerEvents).toBe('');
  });

  it('预热期间元素必须真的显示出来（不能靠 display:none 藏）', async () => {
    const panel = fakeEl('settings-panel', { hidden: true });
    const overlay = fakeEl('status-overlay');
    const seen: Array<{ id: string; visible: boolean }> = [];
    const doc = fakeDoc({ 'settings-panel': panel, 'status-overlay': overlay });
    // 在动画重启那一刻记录可见性：这就是「浏览器会不会真的跑动画」的判据
    const original = panel.removeAttribute.bind(panel);
    panel.removeAttribute = (n: string) => {
      original(n);
      // 只关心「变成可见」那一步：接管后接着还会摘 aria-hidden/inert
      if (n === 'hidden') seen.push({ id: panel.id, visible: !panel.hasAttribute('hidden') && !panel.classes.has('is-closed') });
    };
    await prewarmUiAnimations({ doc, gapFrames: 0, settleMs: 0 });
    expect(seen).toEqual([{ id: 'settings-panel', visible: true }]);
    expect(overlay.classes.has('show')).toBe(false); // 复原
  });

  it('后台标签页跳过（rAF 被暂停，动画不会推进）', async () => {
    const stats = await prewarmUiAnimations({
      doc: fakeDoc({ 'settings-panel': fakeEl('settings-panel', { hidden: true }) }, { hidden: true }),
      gapFrames: 0,
      settleMs: 0
    });
    expect(stats.skipped).toBe('document-hidden');
    expect(stats.containers).toBe(0);
  });

  it('减少动态效果时跳过（CSS 里动画已关，预热无收益）', async () => {
    const stats = await prewarmUiAnimations({
      doc: fakeDoc({ 'settings-panel': fakeEl('settings-panel', { hidden: true }) }, { reduced: true }),
      gapFrames: 0,
      settleMs: 0
    });
    expect(stats.skipped).toBe('reduced-motion');
  });

  it('没有 DOM 时安全返回，不抛错', async () => {
    const stats = await prewarmUiAnimations({ doc: {} as Document, gapFrames: 0, settleMs: 0 });
    expect(stats.skipped).toBe('no-dom');
  });

  it('存档警告的内层面板也要预热并复原', async () => {
    const inner = fakeEl('save-warning-panel', { hidden: true });
    const doc = fakeDoc({ 'save-warning-overlay': fakeEl('save-warning-overlay'), 'save-warning-panel': inner });
    const stats = await prewarmUiAnimations({ doc, gapFrames: 0, settleMs: 0 });
    expect(stats.containers).toBe(1);
    expect(isClosed(inner)).toBe(true); // 复原
  });
});

/**
 * 补热（第二轮光栅化预热）：基于 2026-12-10 的实测结论——
 * ①必须把容器**移到视口外**（被黑幕盖着不算绘制：实测首开仍 67~83ms）；
 * ②必须等大厅就绪后再补；③补热期间**不要**挂起渲染门控
 * （挂起会让画布全速渲染，把刚画好的瓦片挤掉：实测首开 183~217ms 而不是 17ms）。
 */
describe('补热（视口外光栅化预热）', () => {
  async function waitForPaint(doc: Document) {
    const win = doc.defaultView as unknown as { __uiPrewarmPaint?: { done: boolean; warmed: number } };
    await vi.waitFor(() => expect(win.__uiPrewarmPaint?.done).toBe(true));
    return win.__uiPrewarmPaint;
  }

  it('把容器挪到视口外显示几帧，然后精确复原', async () => {
    const els: Record<string, FakeEl> = { 'gear-panel': fakeEl('gear-panel', { hidden: true }) };
    const el = els['gear-panel'];
    const seen: Array<string | undefined> = [];
    const doc = fakeDoc(els);
    const win = doc.defaultView!;
    const frame = win.requestAnimationFrame.bind(win);
    win.requestAnimationFrame = cb => frame(time => {
      seen.push((el.style as { left?: string }).left);
      cb(time);
    });
    await prewarmUiAnimations({
      doc,
      paintPassSettleMs: 0,
      paintPassPollMs: 0,
      whenReady: () => true,
      paintPass: true,
      paintPassTargets: ['gear-panel'],
      paintPassFrames: 2
    });
    const stats = await waitForPaint(doc);
    expect(seen).toContain('100vw');
    expect((el.style as { left?: string }).left).toBe('');
    expect(isClosed(el)).toBe(true);
    expect(stats?.warmed).toBe(1);
  });

  it('补热不挂起渲染门控（实测挂起会把瓦片挤掉）', async () => {
    const beginGate = vi.fn();
    const els: Record<string, FakeEl> = { 'gear-panel': fakeEl('gear-panel', { hidden: true }) };
    const doc = fakeDoc(els);
    await prewarmUiAnimations({
      doc,
      paintPassSettleMs: 0,
      paintPassPollMs: 0,
      whenReady: () => true,
      paintPass: true,
      paintPassTargets: ['gear-panel'],
      paintPassFrames: 1,
      beginGate,
      endGate: vi.fn()
    });
    await waitForPaint(doc);
    // 第一轮预热会调 beginGate 一次；补热默认不再调（paintPassGate=false）
    expect(beginGate).toHaveBeenCalledTimes(1);
  });
});
