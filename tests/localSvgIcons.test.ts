/**
 * 内置几何 SVG 图标对账（T12 / 规格 R21）
 *
 * 防的是**静默降级**：图标用字符/Emoji 时不会报错，只会在各设备上长得
 * 不一样（R21 明令禁止「Emoji/平台字体决定关键 UI 样式」）。
 * 这些断言把「必须用本地 SVG」变成硬约束。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ICON_PATHS, iconSvg, resolveIconName, type IconName } from '../src/game/visual/iconPaths';
import { SLOT_ICONS, SCHOOL_SYMBOLS } from '../src/game/data/upgrades';

const ROOT = resolve(__dirname, '..');
const names = Object.keys(ICON_PATHS) as IconName[];

/** Emoji 与装饰性符号区码位（实测在项目字体子集中全部缺失）。 */
const FORBIDDEN = ['❤', '⚔', '💨', '🗡', '🔮', '🛡', '🔥', '❄', '⚡', '☢', '⚗', '▤', '⚛', '⬡', '✦'];

describe('T12 图标资源齐备', () => {
  it('每个图标都有对应 SVG 文件', () => {
    for (const n of names) {
      const p = resolve(ROOT, 'assets/icons', `${n}.svg`);
      expect(existsSync(p), `${n}.svg 缺失`).toBe(true);
    }
  });

  it('SVG 内的路径与 ICON_PATHS 完全一致（防止两份来源漂移）', () => {
    for (const n of names) {
      const svg = readFileSync(resolve(ROOT, 'assets/icons', `${n}.svg`), 'utf8');
      for (const d of ICON_PATHS[n]) {
        expect(svg, `${n}.svg 缺少路径 ${d}`).toContain(`d="${d}"`);
      }
    }
  });

  it('SVG 均为描边无填充的霓虹勾线（对齐 R01）', () => {
    for (const n of names) {
      const svg = readFileSync(resolve(ROOT, 'assets/icons', `${n}.svg`), 'utf8');
      expect(svg).toContain('fill="none"');
      expect(svg).toContain('stroke=');
      expect(svg).toContain('viewBox="0 0 24 24"');
    }
  });

  it('SVG 内不含文字/字体依赖（字体缺失会变形）', () => {
    for (const n of names) {
      const svg = readFileSync(resolve(ROOT, 'assets/icons', `${n}.svg`), 'utf8');
      expect(svg, `${n}.svg 不应有 <text>`).not.toContain('<text');
      expect(svg, `${n}.svg 不应有 font-family`).not.toContain('font-family');
    }
  });
});

describe('T12 不再用 Emoji/字符当图标', () => {
  it('祝福槽位图标全部指向本地 SVG', () => {
    for (const [slot, icon] of Object.entries(SLOT_ICONS)) {
      expect(names).toContain(icon as IconName);
      expect(icon, `${slot} 仍是用字符当图标`).not.toMatch(/[\p{Extended_Pictographic}]/u);
    }
  });

  it('学校符号全部指向本地 SVG', () => {
    for (const [school, icon] of Object.entries(SCHOOL_SYMBOLS)) {
      expect(names).toContain(icon as IconName);
      expect(icon, `${school} 仍是用字符当图标`).not.toMatch(/[\p{Extended_Pictographic}]/u);
    }
  });

  it('源码里不再出现被禁用的 Emoji 图标字符', () => {
    const files = [
      'src/game/data/upgrades.ts',
      'src/game/data/rooms.ts',
      'src/game/visual/palette.ts'
    ];
    for (const f of files) {
      const s = readFileSync(resolve(ROOT, f), 'utf8');
      for (const ch of FORBIDDEN) {
        expect(s.includes(ch), `${f} 仍含图标字符 ${ch}`).toBe(false);
      }
    }
  });
});

describe('T12 内联 SVG 渲染正确', () => {
  it('消费入口解析当前键 / 旧未知键，不向玩家泄漏资源键', () => {
    expect(resolveIconName('passive')).toBe('passive');
    expect(resolveIconName('schoolH')).toBe('schoolH');
    expect(resolveIconName('unknown-old-icon')).toBe('terminal');
    expect(iconSvg(resolveIconName('unknown-old-icon'))).toContain('<path');
  });
  it('生成带正确尺寸与视框的 svg 标签', () => {
    const svg = iconSvg('merchant', 30);
    expect(svg).toContain('width="30"');
    expect(svg).toContain('height="30"');
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
  });

  it('含 aria-hidden（装饰性图形不该被读屏软件念出来）', () => {
    expect(iconSvg('terminal')).toContain('aria-hidden="true"');
  });

  it('未知图标返回空串而不是抛错（缺资源不该让面板崩掉）', () => {
    expect(iconSvg('nope' as IconName)).toBe('');
  });

  it('每个图标至少有一条路径（空图标等于没画）', () => {
    for (const n of names) {
      expect(ICON_PATHS[n].length, `${n} 没有路径`).toBeGreaterThan(0);
    }
  });
});
describe('T12 图标纹理烘焙路径不依赖资源加载器', () => {
  const boot = readFileSync(resolve(ROOT, 'src/game/scenes/BootScene.ts'), 'utf8');

  it('不再使用 Phaser 的 load.svg（实测对本项目全部图标静默失败）', () => {
    expect(boot, 'Phaser SVGFile.onProcess 会抛 hasAttribute 错且纹理一个都建不出来').not.toMatch(/load\.svg\(/);
    expect(boot).not.toContain("load.svg;");
  });

  it('改为 Path2D + Canvas 烘焙，且在 create() 阶段完成', () => {
    expect(boot).toContain('bakeIconTextures');
    // 烘焙必须发生在 preload 之外：加载器链路已被证明不可靠
    expect(boot).toMatch(/public create\(\)[\s\S]*?bakeIconTextures/);
  });

  it('烘焙结果有记录，失败必须可见（图标缺失不可静默）', () => {
    expect(boot).toContain('iconBakeReport');
    expect(boot).toMatch(/iconBakeReport\.ok|!this\.iconBakeReport\.ok/);
  });

  it('路径数据仍以 iconPaths 为唯一来源（烘焙与内联 SVG 同源）', () => {
    const baker = readFileSync(resolve(ROOT, 'src/game/visual/IconBaker.ts'), 'utf8');
    expect(baker).toMatch(/import \{ ICON_PATHS \} from '\.\/iconPaths'/);
    expect(baker).toContain('new Path2D(');
  });
});
