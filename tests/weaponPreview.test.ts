import { describe, expect, it } from 'vitest';
import { MAX_WEAPON_LEVEL, weapons } from '../src/game/data/weapons';
import { weaponPreview } from '../src/ui/weaponPreview';

async function parseSvg(svg: string) {
  const { DOMParser } = await import('@xmldom/xmldom');
  const errs: string[] = [];
  const doc = new DOMParser({ onError: (_level, msg) => errs.push(msg) }).parseFromString(svg, 'text/xml');
  expect(errs, '武器预览 SVG 必须是合法 XML').toEqual([]);
  return doc;
}

const countByClass = (svg: string, cls: string): number =>
  [...svg.matchAll(new RegExp(`class="${cls}"`, 'g'))].length;

/** 统计一段 path d 的折线/曲线段数量，用于衡量轮廓复杂度（不是数源码里的词）。 */
const pathSegments = (d: string): number =>
  [...d.matchAll(/[MLHVQCAZmlhvqca]/g)].length;

describe('武器预览', () => {
  it('两张图的所有局部 SVG 引用都能解析且不会串色', () => {
    const ids = new Set<string>();
    for (const weapon of weapons) {
      const svg = weaponPreview(weapon.id, 1);
      const local = [...svg.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
      for (const id of local) {
        expect(ids.has(id)).toBe(false);
        ids.add(id);
      }
      for (const [, ref] of svg.matchAll(/(?:href="#|url\(#)([^)"]+)/g)) expect(local).toContain(ref);
      expect(svg).toContain('<feGaussianBlur');
      expect(svg).toContain('<linearGradient');
    }
  });

  it.each(weapons)('$name：升级永久改变光轨，重开时不重复播放', ({ id }) => {
    let previous = '';
    for (let level = 1; level <= MAX_WEAPON_LEVEL; level++) {
      const svg = weaponPreview(id, level);
      const beam = svg.match(/id="[^"]+-beam" d="([^"]+)"/)?.[1] ?? '';
      expect(beam.length).toBeGreaterThan(previous.length);
      expect(beam.startsWith(previous)).toBe(true);
      expect(svg).not.toContain('wp-pulse');
      expect(weaponPreview(id, level, true)).toContain('wp-pulse');
      previous = beam;
    }
  });

  it.each(weapons)('$name：线圈两侧夹住主体，淡色面保持半透明', ({ id }) => {
    for (let level = 1; level <= MAX_WEAPON_LEVEL; level++) {
      const svg = weaponPreview(id, level);
      const sides = svg.split('fill="url(#wp-' + id + '-glass)"');
      expect(sides).toHaveLength(2);
      for (const side of sides) {
        expect(side.match(/class="wp-winding"/g)).toHaveLength(level);
      }
      const alpha = [...svg.matchAll(/(?:fill|stop)-opacity="([.\d]+)"/g)].map(m => Number(m[1]));
      expect(alpha.length).toBeGreaterThan(4);
      expect(alpha.every(a => a >= .2 && a <= .6)).toBe(true);
      expect(svg).toContain('class="wp-current"');
    }
  });

  it.each(weapons)('$name：本体轮廓与内构足够复杂，且为合法 XML', async ({ id }) => {
    const svg = weaponPreview(id, MAX_WEAPON_LEVEL);
    const doc = await parseSvg(svg);
    const body = doc.getElementsByTagName('path');
    const profile = svg.match(/id="wp-[^"]+-body" d="([^"]+)"/)?.[1] ?? '';
    expect(pathSegments(profile), '轮廓至少需要 28 段折线/曲线').toBeGreaterThanOrEqual(28);
    // 细节/切面/排线/散热槽构成的可见 path 节点（不含 defs 中的 4 条几何定义）。
    expect(body.length).toBeGreaterThanOrEqual(50);
    expect(pathSegments(svg.match(/id="wp-[^"]+-rim" d="([^"]+)"/)?.[1] ?? '')).toBeGreaterThanOrEqual(16);
  });

  it.each(weapons)('$name：宽/窄双层辉光 + 灯管白芯 + 电极节点齐全', async ({ id }) => {
    const svg = weaponPreview(id, MAX_WEAPON_LEVEL);
    await parseSvg(svg);
    const blurs = [...svg.matchAll(/<feGaussianBlur stdDeviation="([\d.]+)"/g)].map(m => Number(m[1]));
    expect(blurs.length, '需要宽/窄两档模糊').toBeGreaterThanOrEqual(2);
    expect(Math.max(...blurs) / Math.min(...blurs)).toBeGreaterThanOrEqual(1.8);
    // 本体光环、管路辉光、光束日冕各自独立成层，并配套细白芯。
    expect(countByClass(svg, 'wp-aura')).toBeGreaterThanOrEqual(2);
    expect(countByClass(svg, 'wp-rim')).toBeGreaterThanOrEqual(1);
    expect(countByClass(svg, 'wp-corona')).toBeGreaterThanOrEqual(2);
    expect(countByClass(svg, 'wp-node')).toBeGreaterThanOrEqual(5);
    // 每条灯管都要有「宽半透明外发光 → 中亮色 → 细白芯」三层，避免糊成一团。
    for (const tube of ['rim', 'beam']) {
      const widths = [...svg.matchAll(new RegExp(`href="#wp-${id}-${tube}"[^>]*stroke-width="([\\d.]+)"`, 'g'))]
        .map(m => Number(m[1]));
      expect(widths.length).toBeGreaterThanOrEqual(3);
      expect(widths[0]).toBeGreaterThan(widths[1]);
      expect(widths[1]).toBeGreaterThan(widths[2]);
    }
  });
});
