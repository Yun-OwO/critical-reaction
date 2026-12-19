/**
 * 状态面板键盘可访问性回归（#55 审查）。
 *
 * 面板打开后 Tab 在面板控件内环绕（首尾循环，不关闭、不逃出面板）；
 * 面板重建后焦点回到同一控件；Escape / 关闭按钮仍然关闭，且 Escape 不被教程监听二次消费。
 * 这里直接调用 GameScene 的真实 handler 与开关方法，只把 DOM / Phaser 输入插件替换成最小桩。
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

type GameSceneModule = typeof import('../src/game/scenes/GameScene');
let GameScene: GameSceneModule['GameScene'];

/** 测试可见的私有成员（运行时仍是同一对象）。 */
interface SceneView {
  statusPanelOpen: boolean;
  statusPanelFocusToken: () => unknown;
  focusStatusPanelControl: (body: { querySelectorAll: (selector: string) => HTMLElement[] }, token: unknown) => void;
  onStatusPanelKey: (e: KeyboardEvent) => void;
  onStatusCloseClick: (e: MouseEvent) => void;
  toggleStatusPanel: () => void;
  closeStatusPanel: () => void;
  input?: { keyboard?: { removeCapture: (key: string) => void; addCapture: (key: string) => void } };
  scene?: { pause: () => void; resume: () => void };
}

function keyEvent(key: string, shiftKey = false): KeyboardEvent {
  return {
    key,
    shiftKey,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn()
  } as unknown as KeyboardEvent;
}

function makeScene(): SceneView {
  return new GameScene() as unknown as SceneView;
}

/** 用最小 overlay 桩替换 document.getElementById('status-overlay')。 */
function installOverlay(controls: HTMLElement[]): { doc: Record<string, unknown>; restore: () => void } {
  const doc = document as unknown as Record<string, unknown>;
  const original = doc.getElementById;
  doc.getElementById = (id: string) => (id === 'status-overlay' ? { querySelectorAll: () => controls } : null);
  return { doc, restore: () => { doc.getElementById = original; } };
}

function button(): HTMLElement {
  return { focus: vi.fn() } as unknown as HTMLElement;
}

/** 完整面板桩：真实开关/关闭方法 + 记录 show 类的 overlay。 */
function installPanel(activeElement?: unknown) {
  const scene = makeScene();
  const keyboard = { removeCapture: vi.fn(), addCapture: vi.fn() };
  const closeFocus = vi.fn();
  const classes = new Set<string>();
  const overlay = {
    classList: {
      add: vi.fn((c: string) => { classes.add(c); }),
      remove: vi.fn((...cs: string[]) => { for (const c of cs) classes.delete(c); }),
      contains: (c: string) => classes.has(c)
    },
    offsetWidth: 0,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };

  Object.defineProperty(scene, 'input', { value: { keyboard }, configurable: true });
  Object.defineProperty(scene, 'scene', { value: { pause: vi.fn(), resume: vi.fn() }, configurable: true });
  Object.assign(scene, { playSfx: vi.fn() });

  const doc = document as unknown as Record<string, unknown>;
  const originalGetById = doc.getElementById;
  const originalQuerySelector = doc.querySelector;
  doc.getElementById = (id: string) =>
    id === 'status-overlay' ? overlay : id === 'status-close' ? { focus: closeFocus } : null;
  doc.querySelector = () => null;
  if (activeElement !== undefined) doc.activeElement = activeElement;

  return {
    scene,
    keyboard,
    overlay,
    classes,
    closeFocus,
    restore: () => {
      doc.getElementById = originalGetById;
      doc.querySelector = originalQuerySelector;
      if (activeElement !== undefined) delete doc.activeElement;
    }
  };
}

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

describe('状态面板 Tab 键', () => {
  it('面板关闭时 Tab 仍是打开快捷键', () => {
    const scene = makeScene();
    const toggle = vi.fn();
    scene.toggleStatusPanel = toggle;
    const e = keyEvent('Tab');

    scene.onStatusPanelKey(e);

    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('面板打开时 Tab 在面板控件内环绕：不关闭、不跑出面板', () => {
    const scene = makeScene();
    const toggle = vi.fn();
    const close = vi.fn();
    scene.toggleStatusPanel = toggle;
    scene.closeStatusPanel = close;
    scene.statusPanelOpen = true;
    const [a, b, c] = [button(), button(), button()];
    const { doc, restore } = installOverlay([a, b, c]);

    try {
      doc.activeElement = a;
      const e = keyEvent('Tab');
      scene.onStatusPanelKey(e);
      expect(e.preventDefault).toHaveBeenCalledOnce();
      expect(b.focus).toHaveBeenCalledOnce();

      // 末位 Tab → 回到首位（环绕，而不是逃到面板外）
      doc.activeElement = c;
      scene.onStatusPanelKey(keyEvent('Tab'));
      expect(a.focus).toHaveBeenCalledOnce();

      // 首位 Shift+Tab → 末位
      doc.activeElement = a;
      scene.onStatusPanelKey(keyEvent('Tab', true));
      expect(c.focus).toHaveBeenCalledOnce();

      expect(toggle).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      expect(scene.statusPanelOpen).toBe(true);
    } finally {
      restore();
      delete doc.activeElement;
    }
  });

  it('面板打开时 Escape 关闭并阻止教程监听继续消费', () => {
    const scene = makeScene();
    const close = vi.fn();
    scene.closeStatusPanel = close;
    scene.statusPanelOpen = true;
    const e = keyEvent('Escape');

    scene.onStatusPanelKey(e);

    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('面板重建后的焦点恢复', () => {
  it('焦点按稳定身份找回：槽位按槽名、携带格按装备 id（下标挪动不错指）', () => {
    const scene = makeScene();
    scene.statusPanelOpen = true;
    const doc = document as unknown as Record<string, unknown>;
    const original = doc.getElementById;
    const slotButton = { focus: vi.fn(), dataset: { slot: 'armor' } } as unknown as HTMLElement;
    const cellButton = { focus: vi.fn(), dataset: { gearId: 'armor-plate' } } as unknown as HTMLElement;
    const closeButton = button();
    // 两次重建可以给同一装备不同下标；身份只看 data-gear-id，所以焦点仍然找回。
    const body = { querySelectorAll: () => [slotButton, cellButton] };

    try {
      doc.activeElement = { dataset: { slot: 'armor' } };
      const slotToken = scene.statusPanelFocusToken();
      expect(slotToken).toEqual({ kind: 'slot', slot: 'armor' });
      scene.focusStatusPanelControl(body, slotToken);
      expect(slotButton.focus).toHaveBeenCalledOnce();

      doc.activeElement = { dataset: { item: '5', gearId: 'armor-plate' } };
      const gearToken = scene.statusPanelFocusToken();
      expect(gearToken).toEqual({ kind: 'gear', id: 'armor-plate' });
      scene.focusStatusPanelControl(body, gearToken);
      expect(cellButton.focus).toHaveBeenCalledOnce();

      // 目标已消失（如穿戴后携带格被移除）→ 回到关闭按钮
      doc.getElementById = (id: string) => (id === 'status-close' ? closeButton : null);
      scene.focusStatusPanelControl(body, { kind: 'gear', id: 'gone' });
      expect(closeButton.focus).toHaveBeenCalledOnce();
    } finally {
      doc.getElementById = original;
      delete doc.activeElement;
    }
  });
});

describe('打开/关闭面板对 Phaser TAB 捕获与焦点的处理', () => {
  it('打开时解除 TAB 捕获并聚焦关闭按钮，关闭时恢复捕获', async () => {
    const scene = makeScene();
    const keyboard = { removeCapture: vi.fn(), addCapture: vi.fn() };
    const pause = vi.fn();
    const resume = vi.fn();
    const focus = vi.fn();
    const overlay = {
      classList: { add: vi.fn(), remove: vi.fn(), contains: () => false },
      offsetWidth: 0,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };

    Object.defineProperty(scene, 'input', { value: { keyboard }, configurable: true });
    Object.defineProperty(scene, 'scene', { value: { pause, resume }, configurable: true });
    Object.assign(scene, { buildStatusPanel: vi.fn(), playSfx: vi.fn() });

    const getById = (id: string): unknown => (id === 'status-overlay' ? overlay : id === 'status-close' ? { focus } : null);
    const doc = document as unknown as { getElementById: (id: string) => unknown; querySelector: () => null };
    const originalGetById = doc.getElementById;
    const originalQuerySelector = doc.querySelector;
    doc.getElementById = getById;
    doc.querySelector = () => null;

    try {
      scene.toggleStatusPanel();

      expect(scene.statusPanelOpen).toBe(true);
      expect(keyboard.removeCapture).toHaveBeenCalledWith('TAB');
      expect(focus).toHaveBeenCalledOnce();
      expect(overlay.classList.add).toHaveBeenCalledWith('show');
      expect(pause).toHaveBeenCalledOnce();

      scene.closeStatusPanel();

      // 逻辑状态即时收起；视觉上的 show 要等 playOut 才摘（退场动画 180ms + 120ms 兜底）。
      expect(scene.statusPanelOpen).toBe(false);
      expect(keyboard.addCapture).toHaveBeenCalledWith('TAB');
      expect(resume).toHaveBeenCalledOnce();
      expect(overlay.classList.remove).not.toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade');
      await vi.waitFor(() => expect(overlay.classList.remove).toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade'));
    } finally {
      doc.getElementById = originalGetById;
      doc.querySelector = originalQuerySelector;
    }
  });
});

describe('关闭后焦点归还', () => {
  it('退场结束时把焦点还给打开前的元素', async () => {
    const openerFocus = vi.fn();
    const opener = { focus: openerFocus, isConnected: true } as unknown as HTMLElement;
    const { scene, overlay, closeFocus, restore } = installPanel(opener);
    try {
      scene.toggleStatusPanel();
      expect(scene.statusPanelOpen).toBe(true);
      expect(closeFocus).toHaveBeenCalledOnce();

      scene.closeStatusPanel();
      expect(scene.statusPanelOpen).toBe(false);
      await vi.waitFor(() => expect(overlay.classList.remove).toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade'));
      expect(openerFocus).toHaveBeenCalledWith({ preventScroll: true });
    } finally {
      restore();
    }
  });

  it('打开前的元素已从文档移除（isConnected=false）就不再动焦点', async () => {
    const openerFocus = vi.fn();
    const opener = { focus: openerFocus, isConnected: false } as unknown as HTMLElement;
    const { scene, overlay, restore } = installPanel(opener);
    try {
      scene.toggleStatusPanel();
      scene.closeStatusPanel();
      await vi.waitFor(() => expect(overlay.classList.remove).toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade'));
      expect(openerFocus).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

describe('Esc / 关闭按钮走真实 closeStatusPanel', () => {
  it('Esc 立即把逻辑位置 false，不等退场动画结束', async () => {
    const { scene, keyboard, overlay, restore } = installPanel();
    try {
      scene.toggleStatusPanel();
      expect(scene.statusPanelOpen).toBe(true);

      scene.onStatusPanelKey(keyEvent('Escape'));
      expect(scene.statusPanelOpen).toBe(false);
      expect(keyboard.addCapture).toHaveBeenCalledWith('TAB');
      await vi.waitFor(() => expect(overlay.classList.remove).toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade'));
    } finally {
      restore();
    }
  });

  it('关闭按钮同样立即收起', async () => {
    const { scene, overlay, restore } = installPanel();
    try {
      scene.toggleStatusPanel();
      scene.onStatusCloseClick({ stopPropagation: vi.fn() } as unknown as MouseEvent);
      expect(scene.statusPanelOpen).toBe(false);
      await vi.waitFor(() => expect(overlay.classList.remove).toHaveBeenCalledWith('show', 'fade-out', 'cr-out-fade'));
    } finally {
      restore();
    }
  });
});

describe('index.html 的面板出口是原生可聚焦按钮', () => {
  it('关闭按钮是 type=button 且带无障碍名称', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const tag = html.match(/<button[^>]*id="status-close"[^>]*>/)?.[0] ?? '';
    expect(tag).toContain('type="button"');
    expect(tag).toContain('aria-label=');
  });
});
