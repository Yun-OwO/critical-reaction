import { describe, expect, it } from 'vitest';
import { MAX_WEAPON_LEVEL, weapons } from '../src/game/data/weapons';
import { weaponPreview } from '../src/ui/weaponPreview';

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
});
