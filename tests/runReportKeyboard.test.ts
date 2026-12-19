/**
 * 结算战报键盘出口回归（账本 #92）。
 *
 * 战报此前只有 click / 暗区点击两个出口，键盘用户到结算页就断了。
 * 现在 show 后聚焦「继续」，并挂 window keydown：Enter / Space / Escape 与点击
 * 走同一条 `reportContinueHandler` 路径；hide 摘除监听且重复调用安全。
 * 这里直接调用真实的 showRunReport/hideRunReport，只把 DOM 与 window 监听
 * 替换成可断言的桩。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type GameSceneModule = typeof import('../src/game/scenes/GameScene');
let GameScene: GameSceneModule['GameScene'];

/** SHUTDOWN 分支复位战报的源码守卫：剥注释后取该分支片段，防「注释里提过就算过」。 */
const SCENE_CODE = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8')
  .replace(/\/\/.*$/gm, '');
const SHUTDOWN_ANCHOR = 'this.removeBoonKeyHandler();\n      this.removeReportKeyHandler();';
const SHUTDOWN_RESET = SCENE_CODE.includes(SHUTDOWN_ANCHOR)
  ? SCENE_CODE.slice(SCENE_CODE.indexOf(SHUTDOWN_ANCHOR), SCENE_CODE.indexOf(SHUTDOWN_ANCHOR) + 400)
  : '';

type KeyHandler = (e: KeyboardEvent) => void;

interface ReportScene {
  reportContinue: (() => void) | null;
  reportContinueHandler: (() => void) | null;
  reportKeyHandler: KeyHandler | null;
  reportVisible: boolean;
  showRunReport: (
    title: string,
    colorHex: string,
    rows: { label: string; value: string; total?: boolean }[],
    gears: { id: string; lost: boolean }[],
    foot: string,
    onContinue?: () => void
  ) => void;
  hideRunReport: () => void;
}

function makeScene(): ReportScene {
  return new GameScene() as unknown as ReportScene;
}

function keyEvent(key: string): KeyboardEvent {
  return { key, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as KeyboardEvent;
}

/** 战报三件套 DOM 桩：overlay（show 类真实记录）、panel、继续按钮。 */
function installDom() {
  const classes = new Set<string>();
  const overlay = {
    classList: {
      add: vi.fn((c: string) => { classes.add(c); }),
      remove: vi.fn((...cs: string[]) => { for (const c of cs) classes.delete(c); }),
      contains: (c: string) => classes.has(c)
    },
    offsetWidth: 0,
    style: { setProperty: vi.fn() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    onclick: null as unknown
  };
  const panel = { style: { setProperty: vi.fn() }, innerHTML: '' };
  const clickHandlers: Array<(e: MouseEvent) => void> = [];
  const button = {
    focus: vi.fn(),
    addEventListener: vi.fn((type: string, fn: (e: MouseEvent) => void) => {
      if (type === 'click') clickHandlers.push(fn);
    })
  };

  const doc = document as unknown as Record<string, unknown>;
  const original = doc.getElementById;
  doc.getElementById = (id: string) =>
    id === 'report-overlay' ? overlay : id === 'report-panel' ? panel : id === 'report-continue' ? button : null;

  return {
    overlay,
    button,
    classes,
    clickContinue: () => clickHandlers.forEach((fn) => fn({ stopPropagation: vi.fn() } as unknown as MouseEvent)),
    restore: () => { doc.getElementById = original; }
  };
}

/** window keydown 桩：记录当前真正挂着的监听与注册/移除的 capture 参数，dispatch 只调用它们。 */
function installWindow() {
  const w = window as unknown as Record<string, unknown>;
  const live = new Map<KeyHandler, boolean | undefined>();
  const removed: KeyHandler[] = [];
  const addedCapture: Array<boolean | undefined> = [];
  const removedCapture: Array<boolean | undefined> = [];
  const originalAdd = w.addEventListener;
  const originalRemove = w.removeEventListener;
  w.addEventListener = (type: string, fn: KeyHandler, capture?: boolean) => {
    if (type === 'keydown') {
      live.set(fn, capture);
      addedCapture.push(capture);
    }
  };
  w.removeEventListener = (type: string, fn: KeyHandler, capture?: boolean) => {
    if (type === 'keydown') {
      live.delete(fn);
      removed.push(fn);
      removedCapture.push(capture);
    }
  };
  return {
    live,
    removed,
    addedCapture,
    removedCapture,
    dispatch: (key: string) => {
      const ev = keyEvent(key);
      for (const fn of [...live.keys()]) fn(ev);
      return ev;
    },
    restore: () => {
      w.addEventListener = originalAdd;
      w.removeEventListener = originalRemove;
    }
  };
}

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

describe('结算战报键盘出口', () => {
  it('show 后聚焦「继续」，Enter 触发一次继续', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const onContinue = vi.fn();
    try {
      scene.showRunReport('撤离成功', '#5CFFB1', [], [], '注脚', onContinue);

      expect(dom.button.focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(win.live.size).toBe(1);
      // 键盘出口必须用 capture 阶段注册，先于教程等既有 window 监听消费。
      expect(win.addedCapture).toEqual([true]);

      const ev = win.dispatch('Enter');
      expect(ev.preventDefault).toHaveBeenCalledOnce();
      expect(ev.stopPropagation).toHaveBeenCalledOnce();
      expect(onContinue).toHaveBeenCalledOnce();
      expect(scene.reportVisible).toBe(false);
      expect(scene.reportKeyHandler).toBeNull();
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('Space 同样触发且阻止默认行为；焦点按钮产生的 click 不重复继续', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const onContinue = vi.fn();
    try {
      scene.showRunReport('实验事故', '#FF5C7A', [], [], '注脚', onContinue);

      const ev = win.dispatch(' ');
      expect(ev.preventDefault).toHaveBeenCalledOnce();
      expect(ev.stopPropagation).toHaveBeenCalledOnce();
      expect(onContinue).toHaveBeenCalledOnce();

      // 同一按下在聚焦按钮上还会产生原生 click：幂等守卫必须挡住第二跳。
      dom.clickContinue();
      expect(onContinue).toHaveBeenCalledOnce();
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('Escape 触发继续', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const onContinue = vi.fn();
    try {
      scene.showRunReport('实验事故', '#FF5C7A', [], [], '注脚', onContinue);
      const ev = win.dispatch('Escape');
      expect(ev.preventDefault).toHaveBeenCalledOnce();
      expect(ev.stopPropagation).toHaveBeenCalledOnce();
      expect(onContinue).toHaveBeenCalledOnce();
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('其它按键不拦截、不触发继续', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const onContinue = vi.fn();
    try {
      scene.showRunReport('撤离成功', '#5CFFB1', [], [], '注脚', onContinue);
      const ev = win.dispatch('a');
      expect(ev.preventDefault).not.toHaveBeenCalled();
      expect(onContinue).not.toHaveBeenCalled();
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('hide 后 Enter 不触发；重复 hide 安全', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const onContinue = vi.fn();
    try {
      scene.showRunReport('撤离成功', '#5CFFB1', [], [], '注脚', onContinue);
      const staleHandler = scene.reportKeyHandler;

      scene.hideRunReport();
      expect(win.live.size).toBe(0);
      expect(win.removedCapture).toEqual([true]);
      expect(scene.reportVisible).toBe(false);
      expect(scene.reportKeyHandler).toBeNull();

      // hide 摘掉监听后 dispatch 无人可调；即便残留监听被误调，可见性守卫也不兑现。
      win.dispatch('Enter');
      staleHandler?.(keyEvent('Enter'));
      expect(onContinue).not.toHaveBeenCalled();

      expect(() => scene.hideRunReport()).not.toThrow();
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('连续两次 show 不叠加监听：只触发一次继续', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    const first = vi.fn();
    const second = vi.fn();
    try {
      scene.showRunReport('撤离成功', '#5CFFB1', [], [], '注脚', first);
      scene.showRunReport('实验事故', '#FF5C7A', [], [], '注脚', second);

      expect(win.live.size).toBe(1);
      // 第二次 show 先摘旧监听再挂新监听：两次都以 capture=true 注册。
      expect(win.addedCapture).toEqual([true, true]);
      expect(win.removed).toHaveLength(1);

      win.dispatch('Enter');
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledOnce();
    } finally {
      win.restore();
      dom.restore();
    }
  });
});

describe('监听注册语义与 shutdown 复位', () => {
  it('keydown 以 capture=true 注册，移除时 capture 保持一致', () => {
    const scene = makeScene();
    const dom = installDom();
    const win = installWindow();
    try {
      scene.showRunReport('撤离成功', '#5CFFB1', [], [], '注脚', vi.fn());
      expect(win.addedCapture).toEqual([true]);

      scene.hideRunReport();
      expect(win.removedCapture).toEqual([true]);
      expect(win.live.size).toBe(0);
    } finally {
      win.restore();
      dom.restore();
    }
  });

  it('SHUTDOWN 分支复位战报状态并摘掉遮罩类', () => {
    // 源码守卫：SHUTDOWN 里 removeReportKeyHandler() 之后必须显式复位，
    // 否则上一局战报的回调/可见性会带进重开的新场景。
    expect(SHUTDOWN_RESET).toContain('this.reportVisible = false');
    expect(SHUTDOWN_RESET).toContain('this.reportContinueHandler = null');
    expect(SHUTDOWN_RESET).toContain('this.reportContinue = null');
    expect(SHUTDOWN_RESET).toContain(
      "document.getElementById('report-overlay')?.classList.remove('show', 'fade-out', 'cr-out-fade')"
    );
  });
});
