import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXTRACTION_DEFS, ROOM_THEMES } from '../src/game/data/rooms';
import type { RoomTheme, RoomType } from '../src/game/data/rooms';

/**
 * 房间提示色必须与图标描边同色。
 *
 * ## 为什么需要这条测试
 *
 * `ROOM_THEMES[type].boundary` 同时驱动房间边线、门牌与图标染色，而图标 SVG
 * 自己是「自带颜色」的资产：数据改了色、SVG 没改，就会出现「青色边线配红色图标」
 * 的割裂观感（战斗房曾经就是 boundary 0x67e8f9 + SVG #ff6a7e）。这条测试把
 * 「数据色 == 资产描边色」钉死在单测里，避免下次再靠肉眼发现。
 *
 * 描边解析支持 `stroke="#rrggbb"` 与 `stroke:#rrggbb` 两种写法；SVG 里通常有
 * 主色 + 明暗变体（如战斗房 #ff6a7e / #ffd2da / #3a1220），因此断言是
 * 「boundary 出现在描边集合里」，并把完整集合一并报出来便于定位。
 */

const ROOT = resolve(__dirname, '..');
const ICON_DIR = resolve(ROOT, 'assets/sprites/icons');

/** 主题 icon 字段 → SVG 文件的唯一映射；文件缺失即视为 bug。 */
function iconPath(icon: string): string {
  return resolve(ICON_DIR, `${icon}.svg`);
}

/** 解析 SVG 中出现的全部描边色（小写 0xrrggbb）。 */
function strokeColors(svg: string): number[] {
  const out = new Set<number>();
  const re = /stroke\s*[=:]\s*"?(#[0-9a-fA-F]{6})/g;
  for (const m of svg.matchAll(re)) out.add(Number.parseInt(m[1].slice(1), 16));
  return [...out];
}

function hex(color: number): string {
  return `0x${color.toString(16).padStart(6, '0')}`;
}

const THEMES = Object.entries(ROOM_THEMES) as [RoomType, RoomTheme][];

/**
 * 多房型共用同一张图标（文件不按房型命名的那部分），显式列出而不是静默合并。
 * 新增共用关系必须同步这里，否则下面的「唯一别名」断言会失败并提醒复查描边。
 */
const SHARED_ICONS: Record<string, RoomType[]> = {};

/**
 * 明确排除在「boundary == 描边」断言之外的房型（不是静默放过）。
 *
 * 目前为空：最终 Boss 已改用独立的 room-finalBoss.svg（描边 #ff2200）。
 * 新增条目必须同步下面的「排除清单精确匹配」测试，防止它悄悄变大。
 */
const ICON_STROKE_EXCEPTIONS: Partial<Record<RoomType, string>> = {};

describe('房间主题色与图标描边', () => {
  it('每个房型的图标 SVG 都存在', () => {
    for (const [type, theme] of THEMES) {
      expect(existsSync(iconPath(theme.icon)), `${type} → ${theme.icon}.svg`).toBe(true);
    }
  });

  it('每个房型的 boundary 出现在对应图标 SVG 的描边色中（战斗房为回归靶）', () => {
    for (const [type, theme] of THEMES) {
      if (ICON_STROKE_EXCEPTIONS[type]) continue;
      const file = iconPath(theme.icon);
      const strokes = strokeColors(readFileSync(file, 'utf8'));
      expect(strokes.length, `${file} 未解析到任何描边色`).toBeGreaterThan(0);
      expect(
        strokes,
        `${type} boundary=${hex(theme.boundary)} 不在 ${theme.icon}.svg 描边集合 [${strokes.map(hex).join(', ')}] 中`
      ).toContain(theme.boundary);
    }
  });

  it('描边断言覆盖全部房型，例外清单精确且都有文字说明', () => {
    expect(Object.keys(ICON_STROKE_EXCEPTIONS).sort()).toEqual([]);
    for (const [type, reason] of Object.entries(ICON_STROKE_EXCEPTIONS)) {
      expect(reason.length, type).toBeGreaterThan(0);
      // 例外房型必须与其他已覆盖房型共用图标，否则说明它是唯一缺失的覆盖点。
      const icon = ROOM_THEMES[type as RoomType].icon;
      const covered = THEMES.filter(([t, th]) => t !== type && th.icon === icon);
      expect(covered.length, `${type} 的例外没有可参照的同图标房型`).toBeGreaterThan(0);
    }
    expect(THEMES.filter(([type]) => !ICON_STROKE_EXCEPTIONS[type])).toHaveLength(THEMES.length);
  });

  it('战斗房提示色是红色系、与图标一致，且不再复用撤离点青色', () => {
    expect(ROOM_THEMES.combat.boundary).toBe(0xff6a7e);
    // 0x67e8f9 仍是通风橱（撤离点）与门屏外指示色，战斗房不得与之撞色。
    expect(ROOM_THEMES.combat.boundary).not.toBe(EXTRACTION_DEFS.vent.color);
    expect(EXTRACTION_DEFS.vent.color).toBe(0x67e8f9);
  });

  it('各房型 boundary 互不重复', () => {
    const byColor = new Map<number, RoomType[]>();
    for (const [type, theme] of THEMES) {
      byColor.set(theme.boundary, [...(byColor.get(theme.boundary) ?? []), type]);
    }
    const dupes = [...byColor.entries()]
      .filter(([, types]) => types.length > 1)
      .map(([color, types]) => `${hex(color)}: ${types.join('/')}`);
    expect(dupes).toEqual([]);
  });

  it('图标共享关系与 SHARED_ICONS 一致（新增共用必须在测试里登记并复查描边）', () => {
    const typesByIcon = new Map<string, RoomType[]>();
    for (const [type, theme] of THEMES) {
      typesByIcon.set(theme.icon, [...(typesByIcon.get(theme.icon) ?? []), type]);
    }
    const actual = Object.fromEntries(
      [...typesByIcon.entries()].filter(([, types]) => types.length > 1).sort()
    );
    expect(actual).toEqual(SHARED_ICONS);
  });
});