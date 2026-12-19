/**
 * 状态面板「关闭」收口回归（账本 #86/#88）。
 *
 * 三处曾经各说各话的问题，这里用源码守卫 + 行为断言钉住语义：
 * 1. 出口必须走 playOut，不能在动画开始前同步摘 `show`（入场有淡入/弹入，出口瞬消不对称）；
 * 2. 「装备件数」与「携带物品（x/8）」同一数字不重复展示；
 * 3. 状态面板是真模态（focus trap + Esc 独占 + 暂停场景），要有一致的 dialog 语义。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readUiSource } from './helpers/uiSource';

type GameSceneModule = typeof import('../src/game/scenes/GameScene');
let GameScene: GameSceneModule['GameScene'];

const ROOT = resolve(__dirname, '..');
const SCENE = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const HTML = readUiSource();

/** 取 closeStatusPanel 方法体：方法闭合花括号在 2 空格缩进，体内至少 4 空格。 */
const CLOSE_BODY = SCENE.match(/private closeStatusPanel\(\): void \{([\s\S]*?)\n  \}/)?.[1] ?? '';
/** 剥掉 `//` 行注释再匹配：注释里出现同样的字样不能算作守卫通过。 */
const CLOSE_CODE = CLOSE_BODY.replace(/\/\/.*$/gm, '');
/** 全文源码剥注释版：给打开/关闭路径守卫用（#91）。 */
const SCENE_CODE = SCENE.replace(/\/\/.*$/gm, '');

const SHUTDOWN_MARK = 'this.events.once(Phaser.Scenes.Events.SHUTDOWN';

/**
 * 用花括号配对取出第一个 SHUTDOWN 处理器体（剥注释后的源码）。
 * 旧写法切到「下一个 SHUTDOWN 标记」为止，会把后续无关代码算进来，
 * 断言可能被别处的同名语句误判通过。
 */
function firstShutdownBody(code: string): string {
  const start = code.indexOf(SHUTDOWN_MARK);
  if (start === -1) return '';
  const bodyStart = code.indexOf('{', start);
  if (bodyStart === -1) return '';
  let depth = 0;
  for (let i = bodyStart; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(bodyStart + 1, i);
    }
  }
  return '';
}

const SHUTDOWN_BODY = firstShutdownBody(SCENE_CODE);

interface SceneView {
  statusPanelOpen: boolean;
  toggleStatusPanel: () => void;
  closeStatusPanel: () => void;
}

beforeAll(async () => {
  ({ GameScene } = await import('../src/game/scenes/GameScene'));
}, 60_000);

/** 最小场景桩：只替换 DOM / Phaser 输入与场景插件，其余走真实方法。 */
function installScene(
  insidePanel?: HTMLElement
): { scene: SceneView; classes: Set<string>; removed: string[]; restore: () => void } {
  const scene = new GameScene() as unknown as SceneView;
  const classes = new Set<string>();
  const removed: string[] = [];
  const overlay: {
    classList: {
      add: (c: string) => void;
      remove: (...cs: string[]) => void;
      contains: (c: string) => boolean;
    };
    offsetWidth: number;
    addEventListener: () => void;
    removeEventListener: () => void;
    contains: (node: unknown) => boolean;
  } = {
    classList: {
      add: (c: string) => { classes.add(c); },
      remove: (...cs: string[]) => { for (const c of cs) { classes.delete(c); removed.push(c); } },
      contains: (c: string) => classes.has(c)
    },
    offsetWidth: 0,
    addEventListener: () => {},
    removeEventListener: () => {},
    contains: (node: unknown) => node === insidePanel || node === overlay
  };
  const keyboard = { removeCapture: vi.fn(), addCapture: vi.fn() };
  Object.defineProperty(scene, 'input', { value: { keyboard }, configurable: true });
  Object.defineProperty(scene, 'scene', { value: { pause: vi.fn(), resume: vi.fn() }, configurable: true });
  Object.assign(scene, { playSfx: vi.fn() });

  const doc = document as unknown as Record<string, unknown>;
  const original = doc.getElementById;
  doc.getElementById = (id: string) => (id === 'status-overlay' ? overlay : null);
  return { scene, classes, removed, restore: () => { doc.getElementById = original; } };
}

describe('closeStatusPanel 的退场收口', () => {
  it('退场走 playOut，动画结束才摘 show', () => {
    expect(CLOSE_BODY).toContain('void playOut(overlay, \'fade\').then(');
    expect(CLOSE_BODY).toContain("classList.remove('show', 'fade-out', 'cr-out-fade')");
  });

  it('开动画之前没有同步摘 show（否则退场仍是瞬消）', () => {
    const beforePlayOut = CLOSE_BODY.split('playOut(')[0];
    expect(beforePlayOut).not.toContain("classList.remove('show')");
  });

  it('淡出回调受世代号保护，重开后不会被旧回调误关', () => {
    // 断言完整守卫语句（先剥注释），避免「注释里提过就算过」。
    expect(CLOSE_CODE).toContain('if (epoch !== this.statusPanelEpoch) return;');
  });
});

describe('打开/关闭路径的动效类收口（#91）', () => {
  it('三处遮罩打开路径都在 add(show) 之后调用 clearMotion(overlay)', () => {
    // 残留的 cr-out-fade 会让 renderGate 判「已关」，遮罩期间主循环不休眠。
    const paired = [...SCENE_CODE.matchAll(/overlay\.classList\.add\('show'\);[\s\S]{0,200}?clearMotion\(overlay\);/g)];
    expect(paired).toHaveLength(3);
    // add('show') 自身也必须是三处：不能让一处 clearMotion 顶掉三处守卫。
    expect(SCENE_CODE.match(/overlay\.classList\.add\('show'\);/g) ?? []).toHaveLength(3);
  });

  it('五处关闭 then 都移除 show / fade-out / cr-out-fade', () => {
    const paired = [...SCENE_CODE.matchAll(/playOut\(overlay, 'fade'\)[\s\S]{0,400}?classList\.remove\('show', 'fade-out', 'cr-out-fade'\)/g)];
    expect(paired).toHaveLength(5);
    expect(SCENE_CODE.match(/playOut\(overlay, 'fade'\)/g) ?? []).toHaveLength(5);
  });
});

describe('退场途中重开的世代号行为', () => {
  it('关闭后 300ms 内重开：旧退场回调不得摘掉新面板的 show', async () => {
    const { scene, classes, removed, restore } = installScene();
    try {
      scene.toggleStatusPanel();
      expect(scene.statusPanelOpen).toBe(true);
      expect(classes.has('show')).toBe(true);

      scene.closeStatusPanel();
      expect(scene.statusPanelOpen).toBe(false);
      // 退场是 180ms + 120ms 兜底：此时动画还没结束就重开。
      scene.toggleStatusPanel();
      expect(scene.statusPanelOpen).toBe(true);
      expect(classes.has('show')).toBe(true);

      // 等旧 playOut 的 then 执行完；若世代号没在开面板时 +1，它会摘掉新面板的 show。
      await new Promise((r) => setTimeout(r, 400));
      expect(removed).not.toContain('show');
      expect(classes.has('show')).toBe(true);
    } finally {
      restore();
    }
  }, 5_000);
});

describe('淡出途中重开不覆盖已记录的 opener（#91）', () => {
  it('焦点停在面板内（如 #status-close）时保留首次打开前的元素', () => {
    const opener = { focus: vi.fn(), isConnected: true } as unknown as HTMLElement;
    const closeBtn = { focus: vi.fn(), isConnected: true } as unknown as HTMLElement;
    const { scene, restore } = installScene(closeBtn);
    const doc = document as unknown as Record<string, unknown>;
    try {
      doc.activeElement = opener;
      scene.toggleStatusPanel();
      // 打开后焦点被移入面板；淡出途中重开时 activeElement 仍是面板内的关闭按钮。
      doc.activeElement = closeBtn;
      scene.closeStatusPanel();
      scene.toggleStatusPanel();
      const record = (scene as unknown as { statusPanelReturnFocus: HTMLElement | null }).statusPanelReturnFocus;
      expect(record).toBe(opener);
    } finally {
      delete doc.activeElement;
      restore();
    }
  });
});

describe('打开前的 opener 记录（#91）', () => {
  it('body 作 opener 时清空陈旧记录：不沿用上一轮 A，关闭后也不还原（旧实现必失败）', async () => {
    const stale = { focus: vi.fn(), isConnected: true } as unknown as HTMLElement;
    const { scene, restore } = installScene();
    const doc = document as unknown as Record<string, unknown>;
    const record = (): HTMLElement | null =>
      (scene as unknown as { statusPanelReturnFocus: HTMLElement | null }).statusPanelReturnFocus;
    try {
      // 预置上一轮遗留的 opener A：若本轮 body 打开时不显式清空，字段会沿用 A。
      (scene as unknown as { statusPanelReturnFocus: HTMLElement | null }).statusPanelReturnFocus = stale;
      doc.activeElement = document.body;
      scene.toggleStatusPanel();
      // ① 字段被清空；③ body 未被记为 opener（body 不是有意义的焦点来源）。
      expect(record()).toBeNull();
      scene.closeStatusPanel();
      await new Promise((r) => setTimeout(r, 400));
      // ② 陈旧 A 的 focus 不得被调用，关闭后记录仍是 null。
      expect(stale.focus).not.toHaveBeenCalled();
      expect(record()).toBeNull();
    } finally {
      delete doc.activeElement;
      restore();
    }
  }, 5_000);
});

describe('SHUTDOWN 复位状态面板引用（#95/#97）', () => {
  it('场景销毁时清空 returnFocus 并作废在飞的关闭回调', () => {
    // 场景销毁后不得再持有已销毁 DOM 的引用，也要让在飞的淡出回调作废。
    expect(SHUTDOWN_BODY).toContain('this.statusPanelReturnFocus = null;');
    expect(SHUTDOWN_BODY).toContain('this.statusPanelEpoch += 1;');
  });

  it('场景销毁时无条件清掉状态遮罩的三类退场类', () => {
    // 不以 statusPanelOpen 为条件：淡出未结束时逻辑已关，show/cr-out-fade 仍可能残留，
    // 会被下一次挂载的 renderGate 误判为仍打开。
    expect(SHUTDOWN_BODY).not.toContain('if (this.statusPanelOpen)');
    expect(SHUTDOWN_BODY).toContain('this.statusPanelOpen = false;');
    expect(SHUTDOWN_BODY).toMatch(
      /getElementById\('status-overlay'\)\?\.classList\.remove\('show', 'fade-out', 'cr-out-fade'\)/
    );
  });
});

describe('SHUTDOWN 作废在飞的关闭回调（#96 行为加固）', () => {
  it('淡出中场景关闭后重开：旧回调不摘新 show、不清新 opener、不还原旧 opener', async () => {
    vi.useFakeTimers();
    const openerA = { focus: vi.fn(), isConnected: true } as unknown as HTMLElement;
    const openerB = { focus: vi.fn(), isConnected: true } as unknown as HTMLElement;
    const { scene, classes, removed, restore } = installScene();
    const doc = document as unknown as Record<string, unknown>;
    const record = (): HTMLElement | null =>
      (scene as unknown as { statusPanelReturnFocus: HTMLElement | null }).statusPanelReturnFocus;
    // SHUTDOWN 处理器体实际会触到的场景字段（可选链兜住其余展示组件）。
    Object.assign(scene as unknown as Record<string, unknown>, {
      cullables: [],
      ephemeral: { clear: vi.fn() },
      boonSpawn: { invalidate: vi.fn() },
      removeBoonKeyHandler: vi.fn(),
      removeReportKeyHandler: vi.fn(),
      boonOverlayEpoch: 0
    });
    try {
      doc.activeElement = openerA;
      scene.toggleStatusPanel();
      expect(classes.has('show')).toBe(true);
      expect(record()).toBe(openerA);

      scene.closeStatusPanel();
      const epochAfterClose = (scene as unknown as { statusPanelEpoch: number }).statusPanelEpoch;
      // 淡出已开始（playOut 的 300ms 兜底定时器在飞），此时触发首个 SHUTDOWN 处理器。
      new Function(SHUTDOWN_BODY).call(scene);
      // SHUTDOWN 显式作废在飞回调的世代号，而不是只靠下一次重开去覆盖它。
      expect((scene as unknown as { statusPanelEpoch: number }).statusPanelEpoch).toBe(epochAfterClose + 1);
      expect(classes.has('show')).toBe(false);
      expect(record()).toBeNull();

      // 模拟 restart：同一场景实例重开面板，焦点来源已是新的 opener B。
      doc.activeElement = openerB;
      scene.toggleStatusPanel();
      expect(classes.has('show')).toBe(true);
      expect(record()).toBe(openerB);

      // 推进旧回调：世代号已作废，不得摘掉新面板的 show，也不得清掉新 opener。
      const removedAfterReopen = removed.length;
      await vi.advanceTimersByTimeAsync(500);
      expect(classes.has('show')).toBe(true);
      expect(record()).toBe(openerB);
      expect(removed.slice(removedAfterReopen)).not.toContain('show');
      expect(openerA.focus).not.toHaveBeenCalled();
      expect(openerB.focus).not.toHaveBeenCalled();
    } finally {
      delete doc.activeElement;
      restore();
      vi.useRealTimers();
    }
  });
});

describe('状态面板文案去重', () => {
  it('不再重复展示「装备件数」（携带物品标题已给出同一数字）', () => {
    expect(SCENE).not.toContain("row('装备件数'");
  });

  it('不再常驻「穿戴立即生效 · 撤离按来源结算」规则句', () => {
    // 只锚定面板 HTML 里那一句（结算逻辑中的同名注释是行为说明，保留）。
    expect(SCENE).not.toContain('<em>局内装备</em>穿戴立即生效');
  });
});

describe('index.html 的面板语义', () => {
  it('status-panel 是 dialog 且 aria-modal，标题可被读屏引用', () => {
    const tag = HTML.match(/<div class="status-panel"[^>]*>/)?.[0] ?? '';
    expect(tag).toContain('role="dialog"');
    expect(tag).toContain('aria-modal="true"');
    expect(tag).toContain('aria-labelledby="status-title"');
    expect(HTML).toContain('id="status-title"');
  });

  it('退场期间遮罩不吃点击：cr-out-fade 规则带 pointer-events:none', () => {
    const rule = HTML.match(/#status-overlay\.cr-out-fade\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('pointer-events: none');
    // 常显/入场态仍可交互，未被误伤。
    const base = HTML.match(/#status-overlay\s*\{[^}]*\}/)?.[0] ?? '';
    expect(base).toContain('pointer-events: auto');
  });
});
