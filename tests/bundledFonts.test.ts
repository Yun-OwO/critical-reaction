/**
 * 内置字体资源对账（T12 / 规格 R21、G2）
 *
 * 这些断言防的是**静默降级**：字体缺失/路径写错不会报错，
 * 只会回退系统字体 → 跨设备排版不一致 → 违反 R21 却看不出来。
 * 规格把「中文加载失败」直接列为验收失败项，所以必须有硬断言。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { FONT_FAMILY, FONT_STACK, FONT_STACK_NUMERIC } from '../src/game/visual/FontLoader';

const ROOT = resolve(__dirname, '..');
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'assets/fonts/manifest.json'), 'utf8'));

describe('T12 字体资源齐备', () => {
  it('manifest 里每个字体文件都真实存在且非空', () => {
    expect(manifest.fonts.length).toBeGreaterThan(0);
    for (const f of manifest.fonts) {
      const p = resolve(ROOT, f.file);
      expect(existsSync(p), `${f.file} 缺失`).toBe(true);
      expect(statSync(p).size, `${f.file} 是空文件`).toBeGreaterThan(1000);
    }
  });

  it('每个产物都记录了 sha256（规格要求保存来源/hash）', () => {
    for (const f of manifest.fonts) {
      expect(f.hash, `${f.file} 缺 hash`).toMatch(/^[0-9a-f]{16}$/);
    }
  });

  it('Noto Sans SC 的 400/600 两字重都做了（规格指定）', () => {
    const weights = manifest.fonts
      .filter((f: { id: string }) => f.id === 'noto-sans-sc')
      .map((f: { weight: number }) => f.weight);
    expect(weights).toContain(400);
    expect(weights).toContain(600);
  });

  it('许可证副本已随字体归档（规格要求保存许可证）', () => {
    for (const name of ['noto-sans-sc-LICENSE.txt', 'zcool-qingke-huangyou-LICENSE.txt']) {
      const p = resolve(ROOT, 'assets/fonts', name);
      expect(existsSync(p), `${name} 缺失`).toBe(true);
      expect(readFileSync(p, 'utf8').length).toBeGreaterThan(100);
    }
  });

  it('字体总体积在移动端可接受（子集化确实生效）', () => {
    const total = manifest.fonts.reduce((a: number, f: { bytes: number }) => a + f.bytes, 0);
    // 未子集化的完整 CJK 字体是 10MB 级；子集后应在 2MB 以内
    expect(total, `子集后仍有 ${(total / 1024 / 1024).toFixed(2)}MB`).toBeLessThan(2 * 1024 * 1024);
  });

  it('字符集规模合理（扫描生成，非手写遗漏）', () => {
    expect(manifest.charsetSize).toBeGreaterThan(500);
  });
});

describe('T12 字体路径与加载顺序正确', () => {
  const loader = readFileSync(resolve(ROOT, 'src/game/visual/FontLoader.ts'), 'utf8');
  const boot = readFileSync(resolve(ROOT, 'src/game/scenes/BootScene.ts'), 'utf8');

  it('字体 URL 经 BASE_URL 拼接（vite base 是 ./，写死路径会 404）', () => {
    expect(loader).toContain('import.meta.env.BASE_URL');
    expect(loader).toMatch(/assets\/fonts\//);
  });

  it('BootScene 在进入大厅前加载字体（规格 MUST：加载完再建文本）', () => {
    expect(boot).toContain('loadBundledFonts');
    // 加载与 scene.start 有先后关系：start 必须在字体 Promise 之后
    const idxLoad = boot.indexOf('loadBundledFonts()');
    const idxStart = boot.indexOf("this.scene.start('LobbyScene')");
    expect(idxLoad).toBeGreaterThan(-1);
    expect(idxStart).toBeGreaterThan(idxLoad);
  });

  it('加载失败不阻断启动（不能卡在启动画面），但有记录', () => {
    expect(boot).toContain('fontLoadReport');
    expect(loader).toMatch(/catch|failed/);
  });

  it('声明了 unicode-range（否则浏览器只取其中一个分片，另一半缺字）', () => {
    expect(loader).toContain('unicodeRange');
    expect(loader).toContain('unicode-range');
  });
});

describe('T12 字体族已全量替换（不再用 monospace 泛型）', () => {
  const files = [
    'src/game/scenes/GameScene.ts',
    'src/game/scenes/UIScene.ts',
    'src/game/scenes/LobbyScene.ts',
    'src/game/scenes/SettingsScene.ts',
    'src/game/tutorial/TutorialController.ts',
    'src/game/ui/electronCoreWidget.ts'
  ];

  it('Phaser 文本不再使用 fontFamily: monospace', () => {
    for (const f of files) {
      const s = readFileSync(resolve(ROOT, f), 'utf8');
      expect(s, `${f} 仍用 monospace`).not.toContain("fontFamily: 'monospace'");
    }
  });

  it('index.html 不再用 font-family: monospace', () => {
    const s = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(s).not.toContain('font-family: monospace');
    expect(s).toContain('--cr-font-body');
  });

  it('字体栈落到内置族名，而不是泛型关键字', () => {
    expect(FONT_STACK).toContain(FONT_FAMILY.body);
    expect(FONT_STACK).not.toMatch(/^\s*monospace/);
  });

  it('关键数字使用 tabular-nums（数值变化不抖动）', () => {
    expect(FONT_STACK_NUMERIC).toBe(FONT_STACK);
    expect(readFileSync(resolve(ROOT, 'src/ui/hud.css'), 'utf8')).toContain('font-variant-numeric: tabular-nums');
  });
});

describe('T12 字体族名与 CSS 变量一致', () => {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

  it('index.html 声明的族名与 FontLoader 导出一致', () => {
    expect(html).toContain(`'${FONT_FAMILY.body}'`);
    expect(html).toContain(`'${FONT_FAMILY.display}'`);
  });
});
