/**
 * 事件面板视图（战斗内 HTML UI 归位，2026-12-11）——「不期而遇」事件遮罩。
 *
 * ## 从哪来
 *
 * 旧写法在 `GameScene.openEventOverlay()` 里**每次打开**都做三件同步重活：
 *
 *  1. `list.innerHTML = ''` 把整个选项列表拍掉；
 *  2. 用 `createElement` 逐个现造按钮，再给每个按钮 `btn.onclick = ...` 挂闭包；
 *  3. 关面板时 `closeBtn.onclick = null`，下次打开又重挂一遍。
 *
 * 事件面板是「玩家点 E 才出现」的遮罩，打开那一帧同时还叠着 `sleepRenderGate()`
 * 起来的主循环休眠与入场动画——把节点构建塞进这一帧，等于让入场动画和 ~N 个新节点
 * 的首次布局抢同一帧。而且**选项内容在同一次事件里从不变化**，重建纯属浪费。
 *
 * ## 现在怎么做
 *
 * 与 `StatusPanelView` / `GearView` 同一套：
 *
 *  - 骨架（标题 / 说明 / 选项容器 / 结果 / 底部提示 / 关闭按钮）在构造函数里建**一次**。
 *    `index.html` 里已有这 6 个带 id 的节点，能复用就复用（不重复造、也不改 HTML）；
 *    只有在别处（如单测的裸容器）才自建一份同构骨架。
 *  - 选项按钮按稳定 `key` 缓存并**增量 patch**：数量变化只增删差额节点，
 *    文案/禁用态没变就一个字节都不写。
 *  - 点击用**一层**委托监听挂在遮罩上，只挂一次；不会再出现「打开 N 次挂 N 批监听」。
 *
 * ## 分工
 *
 * 视图只依赖 `EventSnapshot`（纯数据）与两个回调，不认识 GameScene / gameState /
 * 事件定义表：`optionAvailable()` 的判定、结算增量落地、数字键/Esc、`.show` 与淡出
 * 动画都留在 GameScene（那里才有事件上下文与音效）。
 */

export interface EventOptionView {
  /** 稳定 key：通常就是选项序号（1 起）。DOM 上用 `data-key` 承载，CSS 靠它画数字角标。 */
  key: string;
  /** 选项在 `EventSnapshot.options` 里的下标（0 起）。`onChoose` 回传的就是它。 */
  index: number;
  label: string;
  /** 明示代价等副文案；null 表示这个选项没有副文案（不是空字符串）。 */
  hint: string | null;
  /** 不可选时置灰：由场景侧用 `optionAvailable()` 算好，视图只负责画。 */
  disabled: boolean;
}

export interface EventSnapshot {
  title: string;
  flavor: string;
  /** 底部提示（打开时「点击选项 · 按 Esc 或「离开」关闭」，结算后换成离开提示） */
  foot: string;
  /** 结算结果文本（未结算为 ''） */
  result: string;
  options: EventOptionView[];
}

export interface EventViewHandlers {
  /** 选了第 index 个（0 起）选项；置灰选项不会回调。 */
  onChoose(index: number): void;
  /** 点「关闭」按钮（Esc / 数字键仍在场景侧处理）。 */
  onClose(): void;
}

/** 一个选项按钮的缓存句柄：节点引用 + 上次写入的值，用于「变了才写」。 */
interface OptionNode {
  root: HTMLButtonElement;
  label: HTMLElement;
  /** 副文案是**可选**子节点：没有 hint 的选项不该留一个空 span 撑行高。 */
  hint: HTMLElement | null;
  key: string;
  index: number;
  labelText: string;
  hintText: string;
  disabled: boolean;
}

/**
 * 只在文本真的变了时才写 DOM。
 * 写 `textContent` 会让该节点标脏并触发重排，重复写同一个值是纯浪费；
 * 返回「当前值」便于把缓存留在调用处，不必给字段多存一份。
 */
const setText = (el: HTMLElement, next: string, last: string): string =>
  el.textContent === next ? last : (el.textContent = next);

/**
 * 遮罩上「现任」的委托监听。
 *
 * 遮罩本身是 `index.html` 里的常驻节点（跨场景不销毁），而视图是「每个场景一份」。
 * 如果场景重建时再构造一份视图、再挂一层委托，旧场景的闭包就会留在遮罩上——
 * 点一下选项触发两处，而且旧那处拿的是已经结束的那局的状态。所以这里记住现任、
 * 构造时先摘掉上一任：**任何时刻遮罩上只有一层委托**。
 */
const liveDelegates = new WeakMap<HTMLElement, EventListener>();

export class EventPanelView {
  private readonly panel: HTMLElement;
  private readonly title: HTMLElement;
  private readonly flavor: HTMLElement;
  private readonly list: HTMLElement;
  private readonly result: HTMLElement;
  private readonly foot: HTMLElement;
  private readonly close: HTMLButtonElement;
  /** 选项节点按稳定 key 缓存：key 不变就复用同一个按钮（连监听也不用碰）。 */
  private readonly optionNodes = new Map<string, OptionNode>();
  private titleText = '';
  private flavorText = '';
  private resultText = '';
  private footText = '';

  constructor(private readonly overlay: HTMLElement, private readonly handlers: EventViewHandlers) {
    const doc = this.doc();

    // 面板容器：优先复用它（index.html 里 `.event-panel` 带 role/aria，重建会把无障碍语义弄丢）。
    const existingPanel = overlay.querySelector<HTMLElement>('.event-panel');
    this.panel = existingPanel ?? this.buildPanel();
    if (!existingPanel) this.overlay.appendChild(this.panel);

    // 只认「确实在遮罩里」的同 id 节点：否则别处同名 id 会把内容写到看不见的树上。
    const pick = <T extends HTMLElement>(id: string): T | null => {
      const found = doc.getElementById(id) as T | null;
      return found && this.overlay.contains(found) ? found : null;
    };

    this.title = pick<HTMLElement>('event-title') ?? this.build('h1', 'event-title', 'event-title');
    this.flavor = pick<HTMLElement>('event-flavor') ?? this.build('p', 'event-flavor', 'event-flavor');
    this.list = pick<HTMLElement>('event-options') ?? this.build('div', 'event-options', 'event-options');
    this.result =
      pick<HTMLElement>('event-result') ?? this.build('div', 'event-option-result', 'event-result');
    this.foot = pick<HTMLElement>('event-foot') ?? this.build('div', 'event-foot', 'event-foot');
    this.close = pick<HTMLButtonElement>('event-close') ?? this.buildClose();
    this.result.setAttribute('role', 'status');

    // 顺序与 index.html 保持一致；只有「缺节点/顺序被换过」时才真正动 DOM
    // （append 会搬动节点并重启该节点的 CSS 动画，正常路径下不该发生）。
    const order: HTMLElement[] = [this.title, this.flavor, this.list, this.result, this.foot, this.close];
    const sameOrder =
      this.panel.children.length === order.length && order.every((el, i) => this.panel.children[i] === el);
    if (!sameOrder) this.panel.append(...order);

    // 构造出的是**空骨架**：遮罩常驻，上一局/上一场景的文案与选项按钮可能还挂在上面。
    // 不先清掉的话，新视图的缓存是空的却去 `appendChild`，会和残留节点撞成重复选项。
    this.list.replaceChildren();
    this.title.textContent = '';
    this.flavor.textContent = '';
    this.result.textContent = '';
    this.foot.textContent = '';

    this.bindEvents();
  }

  private doc(): Document {
    return this.overlay.ownerDocument ?? document;
  }

  private buildPanel(): HTMLElement {
    const panel = this.doc().createElement('div');
    panel.className = 'event-panel';
    // 与 index.html 的标记对齐：遮罩是模态对话框，读屏需要知道标题在哪。
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'event-title');
    return panel;
  }

  private build(tag: string, className: string, id: string): HTMLElement {
    const el = this.doc().createElement(tag);
    el.className = className;
    el.id = id;
    return el;
  }

  private buildClose(): HTMLButtonElement {
    const btn = this.doc().createElement('button') as HTMLButtonElement;
    btn.type = 'button';
    btn.className = 'event-close';
    btn.id = 'event-close';
    btn.setAttribute('aria-label', '离开事件');
    btn.textContent = '关闭';
    return btn;
  }

  /**
   * 一层委托：遮罩上只保留这一个 click 监听，update() 多少次都不会新增。
   * 旧写法每次打开给每个选项挂 `onclick`、关闭时再逐个 `= null`，
   * 收益是零、监听器数量却随打开次数涨。
   */
  private bindEvents(): void {
    const previous = liveDelegates.get(this.overlay);
    if (previous) this.overlay.removeEventListener('click', previous);

    const delegate: EventListener = (event) => {
      const target = (event as MouseEvent).target as HTMLElement | null;
      const option = target?.closest?.<HTMLElement>('.event-option');
      if (option && this.list.contains(option)) {
        // 结算后按钮已被 disable：浏览器本身不派发点击，这里再兜一层，
        // 防止程序化 click() 或后代节点透传绕过「重复领收益」的防线。
        if ((option as HTMLButtonElement).disabled) return;
        const index = Number(option.dataset.index);
        if (Number.isInteger(index) && index >= 0) this.handlers.onChoose(index);
        return;
      }
      if (target?.closest?.('#event-close')) this.handlers.onClose();
    };

    this.overlay.addEventListener('click', delegate);
    liveDelegates.set(this.overlay, delegate);
  }

  /** 整块面板的增量更新：只写变化字段，节点按 key 复用。 */
  update(snapshot: EventSnapshot): void {
    this.titleText = setText(this.title, snapshot.title, this.titleText);
    this.flavorText = setText(this.flavor, snapshot.flavor, this.flavorText);
    this.resultText = setText(this.result, snapshot.result, this.resultText);
    this.footText = setText(this.foot, snapshot.foot, this.footText);
    this.updateOptions(snapshot.options);
    this.list.scrollTop = 0;
  }

  /**
   * 结算后的一次性收尾：写结果、换底部提示、禁用全部选项。
   *
   * 之所以不做成「结算后再调一次 update()」：结算时选项是否可选、
   * 事件上下文都已过期，重算一遍快照既浪费又容易和结算前的快照打架；
   * 这里只补丁三处必然变化的地方。下次打开时 `update()` 会按新快照把
   * 禁用态重新 patch 回来，所以不需要额外的「复位」入口。
   */
  settle(resultText: string, footText: string): void {
    this.resultText = setText(this.result, resultText, this.resultText);
    this.footText = setText(this.foot, footText, this.footText);
    for (const node of this.optionNodes.values()) {
      if (!node.disabled) {
        node.disabled = true;
        node.root.disabled = true;
      }
    }
  }

  private updateOptions(views: EventOptionView[]): void {
    const live = new Set<string>();
    for (const view of views) {
      live.add(view.key);
      let node = this.optionNodes.get(view.key);
      if (!node) {
        node = this.createOption(view);
        this.optionNodes.set(view.key, node);
        // 新建即入列：新 key 一定排在现有 key 之后（key 就是序号），所以直接追加即可。
        this.list.appendChild(node.root);
      }
      this.patchOption(node, view);
    }

    // 数量变少：只摘掉多出来的尾部节点，其余原样复用。
    for (const [key, node] of this.optionNodes) {
      if (live.has(key)) continue;
      if (node.root.parentElement === this.list) this.list.removeChild(node.root);
      this.optionNodes.delete(key);
    }
  }

  private createOption(view: EventOptionView): OptionNode {
    const doc = this.doc();
    const root = doc.createElement('button') as HTMLButtonElement;
    root.type = 'button';
    root.className = 'event-option';
    const label = doc.createElement('span');
    label.className = 'event-option-label';
    root.appendChild(label);
    return {
      root,
      label,
      hint: null,
      // 先填一份「与空节点相符」的缓存，让紧跟其后的 patch 走正常比较路径
      key: '',
      index: -1,
      labelText: '',
      hintText: '',
      disabled: false
    };
  }

  private patchOption(node: OptionNode, view: EventOptionView): void {
    if (node.key !== view.key) {
      // data-key 既给 CSS `::after { content: attr(data-key) }` 画数字角标，也是数字键的视觉对照
      node.root.dataset.key = view.key;
      node.key = view.key;
    }
    if (node.index !== view.index) {
      // data-index 是 0 起下标：委托监听靠它回传，避免再按 DOM 顺序反查（增删时空位会串）
      node.root.dataset.index = String(view.index);
      node.index = view.index;
    }
    node.labelText = setText(node.label, view.label, node.labelText);

    if (view.hint) {
      if (!node.hint) {
        const hint = this.doc().createElement('span');
        hint.className = 'event-option-hint';
        node.root.appendChild(hint);
        node.hint = hint;
      }
      node.hintText = setText(node.hint, view.hint, node.hintText);
    } else if (node.hint) {
      // 副文案消失（选项内容变化）：整个节点摘掉，不留空 span 占行高
      node.root.removeChild(node.hint);
      node.hint = null;
      node.hintText = '';
    }

    if (node.disabled !== view.disabled) {
      node.disabled = view.disabled;
      node.root.disabled = view.disabled;
    }
  }
}
