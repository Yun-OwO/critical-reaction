/**
 * 装备库视图：**构建一次、增量更新**。
 *
 * 背景（2026-12-10）：原来 `renderGearPanel()` 每次打开都用字符串拼出整块 HTML 再
 * `innerHTML =` 覆盖，实测首次打开首帧 ~83ms（12 张卡 + 5 个携带槽，200+ 节点），
 * 而这份内容在两次打开之间通常**一个字都没变**。改法：
 *
 *  1. 标记写在 `index.html` 的 `<template>` 里（可读、可 diff），代码只做 `cloneNode` + 填值；
 *  2. 节点按 key 缓存，`update()` 只写**真正变了**的字段（先比较再写）；
 *  3. 点击用**一个**委托监听挂在容器上，不再每次渲染给每个按钮重新挂事件
 *     （旧写法每打开一次就新建一批节点、一批闭包）。
 *
 * 副作用：面板关闭时节点留在 DOM 里（面板本身 hidden），所以二次打开几乎零成本。
 */

import { GEAR_RARITY_META, GEAR_SLOTS, GEAR_SLOT_META, gearsForSlot, getGear, warehouseCount, type GearSlot } from '../game/data/gear';
import { getWarehouseCount, profileState } from '../game/state/ProfileState';
import { iconSvg, resolveIconName } from '../game/visual/iconPaths';

export type GearFilterId = GearSlot | 'all';

export interface GearSlotView {
  slot: GearSlot;
  /** 槽位名（含图标 SVG 片段） */
  labelSvg: string;
  label: string;
  itemName: string;
  filled: boolean;
}

export interface GearFilterView {
  id: GearFilterId;
  label: string;
  on: boolean;
}

export interface GearCardView {
  key: string;
  slot: GearSlot;
  id: string;
  name: string;
  desc: string;
  iconSvgText: string;
  slotLabel: string;
  rarityColor: string;
  own: number;
  equipped: boolean;
  affordable: boolean;
  price: number;
}

export interface GearSnapshot {
  samples: number;
  warehouseLabel: string;
  slots: GearSlotView[];
  filters: GearFilterView[];
  cards: GearCardView[];
}

export interface GearViewHandlers {
  onFilter(id: GearFilterId): void;
  onBuy(id: string): void;
  onEquip(slot: GearSlot, id: string): void;
  onUnequip(slot: GearSlot): void;
}

/**
 * 图标 SVG 片段缓存：`iconSvg(resolveIconName(...), size)` 是纯函数，
 * 但每次快照都要拼 17 段字符串（12 张卡 + 5 个槽位）。实测快照构建占
 * 打开面板同步耗时的绝大部分（~3–4ms），缓存后降到亚毫秒。
 */
const iconCache = new Map<string, string>();
function cachedIcon(name: ReturnType<typeof resolveIconName>, size: number): string {
  const key = `${name}@${size}`;
  let svg = iconCache.get(key);
  if (svg === undefined) {
    svg = iconSvg(name, size);
    iconCache.set(key, svg);
  }
  return svg;
}

/** 读取存档 + 定义表，产出一份与 DOM 无关的快照（纯数据，可单测）。 */
export function buildGearSnapshot(filter: GearFilterId): GearSnapshot {
  const slots: GearSlotView[] = GEAR_SLOTS.map((slot) => {
    const meta = GEAR_SLOT_META[slot];
    const id = profileState.loadout[slot];
    const def = id ? getGear(id) : undefined;
    return {
      slot,
      labelSvg: cachedIcon(resolveIconName(meta.icon), 13),
      label: meta.name,
      itemName: def ? def.name : '空',
      filled: Boolean(def)
    };
  });

  const filters: GearFilterView[] = [
    { id: 'all' as GearFilterId, label: '全部', on: filter === 'all' },
    ...GEAR_SLOTS.map((s) => ({ id: s as GearFilterId, label: GEAR_SLOT_META[s].name, on: filter === s }))
  ];

  const cards: GearCardView[] = [];
  for (const slot of GEAR_SLOTS) {
    if (filter !== 'all' && filter !== slot) continue;
    for (const g of gearsForSlot(slot)) {
      const own = getWarehouseCount(g.id);
      const equipped = profileState.loadout[slot] === g.id;
      const rarity = GEAR_RARITY_META[g.rarity];
      cards.push({
        key: `${slot}|${g.id}`,
        slot,
        id: g.id,
        name: g.name,
        desc: g.desc,
        iconSvgText: cachedIcon(resolveIconName(g.icon), 16),
        slotLabel: GEAR_SLOT_META[slot].name,
        rarityColor: rarity.color,
        own,
        equipped,
        affordable: profileState.samples >= g.price,
        price: g.price
      });
    }
  }

  return {
    samples: profileState.samples,
    warehouseLabel: `仓库 ${warehouseCount(profileState.warehouse)} 件 · 撤离带出 · 死亡丢失`,
    slots,
    filters,
    cards
  };
}

interface SlotNode {
  root: HTMLElement;
  label: HTMLElement;
  item: HTMLElement;
  unequip: HTMLButtonElement | null;
  /** 上一次写入的「图标 + 名字」组合；两者都没变就不动 DOM */
  labelMarkup: string;
  itemName: string;
  filled: boolean;
}

interface CardNode {
  root: HTMLElement;
  icon: HTMLElement;
  name: HTMLElement;
  chip: HTMLElement;
  desc: HTMLElement;
  own: HTMLElement;
  buy: HTMLButtonElement;
  equip: HTMLButtonElement;
  iconSvgText: string;
  nameText: string;
  chipText: string;
  descText: string;
  ownText: string;
  buyText: string;
  equipText: string;
  equipped: boolean;
  affordable: boolean;
  ownCount: number;
}

const setText = (el: HTMLElement, next: string, last: string): string =>
  el.textContent === next ? last : (el.textContent = next);

const toggleClass = (el: HTMLElement, name: string, on: boolean): void => {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
};

export class GearView {
  private readonly summaryChip: HTMLElement;
  private readonly summaryLabel: HTMLElement;
  private readonly loadout: HTMLElement;
  private readonly filterBar: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly slotNodes = new Map<GearSlot, SlotNode>();
  private readonly cardNodes = new Map<string, CardNode>();
  private readonly filterNodes = new Map<GearFilterId, { root: HTMLElement; on: boolean }>();
  private readonly slotTpl: HTMLTemplateElement | null;
  private readonly cardTpl: HTMLTemplateElement | null;
  private lastSamples = Number.NaN;
  private lastWarehouse = '';

  constructor(private readonly root: HTMLElement, private readonly handlers: GearViewHandlers) {
    const doc = root.ownerDocument ?? document;
    this.slotTpl = doc.getElementById('tpl-gear-loadout-slot') as HTMLTemplateElement | null;
    this.cardTpl = doc.getElementById('tpl-gear-card') as HTMLTemplateElement | null;

    const summary = doc.createElement('div');
    summary.className = 'gear-summary';
    this.summaryChip = doc.createElement('span');
    this.summaryChip.className = 'cr-chip';
    this.summaryChip.setAttribute('data-tone', 'gold');
    this.summaryLabel = doc.createElement('span');
    this.summaryLabel.className = 'cr-row-label';
    summary.append(this.summaryChip, this.summaryLabel);

    this.loadout = doc.createElement('div');
    this.loadout.className = 'gear-loadout';
    this.filterBar = doc.createElement('div');
    this.filterBar.className = 'gear-filter';
    this.grid = doc.createElement('div');
    this.grid.className = 'gear-grid';

    this.root.replaceChildren(summary, this.loadout, this.filterBar, this.grid);
    this.root.addEventListener('click', this.onClick);
  }

  /** 委托点击：一个监听覆盖筛选/购买/携带/卸下，渲染多少次都不会重复挂。 */
  private onClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const el = target?.closest?.<HTMLElement>('[data-gear-filter],[data-gear-buy],[data-gear-equip],[data-gear-unequip]');
    if (!el || !this.root.contains(el)) return;
    if (el.dataset.gearFilter) {
      this.handlers.onFilter(el.dataset.gearFilter as GearFilterId);
      return;
    }
    if (el.dataset.gearBuy) {
      this.handlers.onBuy(el.dataset.gearBuy);
      return;
    }
    if (el.dataset.gearEquip) {
      const [slot, id] = el.dataset.gearEquip.split('|');
      this.handlers.onEquip(slot as GearSlot, id);
      return;
    }
    if (el.dataset.gearUnequip) this.handlers.onUnequip(el.dataset.gearUnequip as GearSlot);
  };

  update(snapshot: GearSnapshot): void {
    if (snapshot.samples !== this.lastSamples) {
      this.summaryChip.textContent = `样本 ${snapshot.samples}`;
      this.lastSamples = snapshot.samples;
    }
    this.lastWarehouse = setText(this.summaryLabel, snapshot.warehouseLabel, this.lastWarehouse);
    this.updateSlots(snapshot.slots);
    this.updateFilters(snapshot.filters);
    this.updateCards(snapshot.cards);
  }

  private updateSlots(slots: GearSlotView[]): void {
    for (const view of slots) {
      let node = this.slotNodes.get(view.slot);
      if (!node) {
        const root = this.slotTpl?.content.firstElementChild
          ? (this.slotTpl.content.firstElementChild.cloneNode(true) as HTMLElement)
          : this.buildSlotFallback();
        const label = root.querySelector<HTMLElement>('.gear-slot-name')!;
        const item = root.querySelector<HTMLElement>('.gear-slot-item')!;
        node = { root, label, item, unequip: null, labelMarkup: '', itemName: '', filled: false };
        this.slotNodes.set(view.slot, node);
        this.loadout.appendChild(root);
      }
      // 槽位名 = 「图标 SVG + 空格 + 名字」，与改造前的 DOM 完全一致；
      // 只有这两者之一变了才重写（槽位名是静态定义，整个生命周期通常只写一次）。
      const labelMarkup = `${view.labelSvg} ${view.label}`;
      if (node.labelMarkup !== labelMarkup) {
        node.label.innerHTML = labelMarkup;
        node.labelMarkup = labelMarkup;
      }
      node.itemName = setText(node.item, view.itemName, node.itemName);
      if (node.filled !== view.filled) {
        toggleClass(node.root, 'filled', view.filled);
        node.filled = view.filled;
      }
      if (view.filled && !node.unequip) {
        const btn = this.ownerDoc().createElement('button');
        btn.className = 'cr-btn';
        btn.dataset.size = 'sm';
        btn.dataset.gearUnequip = view.slot;
        btn.textContent = '卸下';
        node.root.appendChild(btn);
        node.unequip = btn;
      } else if (!view.filled && node.unequip) {
        node.unequip.remove();
        node.unequip = null;
      }
    }
  }

  private updateFilters(filters: GearFilterView[]): void {
    for (const view of filters) {
      let node = this.filterNodes.get(view.id);
      if (!node) {
        const btn = this.ownerDoc().createElement('button');
        btn.className = 'cr-chip';
        btn.dataset.gearFilter = view.id;
        btn.setAttribute('aria-pressed', String(view.on));
        btn.textContent = view.label;
        this.filterBar.appendChild(btn);
        node = { root: btn, on: false };
        this.filterNodes.set(view.id, node);
      }
      if (node.on !== view.on) {
        toggleClass(node.root, 'on', view.on);
        node.root.setAttribute('aria-pressed', String(view.on));
        node.on = view.on;
      }
    }
  }

  private updateCards(cards: GearCardView[]): void {
    const alive = new Set<string>();
    cards.forEach((view, index) => {
      alive.add(view.key);
      let node = this.cardNodes.get(view.key);
      if (!node) {
        node = this.createCardNode(view);
        this.cardNodes.set(view.key, node);
      }
      this.patchCard(node, view);
      // 顺序：只在位置不对时插入，避免每次 update 都 appendChild 触发重排
      const at = this.grid.children[index] ?? null;
      if (at !== node.root) this.grid.insertBefore(node.root, at);
    });
    // 筛选变化后不在快照里的卡片：移出 DOM 但保留缓存（切回来就不用重建）
    for (const [key, node] of this.cardNodes) {
      if (!alive.has(key) && node.root.parentElement === this.grid) this.grid.removeChild(node.root);
    }
  }

  private createCardNode(view: GearCardView): CardNode {
    const root = this.cardTpl?.content.firstElementChild
      ? (this.cardTpl.content.firstElementChild.cloneNode(true) as HTMLElement)
      : this.buildCardFallback();
    const icon = root.querySelector<HTMLElement>('.gear-card-icon')!;
    const name = root.querySelector<HTMLElement>('.gear-card-name')!;
    const chip = root.querySelector<HTMLElement>('.cr-chip')!;
    const desc = root.querySelector<HTMLElement>('.gear-card-desc > span')!;
    const own = root.querySelector<HTMLElement>('.gear-card-own')!;
    const [buy, equip] = Array.from(root.querySelectorAll<HTMLButtonElement>('.gear-card-actions .cr-btn'));
    const node: CardNode = {
      root, icon, name, chip, desc, own, buy, equip,
      iconSvgText: '', nameText: '', chipText: '', descText: '', ownText: '',
      buyText: '', equipText: '', equipped: false, affordable: true, ownCount: -1
    };
    buy.dataset.gearBuy = view.id;
    equip.dataset.gearEquip = `${view.slot}|${view.id}`;
    return node;
  }

  private patchCard(node: CardNode, view: GearCardView): void {
    if (node.iconSvgText !== view.iconSvgText) {
      node.icon.innerHTML = view.iconSvgText; // 叶子节点，随物品固定
      node.iconSvgText = view.iconSvgText;
    }
    node.nameText = setText(node.name, view.name, node.nameText);
    node.chipText = setText(node.chip, view.slotLabel, node.chipText);
    if (node.chip.style.color !== view.rarityColor || node.chip.style.borderColor !== `${view.rarityColor}44`) {
      node.chip.style.color = view.rarityColor;
      node.chip.style.borderColor = `${view.rarityColor}44`;
    }
    node.descText = setText(node.desc, view.desc, node.descText);
    if (node.desc.parentElement?.title !== view.desc) node.desc.parentElement?.setAttribute('title', view.desc);
    const ownText = `持有 ${view.own}`;
    node.ownText = setText(node.own, ownText, node.ownText);
    node.ownCount = view.own;
    node.buyText = setText(node.buy, `购买 ${view.price}`, node.buyText);
    if (node.affordable !== view.affordable || node.buy.disabled === view.affordable) {
      node.buy.disabled = !view.affordable;
      node.affordable = view.affordable;
    }
    const equipText = view.equipped ? '卸下' : '携带';
    node.equipText = setText(node.equip, equipText, node.equipText);
    if (view.equipped && !node.equip.dataset.variant) node.equip.dataset.variant = 'primary';
    else if (!view.equipped && node.equip.dataset.variant) delete node.equip.dataset.variant;
    const equipDisabled = !view.equipped && view.own <= 0;
    if (node.equip.disabled !== equipDisabled) node.equip.disabled = equipDisabled;
    if (node.equipped !== view.equipped) {
      toggleClass(node.root, 'equipped', view.equipped);
      node.equipped = view.equipped;
    }
  }

  private ownerDoc(): Document {
    return this.root.ownerDocument ?? document;
  }

  /** 模板缺失（老构建/测试桩）时的等价结构，保证视图仍可用。 */
  private buildSlotFallback(): HTMLElement {
    const doc = this.ownerDoc();
    const root = doc.createElement('div');
    root.className = 'gear-slot';
    const label = doc.createElement('span');
    label.className = 'gear-slot-name';
    const item = doc.createElement('b');
    item.className = 'gear-slot-item';
    root.append(label, item);
    return root;
  }

  private buildCardFallback(): HTMLElement {
    const doc = this.ownerDoc();
    const root = doc.createElement('article');
    root.className = 'gear-card';
    const head = doc.createElement('header');
    head.className = 'gear-card-head';
    const icon = doc.createElement('span');
    icon.className = 'gear-card-icon';
    const name = doc.createElement('b');
    name.className = 'gear-card-name';
    const chip = doc.createElement('span');
    chip.className = 'cr-chip';
    chip.setAttribute('data-tone', 'dim');
    head.append(icon, name, chip);
    const desc = doc.createElement('p');
    desc.className = 'gear-card-desc';
    const descText = doc.createElement('span');
    const own = doc.createElement('span');
    own.className = 'gear-card-own';
    desc.append(descText, own);
    const footer = doc.createElement('footer');
    footer.className = 'gear-card-actions';
    const buy = doc.createElement('button');
    buy.type = 'button';
    buy.className = 'cr-btn';
    buy.dataset.size = 'sm';
    const equip = doc.createElement('button');
    equip.type = 'button';
    equip.className = 'cr-btn';
    equip.dataset.size = 'sm';
    footer.append(buy, equip);
    root.append(head, desc, footer);
    return root;
  }
}
