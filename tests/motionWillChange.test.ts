import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { playIn, playOut, playPress, restartAnimation } from '../src/ui/motion';

/**
 * `will-change` 的临时提升策略。
 *
 * 目标不是「给动画元素加上 will-change」，而是**加得及时、撤得干净**：
 *  - 加：动画开始前就提升，浏览器才会在首帧前建好合成层（首帧现场提层就是卡顿来源）；
 *  - 撤：动画结束或超时后撤销——常驻 will-change 会让面板/遮罩永久钉在合成层上，
 *    十几个叠起来白占显存，真机反而更卡。
 */

interface FakeEl {
  style: { willChange: string; animation: string; animationDelay?: string; removeProperty(name: string): void };
  offsetWidth: number;
  listeners: Map<string, Set<(ev: unknown) => void>>;
  classList: { add(...n: string[]): void; remove(...n: string[]): void; contains(n: string): boolean };
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  removeEventListener(type: string, fn: (ev: unknown) => void): void;
  dispatch(type: string): void;
}

function fakeEl(): FakeEl {
  const classes = new Set<string>();
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
  return {
    style: {
      willChange: '',
      animation: '',
      removeProperty(name: string) {
        if (name === 'animation-delay') delete (this as { animationDelay?: string }).animationDelay;
        if (name === 'will-change') this.willChange = '';
      }
    },
    offsetWidth: 1,
    listeners,
    classList: {
      add: (...n) => n.forEach((x) => classes.add(x)),
      remove: (...n) => n.forEach((x) => classes.delete(x)),
      contains: (n) => classes.has(n)
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    dispatch: (type) => {
      for (const fn of listeners.get(type) ?? []) fn({ target: null });
    }
  };
}

/** 让 animationend 的 target 判定成立（motion 里会比对 ev.target === el）。 */
function dispatchOn(el: FakeEl, type: string): void {
  for (const fn of el.listeners.get(type) ?? []) fn({ target: el });
}

describe('动画期间的 will-change 提升', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('playIn：开始前提升，animationend 后撤销', () => {
    const el = fakeEl();
    playIn(el as unknown as HTMLElement, 'rise');
    expect(el.style.willChange).toBe('opacity, transform');
    dispatchOn(el, 'animationend');
    expect(el.style.willChange).toBe('');
  });

  it('playIn：没有 animationend 时靠超时兜底撤销（元素被藏起来时动画不会结束）', () => {
    const el = fakeEl();
    playIn(el as unknown as HTMLElement, 'pop');
    expect(el.style.willChange).toBe('opacity, transform');
    vi.advanceTimersByTime(260 + 200);
    expect(el.style.willChange).toBe('');
  });

  it('playIn 带 stagger：兜底时长把延迟算进去，不会在动画还没开始就撤销', () => {
    const el = fakeEl();
    playIn(el as unknown as HTMLElement, 'pop', 300);
    vi.advanceTimersByTime(260 + 50); // 延迟 300 + 动画 260 还没跑完
    expect(el.style.willChange).toBe('opacity, transform');
    vi.advanceTimersByTime(400);
    expect(el.style.willChange).toBe('');
  });

  it('playOut：提升后等动画结束再撤，Promise 也在这时 resolve', async () => {
    const el = fakeEl();
    const done = playOut(el as unknown as HTMLElement, 'rise');
    expect(el.style.willChange).toBe('opacity, transform');
    dispatchOn(el, 'animationend');
    await done;
    expect(el.style.willChange).toBe('');
  });

  it('restartAnimation：静态 CSS 动画也会提升，页面级时长后撤销', () => {
    const el = fakeEl();
    restartAnimation(el as unknown as HTMLElement);
    expect(el.style.willChange).toBe('opacity, transform');
    vi.advanceTimersByTime(420 + 200);
    expect(el.style.willChange).toBe('');
  });

  it('playPress：短脉冲也会提升，并在按压结束后撤销', () => {
    const el = fakeEl();
    playPress(el as unknown as HTMLElement);
    expect(el.style.willChange).toBe('opacity, transform');
    vi.advanceTimersByTime(120 + 200);
    expect(el.style.willChange).toBe('');
  });

  it('不覆盖调用方自己写的 will-change', () => {
    const el = fakeEl();
    el.style.willChange = 'filter';
    playIn(el as unknown as HTMLElement, 'fade');
    dispatchOn(el, 'animationend');
    expect(el.style.willChange).toBe('filter');
  });
});
