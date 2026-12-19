import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GEAR_SLOTS } from '../src/game/data/gear';
import { buildGearSnapshot } from '../src/ui/gearView';
import { readUiSource } from './helpers/uiSource';

const ROOT = resolve(__dirname, '..');
const MENU_SRC = readFileSync(resolve(ROOT, 'src/ui/Menu.ts'), 'utf8');
const VIEW_SRC = readFileSync(resolve(ROOT, 'src/ui/gearView.ts'), 'utf8');
const HTML = readUiSource();

/**
 * 装备库改成「构建一次 + 增量 patch」后的契约（2026-12-10）。
 *
 * 这里锁三件事：
 *  1. 快照是纯数据、按筛选条件切得对（视图只依赖它，不直接读存档）；
 *  2. 渲染路径上不再有「整块 HTML 重建」（那是首次打开 83ms 首帧的根因）；
 *  3. 标记确实在 HTML 文件里（`<template>`），而不是散落在字符串拼接里。
 */
describe('装备库快照', () => {
  it('「全部」筛选：5 个携带槽 + 5 个筛选项 + 12 张卡', () => {
    const snap = buildGearSnapshot('all');
    expect(snap.slots).toHaveLength(GEAR_SLOTS.length);
    expect(snap.filters).toHaveLength(GEAR_SLOTS.length + 1);
    expect(snap.filters.filter((f) => f.on)).toHaveLength(1);
    expect(snap.filters[0].id).toBe('all');
    expect(snap.cards).toHaveLength(12);
    // 卡片 key 唯一，否则节点缓存会串
    expect(new Set(snap.cards.map((c) => c.key)).size).toBe(12);
  });

  it('按槽位筛选只产出该槽位的卡，且筛选项只剩它一个是 on', () => {
    for (const slot of GEAR_SLOTS) {
      const snap = buildGearSnapshot(slot);
      expect(snap.cards.every((c) => c.slot === slot)).toBe(true);
      const on = snap.filters.filter((f) => f.on);
      expect(on).toHaveLength(1);
      expect(on[0].id).toBe(slot);
    }
  });

  it('卡片字段完整（文本与样式都来自数据，不靠模板里的默认值）', () => {
    const snap = buildGearSnapshot('all');
    for (const card of snap.cards) {
      expect(card.name.length).toBeGreaterThan(0);
      expect(card.desc.length).toBeGreaterThan(0);
      expect(card.slotLabel.length).toBeGreaterThan(0);
      expect(card.rarityColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(card.iconSvgText).toContain('<svg');
      expect(card.price).toBeGreaterThanOrEqual(0);
    }
  });

  it('携带槽的状态与存档一致（空槽显示「空」，有装备显示名字）', () => {
    const snap = buildGearSnapshot('all');
    for (const slot of snap.slots) {
      expect(slot.label.length).toBeGreaterThan(0);
      expect(slot.labelSvg).toContain('<svg');
      expect(slot.filled === (slot.itemName !== '空')).toBe(true);
    }
  });
});

describe('渲染路径不再重建 DOM', () => {
  it('Menu 的装备库渲染不再拼 HTML 字符串', () => {
    const start = MENU_SRC.indexOf('function renderGearPanel()');
    expect(start, '找不到 renderGearPanel').toBeGreaterThan(-1);
    const body = MENU_SRC.slice(start, start + 400);
    expect(body, 'gear 渲染又回到字符串拼接').not.toMatch(/innerHTML\s*=\s*html/);
    expect(MENU_SRC, 'gear 卡片标记不应再写死在代码里').not.toMatch(/class="gear-card/);
    expect(MENU_SRC, 'gear 槽位标记不应再写死在代码里').not.toMatch(/class="gear-loadout/);
  });

  it('GearView 只允许对「叶子图标」写 innerHTML（≤2 处，且不含注释），不得整块覆盖', () => {
    const codeLines = VIEW_SRC.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line));
    const writes = codeLines.filter((line) => /innerHTML\s*=/.test(line));
    expect(writes.length).toBeLessThanOrEqual(2);
    for (const line of writes) expect(line).toMatch(/icon|label/);
  });

  it('标记进 HTML 文件：两张模板都在 index.html 里', () => {
    expect(HTML).toMatch(/<template id="tpl-gear-card">/);
    expect(HTML).toMatch(/<template id="tpl-gear-loadout-slot">/);
    expect(HTML).toMatch(/class="gear-card-actions"/);
  });
});
