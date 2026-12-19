/**
 * 大厅 Esc 关闭全部面板（账本 #93）。
 *
 * 回归背景：全局 keydown 先按「设置面板是否 hidden」早退，Esc 又只关
 * `settings-panel`。于是染色 / 遗物 / 武器 / 装备库打开时按 Esc 无反应，
 * 而提示文案仍写「Esc 返回」。这里用真实的 `mountMenuUi` 装配 + 最小 DOM 桩，
 * 捕获它注册到 `window` 的 keydown，直接派发 Escape 断言面板进入关闭流程。
 *
 * 关闭效果以 `closePanel` 同步加的 `is-exiting` 为准（退场动画由 playOut 收尾，
 * 与真实浏览器一致），并断言不误伤其它面板。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisualQuality } from '../src/game/visual/quality';
import { mountMenuUi } from '../src/ui/Menu';
import { PANEL_IDS, isPanelOpen } from '../src/ui/renderGate';

interface PanelStub {
  id: string;
  hidden: boolean;
  classes: Set<string>;
  /** `classList.add('is-exiting')` 的累计次数：closePanel 被调用的同步可见证据。 */
  exitingAdds: number;
  offsetWidth: number;
  style: Record<string, unknown>;
  hasAttribute(name: string): boolean;
  toggleAttribute(name: string, force?: boolean): void;
  setAttribute(name: string): void;
  removeAttribute(name: string): void;
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    contains(name: string): boolean;
    toggle(): void;
  };
  addEventListener(): void;
  removeEventListener(): void;
}

function makePanel(id: string): PanelStub {
  const classes = new Set<string>();
  let hidden = true;
  let exitingAdds = 0;
  return {
    id,
    get hidden() { return hidden; },
    set hidden(value: boolean) { hidden = value; },
    classes,
    get exitingAdds() { return exitingAdds; },
    offsetWidth: 0,
    style: {},
    hasAttribute: (name) => name === 'hidden' && hidden,
    toggleAttribute: (name, force) => {
      if (name === 'hidden') hidden = force ?? !hidden;
    },
    setAttribute: (name) => {
      if (name === 'hidden') hidden = true;
    },
    removeAttribute: (name) => {
      if (name === 'hidden') hidden = false;
    },
    classList: {
      add: (...names) => {
        for (const name of names) {
          classes.add(name);
          if (name === 'is-exiting') exitingAdds += 1;
        }
      },
      remove: (...names) => { for (const name of names) classes.delete(name); },
      contains: (name) => classes.has(name),
      toggle: () => {}
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
}

function makePanels(): Map<string, PanelStub> {
  return new Map(PANEL_IDS.map((id) => [id, makePanel(id)]));
}

const doc = document as unknown as Record<string, unknown>;
const win = window as unknown as Record<string, unknown>;
let panels = makePanels();
let keydownHandlers: Array<(event: KeyboardEvent) => void> = [];
let originalGetElementById: unknown;

function press(key: string): void {
  for (const handler of keydownHandlers) handler({ key } as KeyboardEvent);
}

/** 把一个面板标记为打开（去掉 hidden）。 */
function openPanel(id: (typeof PANEL_IDS)[number]): PanelStub {
  const panel = panels.get(id);
  if (!panel) throw new Error(`missing panel stub: ${id}`);
  panel.hidden = false;
  return panel;
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'MutationObserver', {
    value: class {
      observe(): void {}
      disconnect(): void {}
      takeRecords(): unknown[] { return []; }
    },
    configurable: true
  });
  originalGetElementById = doc.getElementById;
  doc.getElementById = (id: string) => panels.get(id) ?? null;
  // dom-stub 把 window.addEventListener 置为空实现；这里拦下 keydown 以便派发。
  win.addEventListener = (type: string, handler: (event: KeyboardEvent) => void) => {
    if (type === 'keydown') keydownHandlers.push(handler);
  };
  mountMenuUi({
    loop: { sleep: () => {}, wake: () => {} },
    scene: { getScenes: () => [] }
  } as unknown as Parameters<typeof mountMenuUi>[0]);
  win.addEventListener = () => {};
});

beforeEach(() => {
  panels = makePanels();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

afterAll(() => {
  doc.getElementById = originalGetElementById;
});

describe('大厅 Esc 关闭面板', () => {
  it('装配时确实注册了 keydown', () => {
    expect(keydownHandlers.length).toBeGreaterThanOrEqual(1);
  });

  it.each(PANEL_IDS)('打开 %s 时 Esc 让它进入关闭流程，且不误伤其它面板', (id) => {
    const open = openPanel(id);

    press('Escape');

    expect(open.classes.has('is-exiting')).toBe(true);
    for (const other of PANEL_IDS) {
      if (other === id) continue;
      expect(panels.get(other)?.classes.has('is-exiting')).toBe(false);
    }
  });

  it('多个面板同时打开时按清单顺序关第一个（顺序是行为，不是装饰）', () => {
    // 顺序来自 renderGate.PANEL_IDS 的唯一清单：settings 排在 dye 之前。
    // 这里钉住它，避免有人「顺手」改清单顺序或另抄一份不同的字面量。
    const settings = openPanel('settings-panel');
    const dye = openPanel('dye-panel');

    press('Escape');

    expect(settings.classes.has('is-exiting')).toBe(true);
    expect(dye.classes.has('is-exiting')).toBe(false);
  });

  it('没有面板打开时 Esc 不触发任何关闭', () => {
    press('Escape');

    for (const id of PANEL_IDS) {
      expect(panels.get(id)?.classes.has('is-exiting')).toBe(false);
    }
  });

  it('DOM 里缺失的面板不得吞掉 Esc：只有 dye 打开时 Esc 关 dye', () => {
    openPanel('dye-panel');
    // 模拟 settings-panel 尚未挂载/已从 DOM 移除：旧写法下 `!element(...)?.hasAttribute(...)`
    // 会把缺失节点算成「已打开」，Esc 被它吃掉、dye 关不掉。
    panels.delete('settings-panel');

    press('Escape');

    expect(panels.get('dye-panel')?.classes.has('is-exiting')).toBe(true);
  });

  it('面板已处于 is-exiting 时再按 Esc 不重复 closePanel', () => {
    const open = openPanel('dye-panel');

    press('Escape');
    expect(open.exitingAdds).toBe(1);

    // 退场收口中再按 Esc：不得对同一面板重复调用 closePanel。
    press('Escape');
    expect(open.exitingAdds).toBe(1);
  });
});

describe('isPanelOpen 共享谓词（Esc 与 renderGate 同一判据）', () => {
  it('hidden / is-exiting 的面板都不算开放', () => {
    const panel = makePanel('dye-panel');
    expect(isPanelOpen(panel as unknown as HTMLElement)).toBe(false);

    panel.hidden = false;
    expect(isPanelOpen(panel as unknown as HTMLElement)).toBe(true);

    panel.classes.add('is-exiting');
    expect(isPanelOpen(panel as unknown as HTMLElement)).toBe(false);
  });

  it('非 PANEL_IDS 节点不算开放（缺失节点另由 Esc 路径判空）', () => {
    const stray = makePanel('upgrade-overlay');
    stray.hidden = false;
    expect(isPanelOpen(stray as unknown as HTMLElement)).toBe(false);
  });
});

describe('画面质量 ←/→ 仍只在设置面板打开时生效', () => {
  it('非设置面板打开时 ←/→ 不改画面质量', () => {
    openPanel('dye-panel');
    const before = getVisualQuality();

    press('ArrowRight');

    expect(getVisualQuality()).toBe(before);
  });

  it('设置面板打开时 ←/→ 仍循环画面质量', () => {
    openPanel('settings-panel');
    const before = getVisualQuality();

    press('ArrowRight');

    expect(getVisualQuality()).not.toBe(before);
  });

  it('设置面板退场中（is-exiting）←/→ 不改画面质量', () => {
    const settings = openPanel('settings-panel');
    press('Escape');
    // 关闭已同步加 is-exiting、hidden 还没落：旧判据只查 hidden，会继续改画质。
    expect(settings.classes.has('is-exiting')).toBe(true);
    const before = getVisualQuality();

    press('ArrowRight');

    expect(getVisualQuality()).toBe(before);
  });

  it('DOM 缺失 settings-panel 时 ←/→ 安全返回、不改画面质量', () => {
    panels.delete('settings-panel');
    const before = getVisualQuality();

    expect(() => press('ArrowRight')).not.toThrow();
    expect(getVisualQuality()).toBe(before);
  });
});
