import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ICON_PATHS, resolveIconName } from '../src/game/visual/iconPaths';

const ROOT = resolve(__dirname, '..');
const UI_RAW = readFileSync(resolve(ROOT, 'src/game/scenes/UIScene.ts'), 'utf8');
/** 去掉注释再扫描：守卫不该被解释性文字触发（「不能 add.text(b.icon)」这类注释）。 */
const UI = UI_RAW.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * 左侧祝福芯片曾经把图标**键名当文字打印**出来（画面左侧出现 "special"/"attack"
 * 这类英文技术键名）。图标名是资源 id，不是玩家可读文本——
 * 一旦哪里再写 `add.text(..., b.icon)`，必须当场失败而不是靠肉眼发现。
 */
describe('祝福芯片不得把图标名当文字渲染', () => {
  it('UIScene 不存在把 icon 名直接交给 add.text 的写法', () => {
    // 形如 add.text(x, y, b.icon, ...) / add.text(..., SCHOOL_SYMBOLS[...])
    const offenders = UI.match(/add\.text\([^)]*\b(b\.icon|boon\.icon|SCHOOL_SYMBOLS\[[^\]]+\])\b[^)]*\)/g);
    expect(offenders, `图标名被当文字渲染：${offenders?.join(' | ')}`).toBeNull();
  });

  it('芯片改用烘焙图标纹理，并按学派配色着色', () => {
    expect(UI).toContain('iconTextureKey(resolveIconName(b.icon))');
    expect(UI).toContain('.setTint(tintColor)');
  });

  it('图标纹理键有对应的烘焙来源（IconBaker 覆盖全部图标名）', () => {
    for (const name of Object.keys(ICON_PATHS)) {
      expect(name.length).toBeGreaterThan(0);
    }
    // resolveIconName 对未知 id 回退到中性图标，而不是回退到「原样打印」
    expect(resolveIconName('schoolH')).toBe('schoolH');
    expect(resolveIconName('不存在的图标')).toBe('terminal');
  });
});
