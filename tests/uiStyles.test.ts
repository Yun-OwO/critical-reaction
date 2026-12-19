import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readUiSource, readUiCss, readIndexHtml, uiStyleFiles, ROOT } from './helpers/uiSource';

/**
 * DOM UI 的样式分层与预览页（2026-12-12 用户：「把 HTML UI 做成方便修改和实时预览的形式」）。
 *
 * 拆分后的约定：
 *  1. 样式全部住在 `src/ui/styles/*.css`，由 `index.ts` 按编号顺序 import（级联顺序 = 覆盖顺序）；
 *  2. index.html 只留「首帧兜底」的一小段内联样式，其余一律不在 HTML 里；
 *  3. 预览页 `ui-preview.html` 与游戏共用同一份样式，不允许另起一套。
 *
 * 这几条一旦破了，「改样式能热更新、预览页与游戏一致」这个前提就不成立了。
 */

const STYLE_DIR = resolve(ROOT, 'src/ui/styles');
const INDEX_TS = readFileSync(resolve(STYLE_DIR, 'index.ts'), 'utf8');
const MAIN = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');
const PREVIEW = readFileSync(resolve(ROOT, 'src/ui/preview/main.ts'), 'utf8');
const HTML = readIndexHtml();

describe('UI 样式分层', () => {
  it('每个样式文件都被 index.ts 按编号顺序 import（没有孤儿文件）', () => {
    const files = uiStyleFiles();
    expect(files.length, '样式文件太少，拆分可能没生效').toBeGreaterThanOrEqual(8);
    for (const file of files) {
      expect(INDEX_TS, `${file} 没有被 src/ui/styles/index.ts import`).toContain(`import './${file}';`);
    }
    // 顺序必须与文件名排序一致：级联顺序 = 设计系统的覆盖顺序
    const imported = [...INDEX_TS.matchAll(/import '\.\/([^']+\.css)';/g)].map((m) => m[1]);
    expect(imported).toEqual(files);
  });

  it('游戏与预览页都从同一个入口取样式', () => {
    expect(MAIN, 'main.ts 没有走样式统一入口').toMatch(/import '\.\/ui\/styles\/index';/);
    expect(PREVIEW, '预览页没有复用游戏样式').toMatch(/import '\.\.\/styles\/index';/);
    // 也不允许谁绕过入口直接 import 单个 css
    expect(MAIN).not.toMatch(/import '\.\/ui\/styles\/[0-9]/);
  });

  it('index.html 只保留首帧兜底样式（其余都在 css 文件里）', () => {
    const inline = /<style>([\s\S]*?)<\/style>/.exec(HTML)?.[1] ?? '';
    expect(inline.length, 'index.html 的内联样式又变多了').toBeLessThan(1400);
    expect(inline, '首帧兜底里要有背景色，否则会闪白').toContain('background');
    // 面板样式不该回到 HTML 里
    expect(inline).not.toMatch(/\.ui-panel\s*\{/);
    expect(inline).not.toMatch(/\.upgrade-card\s*\{/);
  });

  it('游戏内禁止文本选择，但输入框仍然可选（读术语解释时不该触发复制）', () => {
    const inline = /<style>([\s\S]*?)<\/style>/.exec(HTML)?.[1] ?? '';
    const all = inline + readUiCss();
    expect(all, '缺少 user-select: none').toMatch(/user-select:\s*none/);
    expect(all, '输入框必须能选中文本').toMatch(/input[^{]*\{[^}]*user-select:\s*text/);
  });

  it('聚合器能拿到全部样式（老守卫依赖它）', () => {
    const source = readUiSource();
    const css = readUiCss();
    expect(source).toContain(css.slice(0, 200));
    // 只有一个 <style> 块：否则用 /<style>([\s\S]*?)<\/style>/ 取样式的守卫会只拿到第一块。
    // 注意样式文件自己的注释里会提到「<style>」字样，所以只数**标记部分**：
    const markupPart = source.slice(0, source.indexOf('\n<style>\n'));
    expect(markupPart).not.toContain('<style>');
    expect((source.match(/\n<style>\n/g) ?? []).length).toBe(1);
    // 占位注释里不能出现 `/*`，否则去注释的正则会吃掉后面的 HTML（含启动脚本）
    expect(source).not.toMatch(/<!--[^>]*\/\*/);
  });

  it('预览页是独立的开发入口，且不复制游戏标记', () => {
    const previewHtml = readFileSync(resolve(ROOT, 'ui-preview.html'), 'utf8');
    expect(previewHtml).toContain('/src/ui/preview/main.ts');
    expect(previewHtml, '预览页不该自己写样式').not.toMatch(/<style>/);
    // 标记必须从 index.html 现取，而不是在预览页里复制一份
    expect(PREVIEW).toMatch(/fetch\('\/index\.html'\)/);
    expect(PREVIEW).toMatch(/UI_SURFACES/);
    // vite 的入口仍是 index.html（预览页不进包）
    expect(HTML).toContain('/src/main.ts');
  });
});
