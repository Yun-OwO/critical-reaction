import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * DOM UI 的源码聚合器（2026-12-12）。
 *
 * 背景：为了让「改样式 → 立刻看到效果」，样式已从 index.html 的 `<style>` 拆到
 * `src/ui/styles/*.css`（由 `src/main.ts` 按编号顺序 import，Vite 热更新）。
 * 但很多守卫测试是拿 index.html 当「整个 DOM UI 的源码」在 grep 的，
 * 拆分后它们会全部失效。这里提供三种读法，测试按需要选：
 *
 * - `readIndexHtml()`：只有标记 + 首帧兜底样式；
 * - `readUiCss()`：全部拆出去的样式（按编号顺序，级联顺序与运行时一致）；
 * - `readUiSource()`：**等价于拆分前的 index.html**（标记 + 全部样式），
 *   老测试直接换这一行即可，行为与拆分前一致。
 */
export const ROOT = resolve(__dirname, '../..');

export function readIndexHtml(): string {
  return readFileSync(resolve(ROOT, 'index.html'), 'utf8');
}

/** 从 index.html 里取出内联兜底样式（`<style>…</style>`，可能不存在）。 */
export function readInlineStyle(): string {
  const html = readIndexHtml();
  const m = html.match(/<style>([\s\S]*?)<\/style>/);
  return m ? m[1] : '';
}

export function readUiCss(): string {
  const dir = resolve(ROOT, 'src/ui/styles');
  const files = readdirSync(dir).filter((f) => f.endsWith('.css')).sort();
  return files.map((f) => `/* ${f} */\n${readFileSync(resolve(dir, f), 'utf8')}`).join('\n');
}

export function readUiSource(): string {
  // 关键：把 index.html 自带的 <style> 摘掉，再合成**唯一一个** <style> 块。
  // 老测试用 /<style>([\s\S]*?)<\/style>/ 取样式，若源码里有两个 style 块，
  // 非贪婪匹配只会拿到第一个（首帧兜底那几行），断言会全部落空。
  const html = readIndexHtml().replace(/<style>[\s\S]*?<\/style>/, '<!-- ui-styles: 见 src/ui/styles/ 目录 -->');
  return `${html}\n<style>\n${readUiCss()}\n${readInlineStyle()}\n</style>\n`;
}

/** 样式文件清单（按级联顺序）：给「某个文件必须存在/必须被 import」这类守卫用。 */
export function uiStyleFiles(): string[] {
  const dir = resolve(ROOT, 'src/ui/styles');
  return readdirSync(dir).filter((f) => f.endsWith('.css')).sort();
}
