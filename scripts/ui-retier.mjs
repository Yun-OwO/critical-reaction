#!/usr/bin/env node
/**
 * 数值档位「再精简」：把 2026-12-08 那版按值生成的 162 个令牌压到最小集合。
 *
 * 三条规则（对应本轮三个要求）：
 *
 *   1. **合并档位**：只在「偏移看不出来」的范围内合并。圆角 ≤2px、透明度 ≤0.1、
 *      时长 ≤200ms、alpha ≤0.05 —— 超过就不合，宁可留两档。
 *   2. **特例回字面量**：一次性美术值（40px 圆角、3px 强调边框、染料光谱色、
 *      低频调色板色）不进配置表，直接写字面量；配置表只留「会被复用」的档。
 *   3. **元素相关值不设档**：`letter-spacing` 单位是 em，天然随 font-size 缩放，
 *      再给它做档位表没有信息量 —— 全部还原成 em 字面量；`border-radius: 50%`、
 *      `0`、`100%` 这类结构值同理。
 *
 * 用法：node scripts/ui-retier.mjs [--dry]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const HTML_PATH = resolve(ROOT, 'index.html');
const dry = !process.argv.includes('--apply');

// ── 新档位（精简后）───────────────────────────────────────────────────────
/** 圆角：0 / 4 / 6 / 12 / 16 / 胶囊。4 与 6 是「小圆角」的两档，不能合（一个是小点，一个是小卡片）。 */
const RADIUS = [
  { tok: '--cr-r-0', px: 0 },
  { tok: '--cr-r-xs', px: 4 },
  { tok: '--cr-r-s', px: 6 },
  { tok: '--cr-r-m', px: 12 },
  { tok: '--cr-r-l', px: 16 },
  { tok: '--cr-r-pill', px: 999 }
];
/** 边框：发丝 / 常规。1.5 → 常规，3px（强调）回字面量。 */
const BORDER = [
  { tok: '--cr-bw-1', px: 1 },
  { tok: '--cr-bw-2', px: 2 }
];
/** 透明度：4 档 + 端点。 */
const OPACITY = [
  { tok: '--cr-o-0', v: 0 },
  { tok: '--cr-o-015', v: 0.15 },
  { tok: '--cr-o-04', v: 0.4 },
  { tok: '--cr-o-055', v: 0.55 },
  { tok: '--cr-o-07', v: 0.7 },
  { tok: '--cr-o-085', v: 0.85 },
  { tok: '--cr-o-1', v: 1 }
];
/** 时长：短交互四档（沿用 MOTION 语义名）+ 长演出三档。 */
const DURATION = [
  { tok: '--cr-d-press', ms: 120 },
  { tok: '--cr-d-exit', ms: 180 },
  { tok: '--cr-d-enter', ms: 260 },
  { tok: '--cr-d-page', ms: 420 },
  { tok: '--cr-d-panel', ms: 500 },
  { tok: '--cr-d-long-1', ms: 800 },
  { tok: '--cr-d-toast', ms: 1000 },
  { tok: '--cr-d-long-2', ms: 1200 },
  { tok: '--cr-d-long-3', ms: 1600 }
];
/** 颜色 alpha：9 档。 */
const ALPHA = [0, 0.08, 0.16, 0.25, 0.4, 0.55, 0.7, 0.85, 1];

/** 调色板：删掉 0 引用的 4 个（amber/orange/red/blood），过于低频的 2 个回字面量。 */
const PALETTE_DROP = ['amber', 'orange', 'red', 'blood'];
const PALETTE_TO_LITERAL = ['pink', 'gray'];

// ── 读取 ─────────────────────────────────────────────────────────────────
const HTML = readFileSync(HTML_PATH, 'utf8');
const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(HTML);
if (!styleMatch) throw new Error('找不到 <style>');
let CSS = styleMatch[1];

/** 当前令牌定义（值） */
const defs = new Map();
// 后定义覆盖先定义（与层叠一致）：令牌块里的 #071522 必须盖住早先的 rgb(7,21,34)
for (const m of CSS.matchAll(/(--cr-[a-z0-9_-]+)\s*:\s*([^;{}]+);/g)) defs.set(m[1], m[2].trim());

const num = (v) => {
  const m = /^(-?[\d.]+)(px|ms|s|em|rem)?$/.exec(String(v).trim());
  if (!m) return null;
  let n = Number(m[1]);
  if (m[2] === 's') n *= 1000;
  if (m[2] === 'rem') n *= 16;
  return n;
};

/** 找最近的档位；返回 {tok, delta} 或 null（超出容差）。 */
function nearest(value, list, key, tolerance, preferNonZero = false) {
  let best = null;
  let bestDelta = Infinity;
  for (const item of list) {
    const d = Math.abs(item[key] - value);
    // 并列时：圆角优先保留「圆」而不是「直」——2px 的圆点被吸成 0 会变成方角
    const tieBreak = preferNonZero && d === bestDelta && item[key] > (best?.[key] ?? -Infinity);
    if (d < bestDelta || tieBreak) {
      best = item;
      bestDelta = d;
    }
  }
  // 容差比较加 epsilon：0.4-0.3 在浮点下是 0.10000000000000003，会漏掉刚好卡线的档
  return bestDelta <= tolerance + 1e-9 ? { item: best, delta: bestDelta } : null;
}

const report = [];
const note = (family, from, to, delta) => report.push({ family, from, to, delta });
const replaceVar = (css, name, next) => {
  const re = new RegExp(`var\\(\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)`, 'g');
  const n = (css.match(re) ?? []).length;
  if (n) css = css.replace(re, next);
  return { css, n };
};

// ── 圆角 ─────────────────────────────────────────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-r-(?:\d+|pill|xs|s|m|l)$/.test(name)) continue;
  const px = num(value);
  if (px === null) continue;
  if (px >= 40 && px < 999) {
    const { css } = replaceVar(CSS, name, `${px}px`);
    CSS = css;
    note('圆角', `${px}px`, '字面量（一次性大圆角）', 0);
    continue;
  }
  const hit = nearest(px, RADIUS, 'px', 2, true);
  if (!hit) continue;
  if (hit.item.tok === name) continue;
  const { css, n } = replaceVar(CSS, name, `var(${hit.item.tok})`);
  CSS = css;
  if (n) note('圆角', `${px}px`, hit.item.tok, hit.delta);
}

// ── 边框 ─────────────────────────────────────────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-bw-/.test(name)) continue;
  const px = num(value);
  if (px === null) continue;
  if (px >= 3) {
    CSS = replaceVar(CSS, name, `${px}px`).css;
    note('边框', `${px}px`, '字面量（强调边框）', 0);
    continue;
  }
  const hit = nearest(px, BORDER, 'px', 0.5);
  if (!hit || hit.item.tok === name) continue;
  const { css, n } = replaceVar(CSS, name, `var(${hit.item.tok})`);
  CSS = css;
  if (n) note('边框', `${px}px`, hit.item.tok, hit.delta);
}

// ── 字距：整体撤销档位（em 本身即元素相关值） ────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-ls-/.test(name)) continue;
  const v = value.trim();
  const { css, n } = replaceVar(CSS, name, v);
  CSS = css;
  if (n) note('字距', v, 'em 字面量（随 font-size 缩放，不设档）', 0);
}

// ── 透明度 ───────────────────────────────────────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-o-/.test(name)) continue;
  const v = num(value);
  if (v === null) continue;
  const hit = nearest(v, OPACITY, 'v', 0.1);
  if (!hit || hit.item.tok === name) continue;
  const { css, n } = replaceVar(CSS, name, `var(${hit.item.tok})`);
  CSS = css;
  if (n) note('透明度', String(v), hit.item.tok, hit.delta);
}

// ── 时长 ─────────────────────────────────────────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-d-/.test(name)) continue;
  const ms = num(value);
  if (ms === null) continue;
  const hit = nearest(ms, DURATION, 'ms', 200);
  if (!hit || hit.item.tok === name) continue;
  const { css, n } = replaceVar(CSS, name, `var(${hit.item.tok})`);
  CSS = css;
  if (n) note('时长', `${ms}ms`, hit.item.tok, hit.delta);
}

// ── 颜色 alpha ───────────────────────────────────────────────────────────
for (const [name, value] of [...defs]) {
  if (!/^--cr-a-/.test(name)) continue;
  const v = Number(value);
  if (Number.isNaN(v)) continue;
  let best = ALPHA[0];
  for (const a of ALPHA) if (Math.abs(a - v) < Math.abs(best - v)) best = a;
  const tok = `--cr-a-${Math.round(best * 100)}`;
  if (tok === name) continue;
  const { css, n } = replaceVar(CSS, name, `var(${tok})`);
  CSS = css;
  if (n) note('颜色 alpha', String(v), tok, Math.abs(best - v));
}

// ── 兜底扫尾：按「名字里的数值」再映射一遍 ──────────────────────────────
// 有些引用在上一轮就已脱离定义（例如定义被删掉、只剩 var(--cr-o-0_3)），
// 靠 defs 驱动的循环永远碰不到它们；这里直接解析令牌名里的数值再映射一次。
const nameNum = (n) => Number(n.replace('_', '.'));
const sweepFamily = (prefix, ladder, key, tolerance, format, preferNonZero = false) => {
  const re = new RegExp(`var\\(\s*(${prefix}[0-9][a-z0-9_]*)\\s*\\)`, 'g');
  CSS = CSS.replace(re, (whole, name) => {
    const raw = name.slice(prefix.length);
    const v = nameNum(raw.endsWith('ms') ? raw.slice(0, -2) : raw);
    if (!Number.isFinite(v)) return whole;
    const hit = nearest(v, ladder, key, tolerance, preferNonZero);
    if (!hit) return whole;
    note('兜底', `${name}`, `var(${hit.item.tok})`, hit.delta);
    return `var(${hit.item.tok})`;
  });
};
sweepFamily('--cr-r-', RADIUS, 'px', 2, null, true);
sweepFamily('--cr-bw-', BORDER, 'px', 0.5, null);
sweepFamily('--cr-o-', OPACITY, 'v', 0.1, null);
sweepFamily('--cr-d-', DURATION, 'ms', 200, null);
sweepFamily('--cr-a-', ALPHA.map((a) => ({ tok: `--cr-a-${Math.round(a * 100)}`, v: a })), 'v', 0.05, null);

// ── 调色板：低频色回字面量，无用色删除 ──────────────────────────────────
for (const base of PALETTE_TO_LITERAL) {
  const single = `--cr-${base}`;
  const rgb = `--cr-rgb-${base}`;
  const value = defs.get(rgb);
  const singleValue = defs.get(single);
  // 实色引用 → rgb(...) 字面量；带 alpha 的引用 → rgba(...) 字面量
  CSS = CSS.replace(new RegExp(`rgba\\(var\\(${rgb}\\),\\s*var\\((--cr-a-\\d+)\\)\\)`, 'g'), (whole, aTok) => {
    const alpha = defs.get(aTok) ?? '1';
    return `rgba(${value ?? '0, 0, 0'}, ${alpha})`;
  });
  CSS = CSS.replace(new RegExp(`rgba\\(var\\(${rgb}\\),\\s*([\\d.]+)\\)`, 'g'), (w, a) => `rgba(${value}, ${a})`);
  CSS = CSS.replace(new RegExp(`rgb\\(var\\(${rgb}\\)\\)`, 'g'), `rgb(${value})`);
  CSS = replaceVar(CSS, single, singleValue ?? `rgb(${value})`).css;
  note('调色板', base, '字面量（低频色）', 0);
}
for (const base of PALETTE_DROP) {
  note('调色板', base, '删除（0 引用）', 0);
}

// ── 重写令牌块 ───────────────────────────────────────────────────────────
const MARK_START = '/* @ui-tokens:start */';
const MARK_END = '/* @ui-tokens:end */';
const stripRe = new RegExp(`\\s*${MARK_START.replace(/[*]/g, '\\*')}[\\s\\S]*?${MARK_END.replace(/[*]/g, '\\*')}\\s*`, 'g');
CSS = CSS.replace(stripRe, '\n');

/** 只保留仍被引用的档位（精简的关键：不再输出用不到的档）。 */
const used = (tok) => CSS.includes(`var(${tok})`);
const line = (items) => items.filter((x) => used(x.tok)).map((x) => `${x.tok}: ${x.value}`).join('; ');

const block = `      ${MARK_START}
      /* ===== 数值档位令牌（2026-12-08 建立 / 2026-12-10 精简）=====
         只保留被引用的档；一次性美术值、em 字距、50%/0 这类结构值一律不设档。
         重新生成：node scripts/ui-retier.mjs --apply */
      :root {
        ${line(RADIUS.map((x) => ({ tok: x.tok, value: x.px >= 999 ? '999px' : `${x.px}px` })))};
        ${line(BORDER.map((x) => ({ tok: x.tok, value: `${x.px}px` })))};
        ${OPACITY.map((x) => ({ tok: x.tok, value: String(x.v) })).filter((x) => used(x.tok) || x.v === 0).map((x) => `${x.tok}: ${x.value}`).join('; ')};
        ${line(DURATION.map((x) => ({ tok: x.tok, value: `${x.ms}ms` })))};
        ${ALPHA.map((a) => `--cr-a-${Math.round(a * 100)}: ${a}`).join('; ')};
        ${[...defs.keys()].filter((k) => /^--cr-rgb-/.test(k) && !PALETTE_DROP.concat(PALETTE_TO_LITERAL).some((b) => k === `--cr-rgb-${b}`)).map((k) => `${k}: ${defs.get(k)}`).join('; ')};
        ${[...defs.keys()].filter((k) => /^--cr-(?:bg-|ink|curtain|panel-deep|accent|mint|gold|danger|violet|fuchsia|indigo|spring|accent-hi|text-|white|black|muted)/.test(k) && !/^--cr-rgb-/.test(k) && k !== '--cr-r-0' && k !== '--cr-r-s' && k !== '--cr-r-m' && k !== '--cr-r-l' && k !== '--cr-r-xs' && k !== '--cr-r-pill').map((k) => `${k}: ${defs.get(k)}`).join('; ')};
        ${[...defs.keys()].filter((k) => /^--cr-z-/.test(k)).map((k) => `${k}: ${defs.get(k)}`).join('; ')};
      }
      ${MARK_END}
`;
const anchor = /(:root\s*\{[^}]*--cr-text-dim:[^}]*\}\n)/.exec(CSS);
CSS = anchor ? CSS.replace(anchor[0], `${anchor[0]}${block}`) : `${block}${CSS}`;

if (!dry) writeFileSync(HTML_PATH, HTML.replace(styleMatch[0], `<style>${CSS}</style>`));

// ── 报告 ─────────────────────────────────────────────────────────────────
const fam = {};
for (const r of report) {
  fam[r.family] ??= [];
  fam[r.family].push(r);
}
console.log(`${dry ? '预检' : '已写入'}｜CSS ${styleMatch[1].length} → ${CSS.length} 字符`);
for (const [f, rows] of Object.entries(fam)) {
  const maxD = Math.max(...rows.map((r) => r.delta ?? 0));
  console.log(`\n[${f}] ${rows.length} 组映射，最大偏移 ${maxD}`);
  for (const r of rows) console.log(`  ${r.from} → ${r.to}${r.delta ? `（Δ${r.delta}）` : ''}`);
}
const tokCount = (CSS.match(/var\(--cr-[a-z0-9_-]+\)/g) ?? []).length;
const tokUniq = new Set([...CSS.matchAll(/var\((--cr-[a-z0-9_-]+)\)/g)].map((m) => m[1])).size;
console.log(`\n引用 ${tokCount} 次 / 唯一令牌 ${tokUniq} 个`);
