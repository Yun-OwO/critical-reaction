/**
 * 三选一（祝福）遮罩视图 —— **构建一次 + 节点缓存 + 增量 patch + 一层委托**。
 *
 * ## 从哪来
 *
 * 原来 `GameScene.showUpgradeSelection()` 每次都 `cards.innerHTML = ''` 清空、
 * 再给每张卡 `document.createElement` + `card.innerHTML = \`...\`` 拼整段标记、
 * 最后 `card.addEventListener('click', ...)` 逐张挂闭包。所以：
 *
 *  - 每清空一次房间就重付「3 张卡的首帧样式/布局 + 3 个新闭包」；
 *  - 卡片里的名字/描述/稀有度**全是字符串插值**，一处拼接写错就是可见的乱版；
 *  - `#upgrade-skip` 的点击是 `onclick =` 直接赋值，和 GameScene 的整数键回调
 *    各管一条路径，退出时没人统一收口。
 *
 * ## 现在怎么做
 *
 * 与 `StatusPanelView` / `GearView` 同一套约定：
 *
 *  1. 视图只认 `UpgradeCardView`（纯数据），不认识 GameScene / gameState——
 *     文案、稀有度名、学派色、图标 SVG 全部由调用方算好后传进来；
 *  2. 卡片容器 `#upgrade-cards` 与卡节点按 `index` 缓存复用，`update()` 只写
 *     真正变了的字段（先比较再写）；数量变少时从**尾部**删节点（见 update 注释）；
 *  3. 交互只有一层委托，挂在 overlay 上，同时处理 `.upgrade-card` 与 `#upgrade-skip`；
 *  4. 图标与「替换/强化」提示是叶子节点（整段写 innerHTML 也不会毁掉结构），
 *     名字、稀有度、槽位名一律 `textContent`；**描述是唯一例外**：它可能是
 *     `formatBoonDescHtml()` 的产物（先转义、再给特殊名词包 `<span class="kw">`），
 *     由调用方通过 `descHtml` 传入，视图只负责写 innerHTML。
 *
 * ## 必须留在 GameScene 的东西（视图不接管）
 *
 *  - `upgradeSelectionActive` / `boonOverlayEpoch` / 抽卡（`rollBoonChoices`）；
 *  - 遮罩开合的时序：`sleepRenderGate()` → 建卡 → `.show` → `clearMotion` →
 *    `restartStaticAnimations` → 音效；关闭时的 `playOut(overlay, 'fade')` 与 epoch 守卫；
 *  - 数字键 1/2/3 直选与 Esc 跳过（window 级 keydown + 活跃标志守卫）；
 *  - 选卡后的游戏逻辑（强化/替换/觉醒、`#upgrade-get` 异层提示、Phaser 侧特效）。
 *
 * 视图只负责：标题/副标题文案、三张卡的标记与增量更新、选中态的 `selected` /
 * `not-selected` 类、以及把「点了第几张卡 / 点了跳过」回吐成回调。
 */

/** 标题区（学派名 + 学派图标 + 流光色 + 副标题整句）。 */
export interface UpgradeHeaderView {
  /** 学派名（标题文字部分） */
  schoolName: string;
  /** 学派图标 SVG 片段（由调用方用 iconSvg() 生成好传进来） */
  schoolIconSvg: string;
  /** 学派主色，写进 `--school-color`（标题字色） */
  schoolColor: string;
  /** 学派辉光色，写进 `--school-glow`（标题 text-shadow） */
  schoolGlow: string;
  /** 副标题整句：「选择一项祝福」/「选择一项祝福 · 本局禁用：…」 */
  subtitle: string;
}

export interface UpgradeCardView {
  index: number;
  /** 学派图标 SVG 片段（由调用方用 iconSvg() 生成好传进来） */
  schoolIconSvg: string;
  name: string;
  /** 同名祝福升级时的 `Lv.N` 文本；没有则 null */
  levelTag: string | null;
  rarityLabel: string;
  rarityColor: string;
  /** 描述（纯文本，未给 html 时的回退） */
  desc: string;
  /**
   * 带特殊名词标记的描述 HTML（`formatBoonDescHtml()` / `linkKeywords()` 的产物）。
   * **必须已转义**——视图只写 innerHTML，不会再 sanitize。
   */
  descHtml?: string;
  /**
   * 「替换」提示的**内容**片段（没有则 null）。
   *
   * 外壳 `<div class="card-replace">` 由视图提供，调用方只给里面的东西，
   * 例如 `替换 武器：旧名` 或 `<span style="color:#5CFFB1">强化 → Lv.3</span>`
   * （颜色靠内联 style，旧实现就是这么写的）。
   */
  replaceHtml: string | null;
  slotIconSvg: string;
  slotName: string;
  /** 不可选原因（null = 可选）；不可选时按钮 disabled */
  disabled: boolean;
  /**
   * 学派主色，写进 `--card-color`（卡片边框、顶部图标、::before 侧条都吃它）。
   *
   * 为什么必须单独给：卡片主题色是**学派色**（SCHOOL_COLORS[..].light），
   * 和下方的稀有度色块（`rarityColor`）是两套颜色。用稀有度色冒充学派色
   * 会让同一学派在不同稀有度下变一种颜色，卡片的「学派归属」线索就没了。
   */
  schoolColor: string;
  /** 学派辉光色，写进 `--card-glow`（hover 时的外发光/内阴影） */
  schoolGlow: string;
}

export interface UpgradeViewHandlers {
  onSelect(index: number): void;
  onSkip(): void;
}

/** 一张卡的节点缓存：元素 + 上一次写进去的值（值没变就不碰 DOM）。 */
interface CardNode {
  root: HTMLButtonElement;
  icon: HTMLElement;
  nameLeaf: HTMLElement;
  level: HTMLElement;
  rarity: HTMLElement;
  desc: HTMLElement;
  replace: HTMLElement;
  slotGlyph: HTMLElement;
  slotName: HTMLElement;
  schoolIconSvg: string;
  slotIconSvg: string;
  nameText: string;
  levelTag: string | null;
  rarityText: string;
  descText: string;
  /** 上一次写入的「带关键字标记」描述：null 表示当前是纯文本模式 */
  descHtml: string | null;
  replaceHtml: string | null;
  slotNameText: string;
  disabled: boolean;
}

const setText = (el: HTMLElement, next: string, last: string): string =>
  el.textContent === next ? last : (el.textContent = next);

const toggleClass = (el: HTMLElement, name: string, on: boolean): void => {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
};

/** CSS 变量只在值真的变了才写：`update()` 每次开面板都会跑三张卡。 */
const setVar = (el: HTMLElement, name: string, value: string): void => {
  if (el.style.getPropertyValue(name) === value) return;
  el.style.setProperty(name, value);
};

/**
 * overlay → 当前挂在上面的委托监听。
 *
 * `#upgrade-overlay` 是**跨场景常驻**的 DOM（index.html 里就一份）：GameScene 每次
 * 死亡重启都会新建一个视图实例，如果每个实例都直接 `addEventListener`，点一次卡
 * 就会命中 N 个闭包——其中 N-1 个来自已销毁的场景，会把 `onSelect` 回吐给死场景。
 * 用 WeakMap 记住「当前活着的那个监听」，新实例挂载前先把旧的摘掉。
 */
const clickBindings = new WeakMap<HTMLElement, EventListener>();

export class UpgradePanelView {
  private readonly doc: Document;
  private readonly overlay: HTMLElement;
  private readonly handlers: UpgradeViewHandlers;
  private readonly container: HTMLElement;
  private readonly titleEl: HTMLElement | null;
  private readonly subtitleEl: HTMLElement | null;
  /** 卡片节点按 index 缓存：同一位置复用，不重建 */
  private readonly nodes: CardNode[] = [];
  private titleIcon: HTMLElement | null = null;
  private titleName: HTMLElement | null = null;
  private titleText = '';
  private subtitleText = '';
  private selected: number | null = null;

  /**
   * 一层委托：卡片与跳过按钮共用这一个监听，挂在 overlay 上、只挂一次。
   * 只认两种目标：`#upgrade-skip`（跳过）与 `.upgrade-card`（带 data-index 的选卡）。
   */
  private readonly onClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const skip = target.closest<HTMLElement>('#upgrade-skip');
    if (skip && this.overlay.contains(skip)) {
      this.handlers.onSkip();
      return;
    }
    const card = target.closest<HTMLElement>('.upgrade-card');
    if (!card || !this.overlay.contains(card)) return;
    // 不可选的卡已经 `disabled`（浏览器不会给禁用控件派发 click），这里再守一道：
    // 合成事件 / 未来新增的可点区域都绕不过「不可选」。
    if ((card as HTMLButtonElement).disabled) return;
    const raw = card.dataset.index;
    if (raw === undefined || raw === '') return;
    const index = Number(raw);
    if (!Number.isInteger(index) || index < 0 || index >= this.nodes.length) return;
    this.handlers.onSelect(index);
  };

  constructor(overlay: HTMLElement, handlers: UpgradeViewHandlers) {
    this.doc = overlay.ownerDocument ?? document;
    this.overlay = overlay;
    this.handlers = handlers;
    this.titleEl = overlay.querySelector<HTMLElement>('#upgrade-title');
    this.subtitleEl = overlay.querySelector<HTMLElement>('#upgrade-subtitle');

    // 容器标记本来就在 index.html 里（`#upgrade-cards`）；找不到时补一个同 id 的，
    // 保证老构建/测试桩下视图仍可用，且 CSS 选择器仍然命中。
    const existing = overlay.querySelector<HTMLElement>('#upgrade-cards');
    if (existing) {
      this.container = existing;
    } else {
      this.container = this.doc.createElement('div');
      this.container.id = 'upgrade-cards';
      overlay.appendChild(this.container);
    }
    // 节点缓存属于本实例：上一个场景实例（restart 后）可能留下同名卡片节点，
    // 它们的闭包/缓存都已作废，这里一次性清掉，之后只由本实例的 update() 增删。
    this.container.replaceChildren();

    // 只保留一个活着的监听：先把上一个实例（上一个场景）挂在同一个 overlay 上的摘掉。
    const previous = clickBindings.get(this.overlay);
    if (previous) this.overlay.removeEventListener('click', previous);
    this.overlay.addEventListener('click', this.onClick);
    clickBindings.set(this.overlay, this.onClick);
  }

  /**
   * 场景收口（`SHUTDOWN`）时可调：摘掉委托监听。
   * 不调也不会越积越多（上面的 WeakMap 保证了同一个 overlay 只有一个活监听），
   * 但显式摘掉能让已销毁场景的闭包立刻可回收。
   */
  destroy(): void {
    if (clickBindings.get(this.overlay) !== this.onClick) return;
    this.overlay.removeEventListener('click', this.onClick);
    clickBindings.delete(this.overlay);
  }

  /**
   * 更新三张卡：按 index 复用节点、只 patch 变化的字段。
   *
   * 为什么只在**尾部**增删就够了：缓存的键就是位置（index），节点总是按 0..n-1
   * 的顺序创建、按同一顺序 append；数量变少时从尾部 truncate——中间永远不会
   * 出现「位置对不上」的节点，所以不需要每次 update 都做 insertBefore 重排。
   */
  update(cards: UpgradeCardView[]): void {
    for (let i = 0; i < cards.length; i += 1) {
      let node = this.nodes[i];
      if (!node) {
        node = this.createCard();
        this.nodes[i] = node;
        this.container.appendChild(node.root);
      }
      this.patchCard(node, cards[i]);
    }
    // 多出来的旧卡（3 张 → 2 张，或一次空快照）：DOM 与缓存一起收掉
    for (let i = this.nodes.length - 1; i >= cards.length; i -= 1) {
      const node = this.nodes[i];
      if (node.root.parentElement === this.container) this.container.removeChild(node.root);
      this.nodes.pop();
    }
    // 上一轮选中动画的 `selected` / `not-selected` 会残留 CSS 的 `pointer-events:none`
    // （index.html 里这两条规则都写了），一旦退场收口被 epoch 守卫跳过，卡片就再也点不动。
    // 打开面板时属于「全新一轮选择」，无条件清掉这两个类。
    this.setSelection(null);
    this.container.scrollTop = 0;
  }

  /** 标题/副标题：学派名 + 学派图标 + 学派色，副标题整句由调用方拼好。 */
  setHeader(header: UpgradeHeaderView): void {
    if (this.titleEl) {
      const { icon, name } = this.ensureTitleNodes(this.titleEl);
      // 学派图标是叶子节点：调用方已经把 iconSvg() 的结果拼成片段
      if (icon.dataset.svg !== header.schoolIconSvg) {
        icon.innerHTML = header.schoolIconSvg;
        icon.dataset.svg = header.schoolIconSvg;
      }
      this.titleText = setText(name, header.schoolName, this.titleText);
      setVar(this.titleEl, '--school-color', header.schoolColor);
      setVar(this.titleEl, '--school-glow', header.schoolGlow);
    }
    if (this.subtitleEl) {
      this.subtitleText = setText(this.subtitleEl, header.subtitle, this.subtitleText);
    }
  }

  /**
   * 选中态：命中的那张 `selected`（缩放消失），其余 `not-selected`（淡出）。
   * `null` 同时清掉两者——退场结束后由调用方调一次，替代原来的
   * `document.querySelectorAll('.upgrade-card')` 全局选择。
   */
  setSelection(index: number | null): void {
    this.selected = index;
    this.nodes.forEach((node, i) => {
      const isHit = index !== null && i === index;
      toggleClass(node.root, 'selected', isHit);
      toggleClass(node.root, 'not-selected', index !== null && !isHit);
    });
  }

  /** 当前选中的卡序号（null = 没有选中）。 */
  get selection(): number | null {
    return this.selected;
  }

  /** 当前缓存里的卡片数量（打开期间 = 本轮选项数）。 */
  get cardCount(): number {
    return this.nodes.length;
  }

  /**
   * 第 index 张卡是否不可选。数字键 1/2/3 直选走的是 GameScene 的 window 监听，
   * 不经过按钮的 `disabled`，所以那条路径必须用这里问一次。
   */
  isDisabled(index: number): boolean {
    return this.nodes[index]?.disabled ?? false;
  }

  /**
   * 标题节点：`<span class="upgrade-title-icon">SVG</span><span class="upgrade-title-name">学派名</span>`。
   * 与卡片同理——图标是叶子，文字是独立叶子，两者各自只写自己的那份。
   *
   * 为什么延迟到 setHeader 才建：若调用方暂时仍把标题写在 GameScene 里
   * （`title.innerHTML = ...`），它会把这里的节点换掉；下次 setHeader 时重新挂回去
   * 即可（节点复用，不重建），不会出现「写进已脱离文档的节点、页面没反应」的静默失败。
   */
  private ensureTitleNodes(title: HTMLElement): { icon: HTMLElement; name: HTMLElement } {
    let icon = this.titleIcon;
    let name = this.titleName;
    if (!icon || !name) {
      icon = this.doc.createElement('span');
      icon.className = 'upgrade-title-icon';
      // 与卡片里的图标宿主同理：`#upgrade-title` 是 `inline-flex`，旧标记的 svg 是
      // 直接的 flex 项。宿主不产生盒子，svg 才仍然按 20×20 参与排版（否则
      // 行盒基线会给标题多加几像素下伸部）。
      icon.style.display = 'contents';
      name = this.doc.createElement('span');
      name.className = 'upgrade-title-name';
      this.titleIcon = icon;
      this.titleName = name;
    }
    if (icon.parentElement !== title || name.parentElement !== title) title.replaceChildren(icon, name);
    return { icon, name };
  }

  /**
   * 建一张卡的骨架（只做一次）。
   *
   * 用 `button` 而不是旧实现的 `div`：卡片本来就是「点它做选择」的控件，
   * 原生 `disabled` 就是「不可选」的正确表达（键盘/读屏/`:disabled` 样式全免费），
   * 也让 `uiSound.classifyUiTarget()` 的 `button` 分支能命中。
   * 代价是 button 带了一身 UA 样式（字体不继承、默认 13.33px、border-box），
   * 所以 `createCard()` 里显式把 `font` 与 `box-sizing` 拉回和 div 一致。
   */
  private createCard(): CardNode {
    const doc = this.doc;
    const make = (tag: 'div' | 'span', className: string): HTMLElement => {
      const el = doc.createElement(tag);
      el.className = className;
      return el;
    };
    /**
     * 「图标宿主」：只用来承接调用方给好的 SVG 片段，自身不产生盒子。
     *
     * `display: contents` 让宿主里的 `<svg>` 直接成为 `.card-slot-icon` 的 flex 项，
     * 布局层级与旧标记（`<svg>` + `<span>` 两个子节点）完全一致。少了这一步，
     * 外层变成「一个 inline span 里包着 svg」——同行盒的基线会给行高多加约 2px
     * 的下伸部（真机实测槽位行 20→22px）。项目里针对槽位图标的规则全部是
     * 后代选择器（`.upgrade-card .card-slot-icon svg`），所以多一层宿主不影响命中。
     */
    const host = (tag: 'div' | 'span', className: string): HTMLElement => {
      const el = make(tag, className);
      el.style.display = 'contents';
      return el;
    };

    const root = doc.createElement('button');
    root.type = 'button';
    root.className = 'upgrade-card';
    // button 的 UA 样式带 system-ui 字体与 13.33px 字号，且**不继承**页面字体：
    // 旧实现是 div，整张卡的字体/字号都由外层继承而来。`font: inherit` 一次性对齐
    // family/size/weight/line-height——`font-size` 尤其要紧，`.card-slot-icon` 等
    // 子元素的行高是从它算出来的（实测默认 button 字号会把卡片撑高 30px）。
    root.style.font = 'inherit';
    // 同理再对齐一个 UA 差异：`<button>` 默认 `box-sizing: border-box`，旧实现的
    // `<div>` 是 `content-box`。这一条在 `.upgrade-card { max-width: 300px }` 下
    // 不是纸面差异——border-box 会让卡片外框正好 300px，content-box 是 300 + 内边距
    // + 边框 ≈ 330px。实测差这 30px 会让描述多折两行，卡片自然高度 186→213px。
    root.style.boxSizing = 'content-box';

    const icon = make('div', 'card-icon-top');

    // 名字拆成「文本叶子 + 等级叶子」：等级标签要单独变色/单独显隐，
    // 若直接对 `.card-name` 写 textContent 会把标签一起抹掉。
    // 两个叶子之间留字面空格：旧标记是「名字 <span>Lv.N</span>」，空格是文案的一部分。
    const nameBox = make('div', 'card-name');
    const nameLeaf = make('span', 'card-name-text');
    const level = make('span', 'card-level');
    level.style.color = '#5CFFB1'; // 与旧标记一致：升级标签的薄荷色（= --cr-spring）
    level.hidden = true;
    nameBox.append(nameLeaf, doc.createTextNode(' '), level);

    const rarity = make('div', 'card-rarity');
    rarity.style.color = '#06111d'; // 与旧标记一致：稀有度色块上压深底字

    const desc = make('div', 'card-desc');
    // 「替换」提示块的外壳由视图提供（`.card-replace`），调用方只给**里面的内容**，
    // 于是这块既能整段换掉（innerHTML 只写在叶子上），又不需要隐藏时发明 display 值：
    // `hidden` 走的是浏览器默认的 display:none，不会被内联样式顶掉。
    const replace = make('div', 'card-replace');
    replace.hidden = true;

    const slot = make('div', 'card-slot-icon');
    const slotGlyph = host('span', 'card-slot-glyph');
    const slotName = make('span', 'card-slot-name');
    slot.append(slotGlyph, slotName);

    root.append(icon, nameBox, rarity, desc, replace, slot);

    return {
      root,
      icon,
      nameLeaf,
      level,
      rarity,
      desc,
      replace,
      slotGlyph,
      slotName,
      schoolIconSvg: '',
      slotIconSvg: '',
      nameText: '',
      levelTag: null,
      rarityText: '',
      descText: '',
      descHtml: null,
      replaceHtml: null,
      slotNameText: '',
      disabled: false
    };
  }

  private patchCard(node: CardNode, view: UpgradeCardView): void {
    // 委托监听靠 data-index 反查是第几张卡；节点按 index 缓存，位置即身份。
    if (node.root.dataset.index !== String(view.index)) node.root.dataset.index = String(view.index);

    // 卡片主题 = 学派色（边框 / 顶部图标 / ::before 侧条），不是稀有度色
    setVar(node.root, '--card-color', view.schoolColor);
    setVar(node.root, '--card-glow', view.schoolGlow);
    // `--rarity-color`：旧实现也写了同一个变量。index.html 目前**没有消费点**
    // （稀有度是靠 `.card-rarity` 的内联背景呈现的），保留写入是为了样式侧
    // 想接管稀有度主题时不用再改 JS——它是个预留口，不是死代码。
    setVar(node.root, '--rarity-color', view.rarityColor);

    if (node.schoolIconSvg !== view.schoolIconSvg) {
      node.icon.innerHTML = view.schoolIconSvg; // 叶子节点：学派图标 SVG 片段
      node.schoolIconSvg = view.schoolIconSvg;
    }

    node.nameText = setText(node.nameLeaf, view.name, node.nameText);
    if (node.levelTag !== view.levelTag) {
      const tag = view.levelTag;
      node.level.hidden = tag === null;
      node.level.textContent = tag ?? '';
      node.levelTag = tag;
    }

    node.rarityText = setText(node.rarity, view.rarityLabel, node.rarityText);
    if (node.rarity.style.backgroundColor !== view.rarityColor) node.rarity.style.backgroundColor = view.rarityColor;

    // 描述里的特殊名词要能悬停解释（用户 2026-12-12「像杀戮尖塔一样」）：
    // 调用方给的是 `formatBoonDescHtml` 的产物——**先转义再加 `<span class="kw">`**，
    // 所以这里写 innerHTML 仍然是安全的；没给 html 时退回纯文本，保证旧调用方不受影响。
    if (view.descHtml) {
      if (node.descHtml !== view.descHtml) {
        node.desc.innerHTML = view.descHtml;
        node.descHtml = view.descHtml;
        node.descText = view.desc;
      }
    } else {
      if (node.descHtml !== null) {
        node.desc.textContent = '';
        node.descHtml = null;
      }
      node.descText = setText(node.desc, view.desc, node.descText);
    }

    if (node.replaceHtml !== view.replaceHtml) {
      const html = view.replaceHtml;
      node.replace.hidden = html === null;
      // 叶子节点：「替换 X：Y」/「强化 → Lv.N」/「已满级」三种文案的**内容**由调用方给
      // （颜色用内联 style，旧实现就是这么写的），外壳 `.card-replace` 是本视图的。
      if (html === null) node.replace.textContent = '';
      else node.replace.innerHTML = html;
      node.replaceHtml = html;
    }

    if (node.slotIconSvg !== view.slotIconSvg) {
      node.slotGlyph.innerHTML = view.slotIconSvg; // 叶子节点：槽位图标 SVG 片段
      node.slotIconSvg = view.slotIconSvg;
    }
    node.slotNameText = setText(node.slotName, view.slotName, node.slotNameText);

    if (node.disabled !== view.disabled) {
      node.root.disabled = view.disabled;
      if (view.disabled) node.root.setAttribute('aria-disabled', 'true');
      else node.root.removeAttribute('aria-disabled');
      node.disabled = view.disabled;
    }
  }
}
