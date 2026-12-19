/**
 * 渲染门控退场判定（#88 Minor1、账本 #91）。
 *
 * `playOut(el, 'fade')` 加的是 `cr-out-fade`，而门控原来只认旧写法 `fade-out`：
 * 状态面板关闭后 `show` 还在的 300ms 里，门控仍判「打开」，主循环继续睡、
 * 遮罩继续吃输入。这里行为断言：`show` 是打开，两种退场类任一存在都算已关。
 *
 * #91 补：打开路径若不清掉上一轮残留的 `cr-out-fade`，`show + cr-out-fade`
 * 会一直判「已关」，遮罩期间主循环反倒不休眠 —— 这里覆盖 `clearMotion` 的效果。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clearMotion } from '../src/ui/motion';
import { attachRenderGate, releaseRenderGate } from '../src/ui/renderGate';

class FakeMutationObserver {
  static last: FakeMutationObserver | null = null;
  constructor(private readonly callback: () => void) {
    FakeMutationObserver.last = this;
  }
  observe(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
  sync(): void {
    this.callback();
  }
}

const g = globalThis as unknown as Record<string, unknown>;
const doc = document as unknown as Record<string, unknown>;
/** 保存原实现，用赋值恢复（delete 会把 jsdom 的原生构造器一起抹掉）。 */
const originalMutationObserver = g.MutationObserver;
const originalGetById = doc.getElementById;
let observer: FakeMutationObserver | null = null;

/** 用最小 overlay 桩替换 document.getElementById，只认状态遮罩。 */
function installOverlay(classes: Set<string>): Record<string, unknown> {
  const overlay = {
    id: 'status-overlay',
    offsetWidth: 0,
    classList: {
      add: (...cs: string[]) => { for (const c of cs) classes.add(c); },
      remove: (...cs: string[]) => { for (const c of cs) classes.delete(c); },
      contains: (c: string) => classes.has(c)
    }
  };
  doc.getElementById = (id: string) => (id === 'status-overlay' ? overlay : null);
  return overlay;
}

describe('renderGate 退场判定', () => {
  beforeAll(() => {
    g.MutationObserver = FakeMutationObserver;
  });

  afterAll(() => {
    observer?.disconnect();
    g.MutationObserver = originalMutationObserver;
    doc.getElementById = originalGetById;
    releaseRenderGate();
  });

  it('show 视为打开；fade-out / cr-out-fade 任一存在都视为已关', () => {
    const classes = new Set(['show']);
    installOverlay(classes);
    const game = { loop: { sleep: vi.fn(), wake: vi.fn() } };

    try {
      attachRenderGate(game as unknown as Parameters<typeof attachRenderGate>[0]);
      observer = FakeMutationObserver.last;
      expect(observer).not.toBeNull();

      // show → 打开：睡掉主循环
      observer!.sync();
      expect(game.loop.sleep).toHaveBeenCalledOnce();
      expect(game.loop.wake).not.toHaveBeenCalled();

      // playOut 的 cr-out-fade：退场中 → 视为已关，唤醒（新行为）
      classes.add('cr-out-fade');
      observer!.sync();
      expect(game.loop.wake).toHaveBeenCalledOnce();
      expect(classes.has('show')).toBe(true); // 视觉上 show 尚未摘，但门控已判关

      // 退场类摘掉 → 重新算打开
      classes.delete('cr-out-fade');
      observer!.sync();
      expect(game.loop.sleep).toHaveBeenCalledTimes(2);

      // 旧写法 fade-out 仍然算已关（不回归）
      classes.add('fade-out');
      observer!.sync();
      expect(game.loop.wake).toHaveBeenCalledTimes(2);
    } finally {
      doc.getElementById = originalGetById;
      releaseRenderGate();
    }
  });

  it('show 与残留 cr-out-fade 并存视为已关；clearMotion 后仅剩 show 才重新打开（sleep）', () => {
    // 上一轮退场没走完就重开：show 已经加上，但 cr-out-fade 还挂在元素上。
    const classes = new Set(['show', 'cr-out-fade']);
    const overlay = installOverlay(classes);
    const game = { loop: { sleep: vi.fn(), wake: vi.fn() } };

    try {
      attachRenderGate(game as unknown as Parameters<typeof attachRenderGate>[0]);
      observer = FakeMutationObserver.last;

      // 残留在：门控判已关，主循环不睡（bug 形态）。
      observer!.sync();
      expect(game.loop.sleep).not.toHaveBeenCalled();
      expect(game.loop.wake).not.toHaveBeenCalled();

      // 打开路径调用 clearMotion：清掉所有动效类，只剩 show。
      clearMotion(overlay as unknown as HTMLElement);
      expect(classes.has('cr-out-fade')).toBe(false);
      expect(classes.has('show')).toBe(true);

      // 现在才是真正的「打开」：睡掉主循环。
      observer!.sync();
      expect(game.loop.sleep).toHaveBeenCalledOnce();
      expect(game.loop.wake).not.toHaveBeenCalled();
    } finally {
      doc.getElementById = originalGetById;
      releaseRenderGate();
    }
  });
});
