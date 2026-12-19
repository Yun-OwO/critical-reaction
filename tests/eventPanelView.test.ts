import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  EventPanelView,
  type EventOptionView,
  type EventSnapshot,
  type EventViewHandlers
} from '../src/ui/eventPanelView';

/**
 * 事件面板（「不期而遇」）归位后的契约（2026-12-11，战斗 HTML UI 清单）。
 *
 * 归位前 `GameScene.openEventOverlay()` 每次打开都 `list.innerHTML = ''` 后现造按钮、
 * 再逐个 `btn.onclick = ...`；结算时再用 `querySelectorAll` 扫一遍全部置灰。
 * 打开那一帧同时叠着主循环休眠与入场动画，节点构建/挂监听都挤在同一帧。
 *
 * 这里锁的**不是像素**（那要去浏览器里看），而是四条结构约定 + 一条真实行为：
 *  1. 事件选项的 DOM 只有一个所有者——视图；GameScene 不得一边接线一边留着旧拼装；
 *  2. 交互只有一层委托监听，选项按钮上不再挂任何监听；
 *  3. `innerHTML` 只允许出现在叶子（本视图当前 0 处：标签/副文案都是纯文本）；
 *  4. 快照是纯数据且字段齐全（视图不认识 gameState / 事件定义表）；
 *  5. 行为：按 key 复用节点、数量增减只动差额、settle 后写结果并禁用全部选项。
 *
 * 第 5 条用本文件内自带的最小 DOM 替身跑真代码。node 环境没有 DOM，项目也不为此
 * 引入依赖（`tests/setup/dom-stub.ts` 只是给 Phaser 兜底的桩，撑不起视图构建），
 * 所以替身只实现视图真正用到的那几个 API，并顺手统计 `addEventListener` 次数——
 * 那是「不重复挂监听」最直接的证据。
 */

// ── 最小 DOM 替身：只实现 EventPanelView 用到的那几个 API ─────────────────────
// 刻意不做 CSS/布局/事件冒泡：这里要证明的是「节点复用与监听次数」，不是渲染结果。

class FakeElement {
  readonly tagName: string;
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, Array<(event: { target: unknown }) => void>>();
  readonly attrs: Record<string, string> = {};
  parentElement: FakeElement | null = null;
  id = '';
  className = '';
  textContent = '';
  type = '';
  disabled = false;

  constructor(private readonly doc: FakeDocument, tag: string) {
    this.tagName = tag.toUpperCase();
  }

  /** 视图靠 `ownerDocument` 拿文档来建节点；缺了它视图会退回全局 document（这里只是个桩）。 */
  get ownerDocument(): FakeDocument {
    return this.doc;
  }

  setAttribute(name: string, value: string): void {
    this.attrs[name] = String(value);
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    const old = child.parentElement;
    if (old) {
      const at = old.children.indexOf(child);
      if (at >= 0) old.children.splice(at, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  removeChild(child: FakeElement): FakeElement {
    const at = this.children.indexOf(child);
    if (at >= 0) this.children.splice(at, 1);
    child.parentElement = null;
    return child;
  }

  contains(node: FakeElement | null): boolean {
    let cur: FakeElement | null = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matches(selector: string): boolean {
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    return this.tagName === selector.toUpperCase();
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector: string): FakeElement | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of [...this.children]) child.parentElement = null;
    this.children.length = 0;
    this.append(...nodes);
  }

  addEventListener(type: string, fn: (event: { target: unknown }) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
    this.doc.listenerCount += 1;
  }

  removeEventListener(type: string, fn: (event: { target: unknown }) => void): void {
    const arr = this.listeners.get(type) ?? [];
    const at = arr.indexOf(fn);
    if (at >= 0) {
      arr.splice(at, 1);
      this.doc.listenerCount -= 1;
    }
  }

  /** 该类型上仍然生效的监听数（重复挂监听/摘不干净都会在这里露馅）。 */
  activeListeners(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }

  /** 把一次点击直接投递给本节点上的监听（不做冒泡模拟，委托监听本来就挂在顶层）。 */
  fire(type: string, target: FakeElement): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ target });
  }
}

class FakeDocument {
  readonly body: FakeElement;
  /** 视图一共挂了多少个监听——「一层委托」的直接证据。 */
  listenerCount = 0;

  constructor() {
    this.body = new FakeElement(this, 'body');
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.querySelector(`#${id}`);
  }
}

const asEl = (el: FakeElement): HTMLElement => el as unknown as HTMLElement;

/** 还原 index.html 的事件遮罩：6 个带 id 的现成节点，视图必须复用而不是另造一套。 */
function buildShippedOverlay(): { doc: FakeDocument; overlay: FakeElement } {
  const doc = new FakeDocument();
  const overlay = doc.createElement('div');
  overlay.id = 'event-overlay';
  const panel = doc.createElement('div');
  panel.className = 'event-panel';
  const parts: Array<[string, string, string]> = [
    ['h1', 'event-title', 'event-title'],
    ['p', 'event-flavor', 'event-flavor'],
    ['div', 'event-options', 'event-options'],
    ['div', 'event-option-result', 'event-result'],
    ['div', 'event-foot', 'event-foot'],
    ['button', 'event-close', 'event-close']
  ];
  for (const [tag, className, id] of parts) {
    const el = doc.createElement(tag);
    el.className = className;
    el.id = id;
    panel.appendChild(el);
  }
  overlay.appendChild(panel);
  doc.body.appendChild(overlay);
  return { doc, overlay };
}

const makeOption = (index: number, over: Partial<EventOptionView> = {}): EventOptionView => ({
  key: String(index + 1),
  index,
  label: `选项 ${index + 1}`,
  hint: null,
  disabled: false,
  ...over
});

const makeSnapshot = (
  options: EventOptionView[],
  over: Partial<EventSnapshot> = {}
): EventSnapshot => ({
  title: '废弃的实验记录',
  flavor: '抽屉底层压着一叠没人归档的数据。墨迹还是新的。',
  foot: '点击选项 · 按 Esc 或「离开」关闭',
  result: '',
  options,
  ...over
});

// ── 被测源码：静态结构断言用 ───────────────────────────────────────────────

/**
 * 去掉注释再扫源码。注释里会**解释**旧写法（`list.innerHTML = ''`、`btn.onclick = ...`），
 * 不剥离的话这些字眼会被当成「代码里还在这么干」，断言就变成自己打自己。
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '\n')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const ROOT = resolve(__dirname, '..');
const VIEW_SRC = readFileSync(resolve(ROOT, 'src/ui/eventPanelView.ts'), 'utf8');
const GAME_SRC = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
/** 只看代码的版本（剥掉注释），静态断言一律用它。 */
const VIEW_CODE = stripComments(VIEW_SRC);
const GAME_CODE = stripComments(GAME_SRC);

describe('事件面板归位', () => {
  it('事件选项的 DOM 只有一个所有者：视图（GameScene 接线后不得再自己拼）', () => {
    const buildsOptionInView = /className\s*=\s*'event-option'/.test(VIEW_CODE);
    const buildsOptionInScene = /className\s*=\s*'event-option'/.test(GAME_CODE);
    expect(buildsOptionInView, '事件选项的标记应在视图里构建').toBe(true);

    // 接线的判据：场景里出现 eventPanelView 的引用。
    // 归位由主代理接线（本任务只新增文件），所以「还没接线」时旧代码仍在 GameScene 里，
    // 下面两条断言此时不成立、接线后自动收紧——用「同时成立才算违规」的表达保持现在可跑。
    const wired = /ui\/eventPanelView/.test(GAME_CODE);

    const start = GAME_CODE.indexOf('private openEventOverlay(');
    expect(start, '找不到 openEventOverlay').toBeGreaterThan(-1);
    const end = GAME_CODE.indexOf('private applyEventOutcome(');
    expect(end, '找不到 applyEventOutcome').toBeGreaterThan(start);
    const region = GAME_CODE.slice(start, end);

    expect(
      wired && buildsOptionInScene,
      '接线后 GameScene 仍在自建 .event-option：DOM 有两个所有者，归位等于没做'
    ).toBe(false);
    expect(
      wired && /list\.innerHTML\s*=\s*''/.test(region),
      '接线后 GameScene 仍在整块清空选项列表'
    ).toBe(false);
    expect(
      wired && /document\.querySelectorAll\('#event-options/.test(region),
      '接线后禁用选项应由视图 settle() 负责，不再扫 DOM'
    ).toBe(false);

    // 无论接没接线，视图本身都必须自包含：不反向 import 场景/数据表，也不整块重拼。
    expect(VIEW_CODE).not.toMatch(/from '\.\.\/game\//);
    expect(VIEW_CODE).not.toMatch(/innerHTML\s*=\s*''/);
    expect(VIEW_CODE).not.toMatch(/\.onclick\s*=/);
  });

  it('交互只有一层委托监听：addEventListener ≤ 3，且不在选项按钮上挂', () => {
    const adds = VIEW_CODE.match(/addEventListener\(/g) ?? [];
    expect(adds.length).toBeLessThanOrEqual(3);
    // 选项/关闭按钮上不允许出现监听注册（那是「每次重建重挂」的老毛病）
    const perNode = VIEW_CODE.split('\n').filter((line) =>
      /\b(root|btn|option|node\.root)\.addEventListener\(/.test(line)
    );
    expect(perNode, '选项按钮上不应单独挂监听，应交给遮罩上的那一层委托').toEqual([]);
  });

  it('innerHTML 只用于叶子（本视图当前 0 处：标签与副文案都是纯文本）', () => {
    const code = VIEW_CODE.split('\n');
    const writes = code.filter((line) => /innerHTML\s*=/.test(line));
    expect(writes.length).toBeLessThanOrEqual(2);
    for (const line of writes) expect(line).toMatch(/icon|hint|leaf|svg/i);
  });

  it('快照是纯数据、字段齐全（视图只吃 EventSnapshot）', () => {
    const snap: EventSnapshot = makeSnapshot([
      makeOption(0),
      makeOption(1, { hint: '-6 样本 · 换 +1 温度', disabled: true })
    ]);
    expect(Object.keys(snap).sort()).toEqual(['flavor', 'foot', 'options', 'result', 'title']);
    expect(snap.options.map((o) => o.key)).toEqual(['1', '2']);
    expect(snap.options.map((o) => o.index)).toEqual([0, 1]);
    expect(snap.options[1].hint).toContain('样本');
    expect(snap.options[1].disabled).toBe(true);
    // 未结算的结果文本约定为 ''（CSS 靠 :empty 把空结果框收起来）
    expect(snap.result).toBe('');

    // 接口与回调签名在源码里也必须在（防「改了字段名但没改快照」）
    expect(VIEW_CODE).toMatch(/export interface EventOptionView \{/);
    expect(VIEW_CODE).toMatch(/export interface EventSnapshot \{/);
    expect(VIEW_CODE).toMatch(/export interface EventViewHandlers \{/);
    expect(VIEW_SRC).toMatch(/onChoose\(index: number\): void;/);
    expect(VIEW_SRC).toMatch(/onClose\(\): void;/);
    expect(VIEW_SRC).toMatch(/settle\(resultText: string, footText: string\): void \{/);
  });

  it('行为：按 key 复用节点、数量增减只动差额、委托回调与 settle 禁用', () => {
    const { doc, overlay } = buildShippedOverlay();
    const chosen: number[] = [];
    let closedCount = 0;
    const handlers: EventViewHandlers = {
      onChoose: (index) => chosen.push(index),
      onClose: () => {
        closedCount += 1;
      }
    };

    const view = new EventPanelView(asEl(overlay), handlers);
    // 一层委托：构造完只有一个监听，之后 update 多少次都还是这一个
    expect(doc.listenerCount).toBe(1);

    const list = overlay.querySelector('#event-options')!;
    const title = overlay.querySelector('#event-title')!;
    const foot = overlay.querySelector('#event-foot')!;
    const result = overlay.querySelector('#event-result')!;

    // 首帧：3 个选项（1 个带副文案、1 个置灰）
    const first = makeSnapshot([
      makeOption(0),
      makeOption(1, { hint: '-6 样本' }),
      makeOption(2, { disabled: true })
    ]);
    view.update(first);
    expect(title.textContent).toBe('废弃的实验记录');
    expect(foot.textContent).toBe('点击选项 · 按 Esc 或「离开」关闭');
    expect(result.textContent).toBe('');
    expect(list.children.length).toBe(3);
    expect(list.children.map((b) => b.dataset.key)).toEqual(['1', '2', '3']);
    expect(list.children.map((b) => b.dataset.index)).toEqual(['0', '1', '2']);
    // 没有 hint 的选项不该留一个空 span 撑行高
    expect(list.children[0].children.length).toBe(1);
    expect(list.children[1].children.length).toBe(2);
    expect(list.children[1].children[1].className).toBe('event-option-hint');
    expect(list.children[1].children[1].textContent).toBe('-6 样本');
    expect(list.children[2].disabled).toBe(true);
    expect(list.children[0].disabled).toBe(false);

    // 同一份快照再 update：节点身份不变、监听数不变（增量 patch，不是重建）
    const kept = [...list.children];
    view.update(first);
    expect(list.children[0]).toBe(kept[0]);
    expect(list.children[1]).toBe(kept[1]);
    expect(list.children[2]).toBe(kept[2]);
    expect(doc.listenerCount).toBe(1);

    // 点击委托：监听在遮罩上，点 label 子节点也走同一层（真实浏览器里靠冒泡到达）
    const click = (target: FakeElement): void => overlay.fire('click', target);
    click(list.children[0].children[0]);
    expect(chosen).toEqual([0]);
    // 置灰选项不回调（结算后防重复领收益的同一道防线）
    click(list.children[2]);
    expect(chosen).toEqual([0]);
    click(overlay.querySelector('#event-close')!);
    expect(closedCount).toBe(1);

    // 数量变多：只新增差额，老节点原样复用
    view.update(
      makeSnapshot([makeOption(0), makeOption(1, { hint: '-6 样本' }), makeOption(2), makeOption(3), makeOption(4)])
    );
    expect(list.children.length).toBe(5);
    expect(list.children[0]).toBe(kept[0]);
    expect(list.children[1]).toBe(kept[1]);
    expect(list.children[2]).toBe(kept[2]);
    expect(list.children[2].disabled).toBe(false); // 新快照里它可选，禁用态要 patch 回来

    // 数量变少：尾部差额移除
    view.update(makeSnapshot([makeOption(0), makeOption(1)]));
    expect(list.children.length).toBe(2);
    expect(list.children[0]).toBe(kept[0]);
    expect(list.children[1]).toBe(kept[1]);

    // 结算：写结果、换底部提示、禁用全部选项
    view.settle('你记下了配方，也记住了那支笔的编号。', '按 E 或 Esc 离开');
    expect(result.textContent).toBe('你记下了配方，也记住了那支笔的编号。');
    expect(foot.textContent).toBe('按 E 或 Esc 离开');
    expect(list.children.every((b) => b.disabled)).toBe(true);
    const beforeClick = chosen.length;
    click(list.children[0].children[0]);
    expect(chosen.length).toBe(beforeClick);
    expect(doc.listenerCount).toBe(1);

    // 下次打开：update 按新快照恢复可用性（settle 不是粘住的状态）
    view.update(makeSnapshot([makeOption(0), makeOption(1)]));
    expect(list.children[0].disabled).toBe(false);

    // 场景重建：遮罩是常驻 DOM，新建一份视图必须摘掉上一任委托、清掉残留选项，
    // 否则点一下触发两处（旧那处拿的是已结束那局的状态），选项还会重复一份。
    const rebuiltChosen: number[] = [];
    const rebuilt = new EventPanelView(asEl(overlay), {
      onChoose: (index) => rebuiltChosen.push(index),
      onClose: () => {}
    });
    expect(overlay.activeListeners('click')).toBe(1);
    expect(doc.listenerCount).toBe(1);
    rebuilt.update(makeSnapshot([makeOption(0), makeOption(1)]));
    expect(list.children.length).toBe(2);
    click(list.children[1].children[0]);
    expect(rebuiltChosen).toEqual([1]);
    expect(chosen).toEqual([0]); // 上一任视图不再收到点击

    // 裸容器（HTML 里没有这套 id）：视图自建同构骨架，顺序与 index.html 一致
    const bare = new FakeDocument();
    const bareOverlay = bare.createElement('div');
    bareOverlay.id = 'event-overlay';
    bare.body.appendChild(bareOverlay);
    const bareView = new EventPanelView(asEl(bareOverlay), handlers);
    bareView.update(makeSnapshot([makeOption(0)]));
    const panel = bareOverlay.querySelector('.event-panel')!;
    expect(panel.getAttribute('aria-labelledby')).toBe('event-title');
    expect(panel.children.map((el) => el.id)).toEqual([
      'event-title',
      'event-flavor',
      'event-options',
      'event-result',
      'event-foot',
      'event-close'
    ]);
  });
});
