/**
 * 结算战报面板视图（战斗 HTML UI 归位清单第二项，2026-12-11）。
 *
 * ## 从哪来
 *
 * 原来 `GameScene.showRunReport()` 每次开战报都用模板字符串拼出整块面板，再
 * `panel.innerHTML = ...` 整段覆盖。战报是「每局必看」的一屏：标题 + 主数值 + 5~7 行明细
 * + 若干装备芯片 + 注脚 + 「继续」，而这份内容的绝大部分在两次战报之间根本没变。
 * 一次覆盖等于让浏览器重新解析整段 HTML、重新布局、重新给「继续」挂监听——玩家看到的
 * 就是结算页出现时那一帧的卡顿，而结算页恰好是「一局结束」最该顺滑的一刻。
 *
 * ## 现在怎么做
 *
 * 与 `StatusPanelView` / `GearView` 同一套：
 *  1. 骨架（标题/主数值/明细/装备/注脚/继续）在构造函数里建**一次**；
 *  2. `update()` 只写真正变了的那几个字段；明细行与装备芯片按 key 复用节点，
 *     数量变化时「多了补、少了移除」，位置不对才挪动；
 *  3. 「继续」用**一个**委托监听挂在面板上，update 多少次都不会重挂。
 *
 * 视图只认 `ReportSnapshot`（纯数据），不认识 GameScene / gameState：
 * 装备 id → 图标/名字/稀有度色、以及「total 行升格成 hero」都发生在场景侧，
 * 这里拿到的就是最终要显示的字符串。
 *
 * 什么不在这里：遮罩层的 `.show` / `.fade-out` / 退场动效、点暗区空白、
 * 键盘出口（Enter / Space / Esc）与焦点都挂在 `#report-overlay` 上，属于场景的
 * 开合语义，继续留在 GameScene；视图只负责保住 `#report-continue` 这个 id——
 * 场景仍在用 `getElementById('report-continue')` 找它聚焦。
 */

export interface ReportGearView {
  /** 已渲染好的图标 SVG 片段（尺寸由场景侧决定，这里不再拼） */
  iconSvg: string;
  name: string;
  /** 丢失装备：芯片划掉并在末尾加 ✕ */
  lost: boolean;
  /** 稀有度色，写进芯片的 `--gc`（CSS 用它取边框色） */
  color: string;
}

export interface ReportSnapshot {
  title: string;
  /** 写进 panel 的 --rc 变量（十六进制颜色） */
  colorHex: string;
  /** 「这一局最重要的一句话」：总行；没有就是 null */
  hero: { label: string; value: string } | null;
  /** 明细行（不含 total 行） */
  rows: Array<{ label: string; value: string }>;
  /** 装备进出芯片 */
  gears: ReportGearView[];
  /** 底部说明文本 */
  foot: string;
}

export interface ReportViewHandlers {
  /**
   * 点「继续」。视图不判断「这是第几次」：聚焦按钮上按 Enter/Space 会同时产生
   * keydown 与原生 click，幂等必须由场景侧唯一持有（那里还要区分「回大厅」与
   * 「只淡出」两条路径）。
   */
  onContinue(): void;
}

interface HeroNode {
  root: HTMLElement;
  value: HTMLElement;
  label: HTMLElement;
  valueText: string;
  labelText: string;
}

interface RowNode {
  root: HTMLElement;
  value: HTMLElement;
  valueText: string;
}

interface GearNode {
  root: HTMLElement;
  /** 上一次写进 innerHTML 的整段芯片标记（图标 + 名字 + ✕） */
  markup: string;
  lost: boolean;
  color: string;
}

const setText = (el: HTMLElement, next: string, last: string): string =>
  el.textContent === next ? last : (el.textContent = next);

const toggleClass = (el: HTMLElement, name: string, on: boolean): void => {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
};

/**
 * 同一 label / 同名装备可能在一屏里出现两次（例如两件同名装备一起丢失）。
 * 纯 label 当 key 会互相覆盖，所以再加一个出现序号；增减一条时只有它后面的 key 位移，
 * 前面的节点仍然复用。
 */
const occurrenceKey = (base: string, seen: Map<string, number>): string => {
  const nth = seen.get(base) ?? 0;
  seen.set(base, nth + 1);
  return `${base}\u0001${nth}`;
};

/*
 * 下面几个能力探测不是「为了抽象而抽象」：node 环境下的测试用
 * `tests/setup/dom-stub.ts` 里那套极简元素桩（只有 appendChild / classList /
 * setAttribute 等少量成员），而 `runReportKeyboard.test.ts` 更省，直接把
 * `#report-panel` 换成一个只有 `{ style, innerHTML }` 的普通对象、再去调用真实的
 * showRunReport。真实浏览器里 replaceChildren / insertBefore / remove /
 * style.setProperty 都存在，走标准路径；桩里缺失时不报错地退化，接线后既有战报
 * 测试不必为了一个视图去重写整块 DOM 桩。
 */
const replaceAll = (host: HTMLElement, nodes: Node[]): void => {
  const target = host as unknown as {
    replaceChildren?: (...children: Node[]) => void;
    appendChild?: (child: Node) => unknown;
  };
  if (typeof target.replaceChildren === 'function') {
    target.replaceChildren(...nodes);
    return;
  }
  // 连 appendChild 都没有的纯数据桩：骨架无处可挂，跳过即可（测试只断言事件语义）
  if (typeof target.appendChild !== 'function') return;
  while (host.firstChild) host.removeChild(host.firstChild);
  for (const node of nodes) host.appendChild(node);
};

const placeBefore = (parent: HTMLElement, node: Node, reference: Node | null): void => {
  const target = parent as unknown as {
    insertBefore?: (child: Node, ref: Node | null) => unknown;
    appendChild?: (child: Node) => unknown;
  };
  if (typeof target.insertBefore === 'function') target.insertBefore(node, reference);
  else if (typeof target.appendChild === 'function') target.appendChild(node);
};

const detach = (node: HTMLElement): void => {
  const target = node as unknown as { remove?: () => void; parentElement?: HTMLElement | null };
  if (typeof target.remove === 'function') {
    target.remove();
    return;
  }
  target.parentElement?.removeChild(node);
};

const setCssVar = (el: HTMLElement, name: string, value: string): void => {
  const style = el.style as unknown as { setProperty?: (property: string, value: string) => void } | undefined;
  if (style && typeof style.setProperty === 'function') style.setProperty(name, value);
};

export class ReportPanelView {
  private readonly title: HTMLElement;
  private readonly rowsBox: HTMLElement;
  private readonly gearsBox: HTMLElement;
  private readonly foot: HTMLElement;
  private readonly continueButton: HTMLButtonElement;
  private readonly rowNodes = new Map<string, RowNode>();
  private readonly gearNodes = new Map<string, GearNode>();
  private hero: HeroNode | null = null;
  private emptyGear: HTMLElement | null = null;
  private emptyGearAttached = false;
  private titleText = '';
  private footText = '';
  private colorHex = '';

  constructor(private readonly root: HTMLElement, private readonly handlers: ReportViewHandlers) {
    const doc = this.doc();
    // 骨架顺序与设计稿一致：标题 → 主数值（可能没有）→ 明细 → 装备 → 注脚 → 继续。
    // 主数值按需要才插入（见 updateHero），其余节点常驻，后续 update 只改内容。
    this.title = doc.createElement('div');
    this.title.className = 'report-title';
    this.title.id = 'report-title'; // index.html 的 aria-labelledby 指着它

    this.rowsBox = doc.createElement('div');
    this.rowsBox.className = 'report-rows';

    this.gearsBox = doc.createElement('div');
    this.gearsBox.className = 'report-gears';

    this.foot = doc.createElement('div');
    this.foot.className = 'report-foot';

    // id 必须保住：GameScene 仍用 getElementById('report-continue') 聚焦/查询
    this.continueButton = doc.createElement('button');
    this.continueButton.id = 'report-continue';
    this.continueButton.type = 'button';
    this.continueButton.textContent = '继 续';

    replaceAll(this.root, [this.title, this.rowsBox, this.gearsBox, this.foot, this.continueButton]);
    this.bindContinue();
  }

  private doc(): Document {
    return this.root.ownerDocument ?? document;
  }

  /**
   * 一层委托：点击落在面板任何位置都由这一个监听分派，只挂一次。
   * 旧实现每次 show 都新建按钮再 addEventListener，等于每局多一个闭包。
   */
  private bindContinue(): void {
    const target = this.root as unknown as { addEventListener?: unknown };
    if (typeof target.addEventListener === 'function') this.root.addEventListener('click', this.onClick);
  }

  private readonly onClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest?.<HTMLElement>('#report-continue');
    if (!button || !this.root.contains(button)) return;
    this.handlers.onContinue();
  };

  /** 更新整块战报：只写变化的字段，行/芯片按 key 复用。 */
  update(snapshot: ReportSnapshot): void {
    this.applyColor(snapshot.colorHex);
    this.titleText = setText(this.title, snapshot.title, this.titleText);
    this.updateHero(snapshot.hero);
    this.updateRows(snapshot.rows);
    this.updateGears(snapshot.gears);
    this.footText = setText(this.foot, snapshot.foot, this.footText);
    // 每次战报都是一局新的账：面板是滚动容器，上一局读到的滚动位置不该被继承，
    // 否则长战报第二次出现时直接停在半截，标题看不见。
    if (this.root.scrollTop !== 0) this.root.scrollTop = 0;
  }

  /**
   * 焦点交给唯一主出口。场景侧可以继续用 getElementById（id 保留着），
   * 也可以直接调这里，省一次 id 查询。
   */
  focusContinue(): boolean {
    const button = this.continueButton;
    if (!button || typeof button.focus !== 'function') return false;
    button.focus({ preventScroll: true });
    return true;
  }

  /**
   * 摘掉委托监听。面板是 index.html 里的常驻节点，场景 shutdown 若不调用这里，
   * 每局新建视图就会在同一块面板上叠一个监听（旧回调可能在下一局被误触）。
   */
  destroy(): void {
    const target = this.root as unknown as { removeEventListener?: unknown };
    if (typeof target.removeEventListener === 'function') this.root.removeEventListener('click', this.onClick);
  }

  private applyColor(colorHex: string): void {
    if (this.colorHex === colorHex) return;
    this.colorHex = colorHex;
    setCssVar(this.root, '--rc', colorHex);
  }

  /**
   * 主数值：「这一局最重要的一句话」。它是整页唯一的大字，明细只是它的注释，
   * 所以单独一层、且可以是 null（旧战报没有 total 行）。
   */
  private updateHero(hero: { label: string; value: string } | null): void {
    if (!hero) {
      if (this.hero) {
        detach(this.hero.root);
        this.hero = null;
      }
      return;
    }
    if (!this.hero) {
      const doc = this.doc();
      const root = doc.createElement('div');
      root.className = 'report-hero';
      const value = doc.createElement('b');
      const label = doc.createElement('span');
      // 顺序是「数值在前、标签在后」：CSS 用 `.report-panel > .report-hero` 作为直接子元素选择器，
      // 也必须直接挂在面板上，所以插在明细容器之前。
      root.appendChild(value);
      root.appendChild(label);
      placeBefore(this.root, root, this.rowsBox);
      this.hero = { root, value, label, valueText: '', labelText: '' };
    }
    this.hero.valueText = setText(this.hero.value, hero.value, this.hero.valueText);
    this.hero.labelText = setText(this.hero.label, hero.label, this.hero.labelText);
  }

  private updateRows(rows: Array<{ label: string; value: string }>): void {
    const seen = new Map<string, number>();
    const alive = new Set<string>();
    rows.forEach((view, index) => {
      const key = occurrenceKey(view.label, seen);
      alive.add(key);
      let node = this.rowNodes.get(key);
      if (!node) {
        const doc = this.doc();
        const root = doc.createElement('div');
        root.className = 'report-row';
        const label = doc.createElement('span');
        // key 里含 label，所以标签一生只写一次；变的是右边数值。
        label.textContent = view.label;
        const value = doc.createElement('b');
        root.appendChild(label);
        root.appendChild(value);
        node = { root, value, valueText: '' };
        this.rowNodes.set(key, node);
        this.rowsBox.appendChild(root);
      }
      node.valueText = setText(node.value, view.value, node.valueText);
      // 顺序：只在位置不对时插入，避免每次 update 都 appendChild 触发重排
      const at = this.rowsBox.children[index] ?? null;
      if (at !== node.root) placeBefore(this.rowsBox, node.root, at);
    });
    // 少了的行：移出 DOM 并丢掉缓存（战报是一次性呈现，下一局的标签完全不同）
    for (const [key, node] of this.rowNodes) {
      if (alive.has(key)) continue;
      detach(node.root);
      this.rowNodes.delete(key);
    }
  }

  private updateGears(gears: ReportGearView[]): void {
    if (gears.length === 0) {
      // 空态也是设计的一部分：一行虚线芯片写明「无装备进出」，而不是留一块空白
      this.showEmptyGear();
      this.retainGears(new Set());
      return;
    }
    this.hideEmptyGear();
    const seen = new Map<string, number>();
    const alive = new Set<string>();
    gears.forEach((view, index) => {
      const key = occurrenceKey(`${view.name}|${view.lost ? 1 : 0}|${view.color}`, seen);
      alive.add(key);
      let node = this.gearNodes.get(key);
      if (!node) {
        node = this.createGearChip(view);
        this.gearNodes.set(key, node);
      }
      this.patchGearChip(node, view);
      const at = this.gearsBox.children[index] ?? null;
      if (at !== node.root) placeBefore(this.gearsBox, node.root, at);
    });
    this.retainGears(alive);
  }

  private createGearChip(view: ReportGearView): GearNode {
    const doc = this.doc();
    const root = doc.createElement('span');
    root.className = 'report-gear';
    const node: GearNode = { root, markup: '', lost: view.lost, color: '' };
    // 初始态先写一次「丢失」类与色值；后续由 patch 只写变化项。
    toggleClass(root, 'lost', view.lost);
    this.gearsBox.appendChild(root);
    return node;
  }

  private patchGearChip(node: GearNode, view: ReportGearView): void {
    const gearChip = node.root;
    // 芯片 = 图标 SVG + 名字 + 丢失 ✕ 的一整段叶子标记：只有一个 span 要改，
    // 逐段 compare 反而更贵，缓存整段字符串比较即可（图标是叶子，不涉及子节点更新）。
    const markup = `${view.iconSvg} ${view.name}${view.lost ? ' ✕' : ''}`;
    if (node.markup !== markup) {
      gearChip.innerHTML = markup;
      node.markup = markup;
    }
    if (node.lost !== view.lost) {
      toggleClass(gearChip, 'lost', view.lost);
      node.lost = view.lost;
    }
    if (node.color !== view.color) {
      setCssVar(gearChip, '--gc', view.color);
      node.color = view.color;
    }
  }

  private showEmptyGear(): void {
    if (!this.emptyGear) {
      const doc = this.doc();
      const chip = doc.createElement('span');
      chip.className = 'report-gear none';
      chip.textContent = '无装备进出';
      this.emptyGear = chip;
    }
    if (this.emptyGearAttached) return;
    this.gearsBox.appendChild(this.emptyGear);
    this.emptyGearAttached = true;
  }

  private hideEmptyGear(): void {
    if (!this.emptyGearAttached) return;
    if (this.emptyGear) detach(this.emptyGear);
    this.emptyGearAttached = false;
  }

  /** 不在本屏的芯片移出 DOM 并丢弃缓存：下一局的装备集合与这一局无关。 */
  private retainGears(alive: Set<string>): void {
    for (const [key, node] of this.gearNodes) {
      if (alive.has(key)) continue;
      detach(node.root);
      this.gearNodes.delete(key);
    }
  }
}
