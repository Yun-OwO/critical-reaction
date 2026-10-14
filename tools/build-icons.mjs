/**
 * 生成内置几何 SVG 图标（T12 / 规格 R21「关键图标全用本地几何 SVG」）
 *
 * ## 为什么必须是 SVG 而不是字符
 *
 * 原实现用字符当图标：`❤ ⚔ 💨 🗡 🔮 🛡 🔥 ❄ ⚡ ☢ ⚗ ▤ ⚛ ⬡ ✦`……
 * 这些要么是 **Emoji**（不同平台渲染成完全不同的彩色字形，Windows 上甚至是
 * 单色符号），要么是装饰性符号区字符（实测在 Noto Sans SC / ZCOOL 的
 * 子集里**全部缺失**，会静默回退到系统字体）。
 *
 * 两种情况都直接违反 R21「跨设备一致」，且**不会报错**——只会让图标在
 * 各设备上长得不一样。
 *
 * ## 设计约束（对齐 R01）
 *
 * - 封闭几何、棱角分明 + 正圆，单主体；
 * - 细描边、无填充面 → 霓虹勾线感（赛博朋克）；
 * - 24×24 视框，2px 描边，round linejoin（棱角处不炸毛）；
 * - 纯路径，不用文字/字体（字体缺失会变形）。
 *
 * 用法：`node tools/build-icons.mjs` → 写入 `assets/icons/*.svg`
 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';

/**
 * 路径数据来自 `src/game/visual/iconPaths.ts`（唯一真实来源）。
 * 这里做一次**受限解析**而不是再抄一份——抄两份必然漂移，
 * 之前就漂移过一次（schoolCat 的 `v4.2` vs `v4.4`），靠测试才发现。
 *
 * 解析方式：截取 `export const ICON_PATHS = {` 到配对的 `} as const;`，
 * 再用 eval 构造对象。文件是我们自己生成的结构化字面量，不接受外部输入。
 */
function loadPaths() {
  const src = readFileSync('src/game/visual/iconPaths.ts', 'utf8');
  const start = src.indexOf('export const ICON_PATHS = {');
  if (start < 0) throw new Error('未找到 ICON_PATHS');
  const from = src.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error('ICON_PATHS 花括号不配对');
  // 去掉 `as const` 后作为对象字面量求值
  const literal = src.slice(from, end).replace(/\s*as const\s*$/, '');
  // eslint-disable-next-line no-new-func
  return new Function(`return (${literal});`)();
}

/** 24×24 视框内的图标定义：[pathData, ...]。描边由外层统一加。 */
const ICONS = loadPaths();


mkdirSync('assets/icons', { recursive: true });
let n = 0;
for (const [name, paths] of Object.entries(ICONS)) {
  const body = paths
    .map((d) => `  <path d="${d}" />`)
    .join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"
  fill="none" stroke="currentColor" stroke-width="1.6"
  stroke-linecap="round" stroke-linejoin="round">
${body}
</svg>
`;
  writeFileSync(`assets/icons/${name}.svg`, svg);
  n += 1;
}
console.log(`已生成 ${n} 个几何 SVG 图标 → assets/icons/`);
console.log('（stroke 用 currentColor，运行时可按状态着色）');