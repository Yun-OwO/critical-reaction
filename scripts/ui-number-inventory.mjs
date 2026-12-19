#!/usr/bin/env node
/**
 * 第二批（UI 数值）的存量盘点：把「UI 里到底有多少个数字、分别是什么」数清楚。
 *
 * 为什么需要单独一个脚本：`config:audit` 只统计「命名常量」是否走配置，
 * 而 UI 的绝大部分数字根本不是一个命名常量——它们直接写在 CSS 声明里
 * （`padding: 6px 10px`、`font-size: 13px`、`z-index: 76`……）。要判断
 * 「该不该全部进配置」，先得知道它们按属性、按单位、按重复度各是什么形状。
 *
 * 用法：
 *   node scripts/ui-number-inventory.mjs           # 概览
 *   node scripts/ui-number-inventory.mjs --json    # 机器可读（做基线用）
 *   node scripts/ui-number-inventory.mjs --top 30  # 某个榜单的条数
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const HTML = readFileSync(join(ROOT, 'index.html'), 'utf8');

/** 抽出 <style> 里的 CSS（本项目只有一个 style 块）。 */
function extractCss(html) {
  const m = /<style>([\s\S]*?)<\/style>/.exec(html);
  return m ? m[1] : '';
}

/** 抽出 markup（</style> 之后到 <script> 之前）。 */
function extractMarkup(html) {
  const after = html.slice(html.indexOf('</style>'));
  return after;
}

const CSS = extractCss(HTML);
const MARKUP = extractMarkup(HTML);

/** 去掉注释，保留结构（注释里也有数字，不能算进样式里）。 */
const CSS_CODE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** 声明级别的拆分：selector { decls }。 */
function rules(code) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of code.matchAll(re)) {
    const selector = m[1].trim();
    if (!selector || selector.startsWith('@')) continue;
    const decls = m[2]
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d.includes(':'));
    out.push({ selector, decls });
  }
  return out;
}

const PROP_RE = /^\s*([a-z-]+)\s*:\s*([\s\S]*)$/i;
const UNIT_RE = /(?<![\w-])(-?\d*\.?\d+)(px|rem|em|%|ms|s|vh|vw|vmin|vmax|deg|fr|dvh|svh|lvh|ch|ex|pt|cm|mm|in|q)\b/gi;
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;
const FUNC_COLOR_RE = /\b(?:rgba?|hsla?|color-mix)\([^)]*\)/gi;
const EASE_RE = /cubic-bezier\(([^)]*)\)/gi;
const VAR_RE = /var\(--[a-z0-9-]+/gi;

const RULES = rules(CSS_CODE);

/** 逐条声明扫描，按「属性 + 单位」归档。 */
function scanCss() {
  const byUnit = {};
  const byProp = {};
  const byPropUnit = {};
  let declsTotal = 0;
  let declsWithNumbers = 0;
  const zIndexes = {};
  const colors = {};
  const eases = [];
  let varRefs = 0;

  for (const r of RULES) {
    for (const d of r.decls) {
      declsTotal += 1;
      const pm = PROP_RE.exec(d);
      if (!pm) continue;
      const prop = pm[1].toLowerCase();
      let value = pm[2];
      const nums = [...value.matchAll(UNIT_RE)];
      const hexes = value.match(HEX_RE) ?? [];
      const funcs = value.match(FUNC_COLOR_RE) ?? [];
      const units = new Set(nums.map((n) => n[2].toLowerCase()));
      const hasNumber = nums.length > 0 || hexes.length > 0 || funcs.length > 0;
      if (hasNumber) declsWithNumbers += 1;
      for (const n of nums) {
        const u = n[2].toLowerCase();
        byUnit[u] = (byUnit[u] ?? 0) + 1;
        byProp[prop] = (byProp[prop] ?? 0) + 1;
        const k = `${prop} (${u})`;
        byPropUnit[k] = (byPropUnit[k] ?? 0) + 1;
      }
      for (const h of hexes) colors[h.toLowerCase()] = (colors[h.toLowerCase()] ?? 0) + 1;
      for (const f of funcs) colors[f.replace(/\s+/g, '')] = (colors[f.replace(/\s+/g, '')] ?? 0) + 1;
      for (const e of value.matchAll(EASE_RE)) eases.push(e[1].replace(/\s+/g, ' ').trim());
      varRefs += (value.match(VAR_RE) ?? []).length;
      if (prop === 'z-index') zIndexes[value.trim()] = (zIndexes[value.trim()] ?? 0) + 1;
    }
  }
  return { byUnit, byProp, byPropUnit, declsTotal, declsWithNumbers, zIndexes, colors, eases, varRefs };
}

/** 同一 selector + 同一属性被重复声明了几次（覆盖层的代价）。 */
function duplicateDeclarations() {
  const seen = new Map();
  for (const r of RULES) {
    for (const d of r.decls) {
      const pm = PROP_RE.exec(d);
      if (!pm) continue;
      const key = `${r.selector}|||${pm[1].toLowerCase()}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  const dups = [...seen.entries()].filter(([, n]) => n > 1);
  return { duplicatedKeys: dups.length, top: dups.sort((a, b) => b[1] - a[1]).slice(0, 10) };
}

/** markup 里 style="" 内联数字（Figma 交接时常见来源）。 */
function markupInline() {
  const styles = [...MARKUP.matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  let nums = 0;
  for (const s of styles) nums += ([...s.matchAll(UNIT_RE)]).length;
  return { styleAttrs: styles.length, numbers: nums };
}

/** UI 相关 TS 文件的内联数字（uiScale / Menu / motion / renderGate / hudHealthBar …）。 */
function scanUiTs() {
  const dirs = [join(ROOT, 'src/ui'), join(ROOT, 'src/game/ui'), join(ROOT, 'src/game/visual')];
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.ts')) {
        const text = readFileSync(p, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/[^\n]*/g, '')
          .replace(/`(?:\\.|[^`\\])*`/g, '""')
          .replace(/'(\\.|[^'\\])*'/g, '""')
          .replace(/"(\\.|[^"\\])*"/g, '""');
        const count = ([...text.matchAll(/(?<![\w.$])(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)(?![\w.])/g)]).length;
        const colors = ([...text.matchAll(/0x[0-9a-fA-F]{6}\b/g)]).length;
        out.push({ file: relative(ROOT, p).replaceAll('\\', '/'), count, colors });
      }
    }
  };
  for (const d of dirs) walk(d);
  return out.sort((a, b) => b.count - a.count);
}

/** 命名常量违规（第二批要迁的部分）。 */
function namedUiConsts() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith('.ts')) files.push(p);
    }
  };
  walk(join(ROOT, 'src/ui'));
  walk(join(ROOT, 'src/game/ui'));
  const re = /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]+)\s*=\s*(-?\d+(?:\.\d+)?)\s*;/gm;
  const out = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(re)) {
      out.push({ file: relative(ROOT, f).replaceAll('\\', '/'), name: m[1], value: m[2] });
    }
  }
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const topIdx = argv.indexOf('--top');
  const top = topIdx >= 0 ? Number(argv[topIdx + 1]) || 15 : 15;

  const css = scanCss();
  const dups = duplicateDeclarations();
  const inline = markupInline();
  const uiTs = scanUiTs();
  const named = namedUiConsts();
  const mediaBlocks = (CSS_CODE.match(/@media/g) ?? []).length;
  const keyframes = (CSS_CODE.match(/@keyframes/g) ?? []).length;

  const report = {
    css: {
      rules: RULES.length,
      declarations: css.declsTotal,
      declarationsWithNumbers: css.declsWithNumbers,
      varRefs: css.varRefs,
      byUnit: css.byUnit,
      byProp: Object.fromEntries(Object.entries(css.byProp).sort((a, b) => b[1] - a[1])),
      byPropUnit: Object.fromEntries(Object.entries(css.byPropUnit).sort((a, b) => b[1] - a[1])),
      zIndexes: css.zIndexes,
      colors: css.colors,
      eases: [...new Set(css.eases)],
      mediaBlocks,
      keyframes,
      duplicatedDeclSelectorProperty: dups.duplicatedKeys,
      duplicatedTop: dups.top
    },
    markup: inline,
    uiTs,
    namedConsts: named
  };

  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('=== index.html 内联 CSS ===');
  console.log(`规则 ${report.css.rules} 条 / 声明 ${report.css.declarations} 条，其中 ${report.css.declarationsWithNumbers} 条含数字`);
  console.log(`@media ${mediaBlocks} 个 / @keyframes ${keyframes} 个 / var(--cr-*) 引用 ${report.css.varRefs} 次`);
  console.log(`同「选择器 + 属性」被重复声明 ${dups.duplicatedKeys} 组`);
  console.log('\n按单位统计：');
  for (const [unit, n] of Object.entries(css.byUnit).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${unit}`);
  console.log(`\n色值 ${Object.keys(css.colors).length} 种（含 rgba/hex），z-index 档 ${Object.keys(css.zIndexes).length} 个，缓动曲线 ${new Set(css.eases).size} 条`);
  console.log(`\nCSS 数字最多的属性（前 ${top}）：`);
  for (const [prop, n] of Object.entries(css.byProp).slice(0, top)) console.log(`  ${String(n).padStart(5)}  ${prop}`);

  console.log('\n=== markup ===');
  console.log(`style="" 内联 ${inline.styleAttrs} 处，含数字 ${inline.numbers} 个`);

  console.log('\n=== UI 相关 TS 内联数字（前 10） ===');
  for (const f of uiTs.slice(0, 10)) console.log(`  ${String(f.count).padStart(5)} (${f.colors} 色)  ${f.file}`);

  console.log('\n=== 仍写死字面量的 UI 命名常量 ===');
  for (const n of named) console.log(`  ${n.file}  ${n.name} = ${n.value}`);
}

main();
