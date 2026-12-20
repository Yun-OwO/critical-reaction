/**
 * 状态/角色面板视图（战斗内 HTML UI 归位第一项，2026-12-11）。
 *
 * ## 从哪来
 *
 * 原来整块面板由 `GameScene.buildStatusPanel()` 用模板字符串拼出来，而且**每次重建都
 * 重新挂一遍监听**（4 个槽位 + 8 个携带格 × click/dragstart/dragover/dragleave/drop）。
 * 打开一局第一次按 Tab 时，浏览器要同时付「约 200 节点首次布局 + 首次绘制 + 挂 ~40 个监听」，
 * 这就是战斗里「按 Tab 卡一下」的来源。
 *
 * ## 现在怎么做
 *
 * 与 `GearView` 同一套：标记写进 `index.html` 的 `<template>`，代码只 clone + 填值；
 * 节点按稳定 key 缓存并**增量 patch**；交互用**一层委托监听**（挂在容器上，只挂一次）。
 *
 * 视图只依赖 `StatusSnapshot`（纯数据），不认识 GameScene / gameState——
 * 数据由场景侧收集后传进来，交互通过 `StatusViewHandlers` 回调出去。
 */

import type { GearSlot } from '../game/data/gear';

export interface StatusSlotView {
  slot: GearSlot;
  /** 栅格位置（2×2 环绕角色） */
  area: string;
  /** 装备名或槽位名 */
  name: string;
  /** 稀有度：空槽为 null */
  rarity: string | null;
  rarityColor: string;
  rarityName: string;
  iconSvg: string;
  itemId: string | null;
}

export interface StatusCellView {
  /** 携带格内序号（空格为 null） */
  index: number | null;
  gearId: string | null;
  rarity: string | null;
  name: string;
  iconSvg: string;
}

export interface StatusPrimaryView {
  label: string;
  value: string;
  tone: string;
}

export interface StatusRowView {
  label: string;
  value: string;
}

export interface StatusBoonView {
  iconSvg: string;
  name: string;
  level: number;
}

export interface StatusSnapshot {
  slots: StatusSlotView[];
  primary: StatusPrimaryView[];
  attrs: StatusRowView[];
  carried: StatusCellView[];
  carriedCapacity: number;
  boons: StatusBoonView[];
  boonCapacity: number;
  disabledNote: string;
  /** 详情行的初始文案 */
  detail: string;
}

export interface StatusViewHandlers {
  /** 点携带格（选中/卸下） */
  onCellClick(index: number, point: { x: number; y: number }): void;
  /** 点槽位 */
  onSlotClick(slot: GearSlot): void;
  /** 点携带区空白（卸下选中槽位） */
  onGridClick(): void;
  /** 拖放：把携带格 index 穿到 slot */
  onDropItemOnSlot(index: number, slot: GearSlot): void;
  /** 拖放：把槽位 itemSlot 卸到携带区 */
  onDropSlotOnGrid(itemSlot: GearSlot): void;
}

interface SlotNode {
  root: HTMLButtonElement;
  icon: HTMLElement;
  name: HTMLElement;
  tag: HTMLElement;
  nameText: string;
  tagText: string;
  rarity: string | null;
  selected: boolean;
  dropTarget: boolean;
}

interface CellNode {
  root: HTMLButtonElement;
  icon: HTMLElement;
  gearId: string | null;
  iconSvg: string;
  rarity: string | null;
  selected: boolean;
}

const setText = (el: HTMLElement, next: string, last: string): string =>
  el.textContent === next ? last : (el.textContent = next);

const toggleClass = (el: HTMLElement, name: string, on: boolean): void => {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
};

export class StatusPanelView {
  private readonly inv: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly primaryBox: HTMLElement;
  private readonly attrsBox: HTMLElement;
  private readonly carriedTitle: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly boonTitle: HTMLElement;
  private readonly boons: HTMLElement;
  private readonly notes: HTMLElement;
  private readonly slotNodes = new Map<GearSlot, SlotNode>();
  private readonly cellNodes = new Map<number, CellNode>();
  private readonly primaryNodes = new Map<string, { root: HTMLElement; value: HTMLElement; valueText: string }>();
  private readonly attrNodes = new Map<string, { root: HTMLElement; value: HTMLElement; valueText: string }>();
  private boonKey: string | null = null;
  private detailText = '';
  private carriedTitleText = '';
  private boonTitleText = '';
  private notesText = '';
  private selectedItem: number | null = null;
  private selectedSlot: GearSlot | null = null;

  constructor(private readonly root: HTMLElement, private readonly handlers: StatusViewHandlers) {
    const doc = this.doc();
    this.inv = doc.createElement('div');
    this.inv.className = 'inv';

    const left = doc.createElement('section');
    left.className = 'inv-left';
    this.stage = doc.createElement('div');
    this.stage.className = 'inv-stage';

    const char = doc.createElement('div');
    char.className = 'inv-char';
    char.id = 'inv-char';
    const img = doc.createElement('img');
    img.src = './assets/sprites/actors/hydrogen-core.svg';
    img.alt = '角色';
    char.appendChild(img);

    this.primaryBox = doc.createElement('div');
    this.primaryBox.className = 'inv-primary';
    this.attrsBox = doc.createElement('div');
    this.attrsBox.className = 'inv-attrs';
    left.append(this.stage, this.primaryBox, this.attrsBox);

    const right = doc.createElement('section');
    right.className = 'inv-right';
    this.carriedTitle = doc.createElement('h2');
    this.grid = doc.createElement('div');
    this.grid.className = 'inv-grid';
    this.grid.id = 'inv-grid';
    this.detail = doc.createElement('div');
    this.detail.className = 'inv-detail';
    this.detail.id = 'inv-detail';
    this.detail.setAttribute('aria-live', 'polite');
    const sep = doc.createElement('div');
    sep.className = 'inv-sep';
    this.boonTitle = doc.createElement('h2');
    this.boons = doc.createElement('div');
    this.boons.className = 'status-boons';
    this.notes = doc.createElement('div');
    this.notes.className = 'status-notes';
    right.append(this.carriedTitle, this.grid, this.detail, sep, this.boonTitle, this.boons, this.notes);

    this.inv.append(left, right);
    this.root.replaceChildren(this.inv);
    this.bindEvents();
  }

  private doc(): Document {
    return this.root.ownerDocument ?? document;
  }

  /**
   * 一层委托：click/dragstart/dragover/dragleave/drop 全部挂在 `.inv` 上，只挂一次。
   * 重建多少次都不会累加监听（旧实现每次重建重挂约 40 个）。
   *
   * 处理函数存成字段而不是匿名闭包：`.inv` / `#status-panel-body` 是 index.html 里的
   * **常驻节点**，场景重开时新实例会再挂一遍；匿名闭包摘不掉，上一局的视图就成了
   * 幽灵监听（点一次槽位回吐 N 次回调，N-1 次发给已销毁的场景）。`destroy()` 因此能
   * 精确摘除自己挂的这 5 个。
   */
  private bindEvents(): void {
    this.inv.addEventListener('click', this.onInvClick);
    this.inv.addEventListener('dragstart', this.onInvDragStart);
    this.inv.addEventListener('dragover', this.onInvDragOver);
    this.inv.addEventListener('dragleave', this.onInvDragLeave);
    this.inv.addEventListener('drop', this.onInvDrop);
  }

  /** 摘掉自己挂的委托监听（场景 SHUTDOWN 调用；幂等）。 */
  destroy(): void {
    this.inv.removeEventListener('click', this.onInvClick);
    this.inv.removeEventListener('dragstart', this.onInvDragStart);
    this.inv.removeEventListener('dragover', this.onInvDragOver);
    this.inv.removeEventListener('dragleave', this.onInvDragLeave);
    this.inv.removeEventListener('drop', this.onInvDrop);
  }

  private readonly onInvClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const cell = target?.closest?.<HTMLElement>('[data-item]');
    if (cell && this.inv.contains(cell)) {
      event.stopPropagation();
      const index = Number(cell.dataset.item);
      if (Number.isInteger(index)) this.handlers.onCellClick(index, { x: (event as MouseEvent).clientX, y: (event as MouseEvent).clientY });
      return;
    }
    const slotBtn = target?.closest?.<HTMLElement>('[data-slot]');
    if (slotBtn && this.inv.contains(slotBtn)) {
      this.handlers.onSlotClick(slotBtn.dataset.slot as GearSlot);
      return;
    }
    if (target?.closest?.('#inv-grid')) this.handlers.onGridClick();
  };

  private readonly onInvDragStart = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const cell = target?.closest?.<HTMLElement>('[data-item]');
    const slotBtn = target?.closest?.<HTMLElement>('[data-slot]');
    const dt = (event as DragEvent).dataTransfer;
    if (cell) dt?.setData('text/plain', `item:${cell.dataset.item}`);
    else if (slotBtn && slotBtn.dataset.rarity) dt?.setData('text/plain', `slot:${slotBtn.dataset.slot}`);
  };

  private readonly onInvDragOver = (event: Event): void => {
    const drag = event as DragEvent;
    if (!drag.dataTransfer) return;
    drag.preventDefault();
    drag.dataTransfer.dropEffect = 'move';
    this.markDropTarget(drag, true);
  };

  private readonly onInvDragLeave = (event: Event): void => this.markDropTarget(event as DragEvent, false);

  private readonly onInvDrop = (event: Event): void => {
    const drag = event as DragEvent;
    const target = drag.target as HTMLElement | null;
    const slotBtn = target?.closest?.<HTMLElement>('[data-slot]');
    const grid = target?.closest?.('#inv-grid');
    if (!slotBtn && !grid) return;
    drag.preventDefault();
    this.markDropTarget(drag, false);
    const raw = drag.dataTransfer?.getData('text/plain') ?? '';
    const sep = raw.indexOf(':');
    if (sep < 0) return;
    const kind = raw.slice(0, sep);
    const value = raw.slice(sep + 1);
    if (slotBtn && kind === 'item') {
      const index = Number(value);
      if (Number.isInteger(index)) this.handlers.onDropItemOnSlot(index, slotBtn.dataset.slot as GearSlot);
    } else if (grid && kind === 'slot') {
      this.handlers.onDropSlotOnGrid(value as GearSlot);
    }
  };

  /** 拖拽悬停高亮：槽位与携带格共用一套 is-drop 类。 */
  private markDropTarget(event: DragEvent, on: boolean): void {
    const target = event.target as HTMLElement | null;
    const slotBtn = target?.closest?.<HTMLElement>('[data-slot]');
    const grid = target?.closest?.('#inv-grid');
    if (slotBtn) toggleClass(slotBtn as HTMLElement, 'is-drop', on);
    if (grid) toggleClass(grid as HTMLElement, 'is-drop', on);
  }

  /** 更新整块面板：只写变化的字段，节点按 key 复用。 */
  update(snapshot: StatusSnapshot): void {
    this.updateSlots(snapshot.slots);
    this.updatePrimary(snapshot.primary);
    this.updateAttrs(snapshot.attrs);
    this.updateCells(snapshot.carried, snapshot.carriedCapacity);
    this.carriedTitleText = setText(
      this.carriedTitle,
      `携带物品（${snapshot.carried.filter((c) => c.index !== null).length}/${snapshot.carriedCapacity}）`,
      this.carriedTitleText
    );
    this.detailText = setText(this.detail, snapshot.detail, this.detailText);
    this.boonTitleText = setText(
      this.boonTitle,
      `祝福（${snapshot.boons.length}/${snapshot.boonCapacity}）`,
      this.boonTitleText
    );
    this.updateBoons(snapshot.boons);
    const fill = Math.min(1, snapshot.boons.length / Math.max(1, snapshot.boonCapacity));
    this.boonTitle.style.setProperty('--boon-fill', `${fill * 100}%`);
    this.notesText = setText(this.notes, snapshot.disabledNote, this.notesText);
  }

  /** 详情行文案（交互提示）。 */
  setDetail(text: string): void {
    this.detailText = setText(this.detail, text, this.detailText);
  }

  /** 选中态：携带格序号 / 槽位，二者互斥。 */
  setSelection(item: number | null, slot: GearSlot | null): void {
    this.selectedItem = item;
    this.selectedSlot = slot;
    for (const [index, node] of this.cellNodes) toggleClass(node.root, 'is-sel', index === item);
    for (const [key, node] of this.slotNodes) toggleClass(node.root, 'is-sel', key === slot);
  }

  get selection(): { item: number | null; slot: GearSlot | null } {
    return { item: this.selectedItem, slot: this.selectedSlot };
  }

  /** 焦点还原：按稳定身份（槽位 / 装备 id）找回控件。 */
  focusControl(token: { kind: 'slot'; slot: GearSlot } | { kind: 'gear'; id: string } | null): boolean {
    if (!token) return false;
    if (token.kind === 'slot') {
      const node = this.slotNodes.get(token.slot);
      node?.root.focus({ preventScroll: true });
      return Boolean(node);
    }
    for (const node of this.cellNodes.values()) {
      if (node.gearId === token.id) {
        node.root.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  }

  private updateSlots(slots: StatusSlotView[]): void {
    for (const view of slots) {
      let node = this.slotNodes.get(view.slot);
      if (!node) {
        const tpl = this.doc().getElementById('tpl-inv-slot') as HTMLTemplateElement | null;
        const root = (tpl?.content.firstElementChild?.cloneNode(true) as HTMLButtonElement | undefined) ?? this.buildSlotFallback();
        root.dataset.slot = view.slot;
        root.style.gridArea = view.area;
        const icon = root.querySelector<HTMLElement>('.inv-slot-icon')!;
        const name = root.querySelector<HTMLElement>('.inv-slot-name')!;
        const tag = root.querySelector<HTMLElement>('.inv-slot-tag')!;
        node = { root, icon, name, tag, nameText: '', tagText: '', rarity: null, selected: false, dropTarget: false };
        this.slotNodes.set(view.slot, node);
        this.stage.appendChild(root);
      }
      node.icon.innerHTML = view.iconSvg; // 图标是叶子节点，随装备变化
      node.nameText = setText(node.name, view.name, node.nameText);
      if (node.tagText !== view.rarityName) {
        node.tag.textContent = view.rarityName;
        node.tagText = view.rarityName;
      }
      if (node.tag.style.color !== view.rarityColor) node.tag.style.color = view.rarityColor;
      const empty = view.itemId === null;
      toggleClass(node.root, 'is-empty', empty);
      if (node.rarity !== view.rarity) {
        if (view.rarity) node.root.dataset.rarity = view.rarity;
        else delete node.root.dataset.rarity;
        node.root.draggable = !empty;
        node.rarity = view.rarity;
      }
    }
  }

  private updatePrimary(items: StatusPrimaryView[]): void {
    for (const view of items) {
      let node = this.primaryNodes.get(view.label);
      if (!node) {
        const doc = this.doc();
        const root = doc.createElement('div');
        root.className = 'inv-primary-cell';
        root.dataset.tone = view.tone;
        const value = doc.createElement('b');
        const label = doc.createElement('span');
        label.textContent = view.label;
        root.append(value, label);
        this.primaryBox.appendChild(root);
        node = { root, value, valueText: '' };
        this.primaryNodes.set(view.label, node);
      }
      node.valueText = setText(node.value, view.value, node.valueText);
    }
  }

  private updateAttrs(rows: StatusRowView[]): void {
    for (const view of rows) {
      let node = this.attrNodes.get(view.label);
      if (!node) {
        const doc = this.doc();
        const root = doc.createElement('div');
        root.className = 'report-row';
        const label = doc.createElement('span');
        label.textContent = view.label;
        const value = doc.createElement('b');
        root.append(label, value);
        this.attrsBox.appendChild(root);
        node = { root, value, valueText: '' };
        this.attrNodes.set(view.label, node);
      }
      node.valueText = setText(node.value, view.value, node.valueText);
    }
  }

  private updateCells(cells: StatusCellView[], capacity: number): void {
    const slotCount = Math.max(capacity, cells.length);
    for (let index = 0; index < slotCount; index += 1) {
      const view = cells[index] ?? { index: null, gearId: null, rarity: null, name: '', iconSvg: '' };
      let node = this.cellNodes.get(index);
      if (!node) {
        const tpl = this.doc().getElementById('tpl-inv-cell') as HTMLTemplateElement | null;
        const root = (tpl?.content.firstElementChild?.cloneNode(true) as HTMLButtonElement | undefined) ?? this.buildCellFallback();
        const icon = root.querySelector<HTMLElement>('.inv-cell-icon')!;
        node = { root, icon, gearId: null, iconSvg: '', rarity: null, selected: false };
        this.cellNodes.set(index, node);
        this.grid.appendChild(root);
      }
      const filled = view.index !== null;
      toggleClass(node.root, 'is-empty', !filled);
      if (filled) {
        if (node.root.dataset.item !== String(view.index)) node.root.dataset.item = String(view.index ?? '');
        if (node.iconSvg !== view.iconSvg) {
          node.icon.innerHTML = view.iconSvg;
          node.iconSvg = view.iconSvg;
        }
        if (node.gearId !== view.gearId) node.root.dataset.gearId = view.gearId ?? '';
        if (node.rarity !== view.rarity) {
          if (view.rarity) node.root.dataset.rarity = view.rarity;
          else delete node.root.dataset.rarity;
          node.rarity = view.rarity;
        }
        node.root.draggable = true;
        if (node.root.title !== view.name) node.root.title = view.name;
      } else {
        delete node.root.dataset.item;
        node.root.title = `空位 ${index + 1}`;
        delete node.root.dataset.gearId;
        delete node.root.dataset.rarity;
        node.root.draggable = false;
        node.rarity = null;
        node.gearId = null;
        if (node.iconSvg) {
          node.icon.textContent = '';
          node.iconSvg = '';
        }
      }
      node.gearId = view.gearId;
    }
    // 超出容量的旧节点移除（背包上限变小的情况）
    for (const [index, node] of this.cellNodes) {
      if (index >= slotCount && node.root.parentElement === this.grid) {
        this.grid.removeChild(node.root);
        this.cellNodes.delete(index);
      }
    }
  }

  private updateBoons(boons: StatusBoonView[]): void {
    const key = boons.map((b) => `${b.name}:${b.level}`).join('|');
    if (key === this.boonKey) return;
    this.boonKey = key;
    const doc = this.doc();
    const nodes: HTMLElement[] = [];
    if (boons.length === 0) {
      const empty = doc.createElement('span');
      empty.className = 'status-boon is-empty';
      empty.textContent = '暂无祝福';
      nodes.push(empty);
    } else {
      for (const boon of boons) {
        const span = doc.createElement('span');
        span.className = 'status-boon';
        span.innerHTML = `${boon.iconSvg} ${boon.name} <em>Lv.${boon.level}</em>`;
        nodes.push(span);
      }
    }
    this.boons.replaceChildren(...nodes);
  }

  private buildSlotFallback(): HTMLButtonElement {
    const doc = this.doc();
    const root = doc.createElement('button');
    root.className = 'inv-slot';
    root.type = 'button';
    const icon = doc.createElement('span');
    icon.className = 'inv-slot-icon';
    const name = doc.createElement('span');
    name.className = 'inv-slot-name';
    const tag = doc.createElement('span');
    tag.className = 'inv-slot-tag';
    root.append(icon, name, tag);
    return root;
  }

  private buildCellFallback(): HTMLButtonElement {
    const doc = this.doc();
    const root = doc.createElement('button');
    root.className = 'inv-cell';
    root.type = 'button';
    const icon = doc.createElement('span');
    icon.className = 'inv-cell-icon';
    root.appendChild(icon);
    return root;
  }
}
