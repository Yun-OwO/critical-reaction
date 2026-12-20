/** `node tools/build-icons.mjs`：用与 DOM 同源的路径、材质输出独立 SVG。 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

// 使用项目已有编译器，兼容不支持直接 import TypeScript 的 Node 版本。
const source = readFileSync(new URL('../src/game/visual/iconPaths.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
});
const { ICON_PATHS, printSignal, iconSvg } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const dir = new URL('../assets/icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(ICON_PATHS)) {
  const svg = iconSvg(name, 24, printSignal(name)).replaceAll('<path ', '\n  <path ').replace('</svg>', '\n</svg>');
  writeFileSync(new URL(`${name}.svg`, dir), `${svg}\n`);
}
console.log(`已生成 ${Object.keys(ICON_PATHS).length} 个光管科学符号 SVG 图标 → assets/icons/`);
