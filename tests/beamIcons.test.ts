import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICON_PATHS, iconSvg, printSignal, type IconName } from '../src/game/visual/iconPaths';

const names = Object.keys(ICON_PATHS) as IconName[];

describe('光管功能图标', () => {
  it('所有独立资产使用与界面一致的完整绘制层，不只比对路径', () => {
    for (const name of names) {
      const file = readFileSync(resolve(__dirname, '../assets/icons', `${name}.svg`), 'utf8');
      expect(file.trim().replace(/>\s+</g, '><'), name).toBe(iconSvg(name, 24, printSignal(name)));
    }
  });

  it('各自具备独立轮廓、可染色光晕和亮芯，不使用动画或容易在重复实例中冲突的 ID', () => {
    expect(new Set(names.map(name => ICON_PATHS[name][0])).size).toBe(names.length);
    for (const name of names) {
      const svg = iconSvg(name, 14);
      expect(svg, name).toMatch(/stroke="currentColor"[^>]+opacity="0\./);
      expect(svg, name).toContain('stroke="#f4ffff"');
      expect(svg, name).not.toMatch(/<animate|\sid=|<filter/);
    }
  });
});
