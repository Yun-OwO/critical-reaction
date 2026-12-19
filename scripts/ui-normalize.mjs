#!/usr/bin/env node
/**
 * UI 数值归一化：把 CSS 里的「圆角 / 边框粗细 / 字符间距 / 透明度 / 动画时长 /
 * 层级 / 颜色」统一收进档位，并改写成 `var(--cr-*)` 引用。
 *
 * 为什么是脚本而不是手改：这些值在 3264 条声明里出现 1000+ 次，手改必然漏，
 * 漏一次就出现「同一个圆角两个写法」——正是这次要消灭的问题。
 *
 * 设计原则（三条，缺一不可）：
 *   1. **只吸附到既有观感附近**：圆角 ≤1px、时长 ≤50ms、透明度 ≤0.03、
 *      颜色通道 ≤8 —— 超过就不动，报出来人工看；
 *   2. **功能表达式不碰**：`calc(...)`、`var(...)`、`50%`、`currentColor`
 *      这类是计算/语义，不是「档位」；
 *   3. **z-index 不改值只命名**：层级顺序是行为（谁压谁），改了会翻车，
 *      所以令牌化但保留原数值。
 *
 * 用法：
 *   node scripts/ui-normalize.mjs --dry     # 只出报告（默认）
 *   node scripts/ui-normalize.mjs --apply   # 写入 index.html
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const HTML_PATH = resolve(ROOT, 'index.html');

// ── 档位表 ───────────────────────────────────────────────────────────────
/** 圆角（px）：0 / 2 / 3 / 4 / 5 / 6 / 8 / 10 / 12 / 14 / 16 / 40，另有胶囊与正圆。 */
const RADIUS = [0, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 40];
/** 边框粗细（px）：发丝 / 中 / 粗。 */
const BORDER_W = [1, 1.5, 2, 3];
/** 字符间距（em）。 */
// 字距档位 = 实际在用的全部值（2026-12-08 实测 19 个）：
// 归一化的目标是「同一值只有一个写法」，不是「把设计重新调一遍」，
// 所以这里刻意覆盖到 .01/.05/.14/.18/.22/.3/.42 这些既有档，避免任何可见的字宽变化。
const TRACKING = [0, 0.01, 0.02, 0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.18, 0.2, 0.22, 0.24, 0.3, 0.32, 0.42, 0.5];
/** 透明度档位 = 实际在用的全部值（归一化统一写法，不重调观感）。 */
const OPACITY = [0, 0.12, 0.18, 0.3, 0.34, 0.38, 0.4, 0.45, 0.46, 0.5, 0.55, 0.6, 0.62, 0.7, 0.74, 0.75, 0.8, 0.85, 0.86, 0.92, 1];
/** 时长档位 = 实际在用的全部值（ms）。取全集而不是粗档：
 *  动画时长短 50ms 就是另一种手感，归一化只统一写法、不重调节奏。 */
const DURATION = [120, 150, 160, 180, 200, 240, 250, 300, 350, 360, 400, 450, 500, 600, 700, 800, 850, 900, 1000, 1100, 1150, 1200, 1350, 1600];
/** 颜色 alpha 档位。 */
const ALPHA = [0, 0.05, 0.08, 0.12, 0.16, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

/** 调色板：既有 14 个 --cr-* 色 + 从使用频率里收敛出来的语义色（2026-12-08）。 */
const PALETTE = [
  // 底色系（原来散着 12 种近似深蓝，统一成 3 档 + ink）
  { name: 'bg-0', rgb: [14, 21, 36] },
  { name: 'bg-1', rgb: [11, 20, 32] },
  { name: 'bg-2', rgb: [6, 17, 29] },
  { name: 'ink', rgb: [3, 8, 14] },
  // 这两个色被测试跨源核对（sceneCurtain 比 motion.ts 的 SCENE_TRANSITION.color；
  // 战报底部渐变必须等于面板底色），所以必须精确成档，不能被吸附走样。
  { name: 'curtain', rgb: [7, 21, 34] },
  { name: 'panel-deep', rgb: [6, 13, 22] },
  // 主色与冷色
  { name: 'accent', rgb: [103, 232, 249] },
  { name: 'accent-hi', rgb: [130, 235, 255] },
  // 文字色必须与 :root 里既有令牌的 RGB 完全一致（否则重新定义会改掉全站文字色）
  { name: 'text-hi', rgb: [232, 244, 251] },
  { name: 'text-md', rgb: [203, 213, 225] },
  { name: 'text-lo', rgb: [154, 219, 236] },
  { name: 'text-dim', rgb: [100, 116, 139] },
  // 这两个是「UI 里高频出现但既有令牌没覆盖」的灰蓝，单独成档
  { name: 'muted', rgb: [145, 168, 184] },
  { name: 'gray', rgb: [156, 163, 175] },
  // 正/负向
  { name: 'mint', rgb: [110, 231, 183] },
  { name: 'spring', rgb: [92, 255, 177] },
  { name: 'gold', rgb: [253, 224, 71] },
  { name: 'amber', rgb: [234, 179, 8] },
  { name: 'orange', rgb: [249, 115, 22] },
  { name: 'danger', rgb: [251, 113, 133] },
  { name: 'red', rgb: [239, 68, 68] },
  { name: 'blood', rgb: [107, 20, 20] },
  // alu 特殊色（染料光谱/异质）
  { name: 'violet', rgb: [192, 132, 252] },
  { name: 'indigo', rgb: [167, 139, 250] },
  { name: 'fuchsia', rgb: [232, 121, 249] },
  { name: 'pink', rgb: [245, 208, 254] },
  { name: 'white', rgb: [255, 255, 255] },
  { name: 'black', rgb: [0, 0, 0] }
];
/** 颜色吸附上限：单通道差 > 12 就不吸附（否则会把「青色」吸成「白色」）。 */
const RGB_TOLERANCE = 12;

const pct = (v, list) => {
  const a = Number(v);
  if (!Number.isFinite(a)) return null;
  let best = list[0];
  let bestD = Infinity;
  for (const cand of list) {
    const d = Math.abs(cand - a);
    if (d < bestD) {
      best = cand;
      bestD = d;
    }
  }
  return { value: best, delta: bestD, exact: bestD === 0 };
};

const fmt = (n) => String(Number(n.toFixed(4)));
/** 自定义属性名只允许 ident 字符：小数点必须换掉，否则 `--cr-ls-0.08` 整条声明无效。 */
const key = (n) => fmt(n).replace('.', '_');

// ── 解析 ─────────────────────────────────────────────────────────────────
const HTML = readFileSync(HTML_PATH, 'utf8');
const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(HTML);
if (!styleMatch) throw new Error('找不到 <style> 块');
let CSS = styleMatch[1];
const ORIGINAL_CSS = CSS;

const records = [];
const push = (category, from, to, delta) => records.push({ category, from, to, delta });

/** 在 CSS 里找到函数调用（括号配平），返回区间。 */
function findCalls(source, fnNames) {
  const out = [];
  for (let i = 0; i < source.length; i += 1) {
    for (const fn of fnNames) {
      if (source.startsWith(`${fn}(`, i) && (i === 0 || !/[\w-]/.test(source[i - 1]))) {
        let depth = 0;
        let j = i + fn.length;
        for (; j < source.length; j += 1) {
          if (source[j] === '(') depth += 1;
          else if (source[j] === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        out.push({ start: i, end: j + 1, text: source.slice(i, j + 1) });
        i = j;
        break;
      }
    }
  }
  return out;
}

// ── 1) 圆角 ──────────────────────────────────────────────────────────────
function normalizeRadius(css) {
  return css.replace(/border-radius:([^;}]+);/g, (whole, raw) => {
    const value = raw.trim();
    if (/var\(|calc\(|inherit|unset/.test(value)) return whole;
    const parts = value.split(/\s+/);
    const mapped = parts.map((p) => {
      if (p === '50%') return { text: '50%' };
      if (p === '0') return { text: 'var(--cr-r-0)' };
      const mm = /^([\d.]+)rem$/.exec(p);
      const mp = /^([\d.]+)px$/.exec(p);
      if (!mm && !mp) return null;
      const px = mm ? Number(mm[1]) * 16 : Number(mp[1]);
      if (px >= 999) return { text: 'var(--cr-r-pill)', from: p, to: '--cr-r-pill', delta: 0 };
      const snapped = pct(px, RADIUS);
      if (!snapped || snapped.delta > 1) return null;
      return { text: `var(--cr-r-${key(snapped.value)})`, from: p, to: `--cr-r-${key(snapped.value)}`, delta: snapped.delta };
    });
    if (mapped.some((x) => x === null)) return whole;
    for (const x of mapped) if (x.from) push('radius', x.from, x.to, x.delta);
    return `border-radius:${mapped.map((x) => x.text).join(' ')};`;
  });
}

// ── 2) 边框粗细 ──────────────────────────────────────────────────────────
function normalizeBorderWidth(css) {
  return css.replace(/(border|border-top|border-bottom|border-left|border-right|border-width):([^;}]+);/g, (whole, prop, raw) => {
    const value = raw.trim();
    if (!/(\d*\.?\d+)px/.test(value)) return whole;
    let changed = false;
    const next = value.replace(/(\d*\.?\d+)px/g, (m, n) => {
      const px = Number(n);
      if (px === 0) return m;
      const snapped = pct(px, BORDER_W);
      if (!snapped || snapped.delta > 0.5) return m;
      changed = true;
      push('border', `${n}px`, `--cr-bw-${key(snapped.value)}`, snapped.delta);
      return `var(--cr-bw-${key(snapped.value)})`;
    });
    return changed ? `${prop}:${next};` : whole;
  });
}

// ── 3) 字符间距 ──────────────────────────────────────────────────────────
function normalizeTracking(css) {
  return css.replace(/letter-spacing:([^;}]+);/g, (whole, raw) => {
    const value = raw.trim();
    if (/var\(|calc\(/.test(value)) return whole;
    const em = /^(-?[\d.]+)em$/.exec(value);
    if (!em) return whole;
    const snapped = pct(Number(em[1]), TRACKING);
    // 阈值 0.005em（≈0.08px/字）：只合并等价写法，不允许出现可见的字符位移
    if (!snapped || snapped.delta > 0.005) return whole;
    push('tracking', value, `--cr-ls-${key(snapped.value)}`, snapped.delta);
    return `letter-spacing:var(--cr-ls-${key(snapped.value)});`;
  });
}

// ── 4) 透明度 ────────────────────────────────────────────────────────────
function normalizeOpacity(css) {
  return css.replace(/(^|[;{\s])opacity:([^;}!]+)(!important)?;/g, (whole, lead, raw, imp) => {
    const value = raw.trim();
    if (/var\(|calc\(/.test(value)) return whole;
    const n = Number(value);
    if (!Number.isFinite(n) || n === 0 || n === 1) return whole;
    const snapped = pct(n, OPACITY);
    if (!snapped || snapped.delta > 0.01) return whole;
    push('opacity', value, `--cr-o-${key(snapped.value)}`, snapped.delta);
    return `${lead}opacity:var(--cr-o-${key(snapped.value)})${imp ?? ''};`;
  });
}

// ── 5) 时长 ──────────────────────────────────────────────────────────────
function normalizeDuration(css) {
  return css.replace(/(transition|animation|animation-duration|transition-duration):([^;}]+);/g, (whole, prop, raw) => {
    const value = raw.trim();
    let changed = false;
    const next = value.replace(/([\d.]+)(ms|s)\b/g, (m, num, unit, offset, full) => {
      // 已经是令牌（var(--cr-d-150ms)）就不要再包一层
      if (full.slice(Math.max(0, offset - 12), offset).includes('--cr-d-')) return m;
      const ms = unit === 's' ? Number(num) * 1000 : Number(num);
      if (!Number.isFinite(ms) || ms <= 1) return m;
      const snapped = pct(ms, DURATION);
      // 阈值 20ms：超过就不动，避免把「一次性演出」的节奏改掉
      if (!snapped || snapped.delta > 20) return m;
      changed = true;
      push('duration', m, `--cr-d-${fmt(snapped.value)}ms`, snapped.delta);
      return `var(--cr-d-${fmt(snapped.value)}ms)`;
    });
    return changed ? `${prop}:${next};` : whole;
  });
}

// ── 6) 层级（只命名，不改值） ─────────────────────────────────────────────
const Z_NAMES = { '-2': 'behind', '-1': 'under', 1: 'base', 2: 'base-2', 3: 'base-3', 4: 'base-4', 20: 'raised' };
function normalizeZIndex(css) {
  return css.replace(/z-index:([^;}]+);/g, (whole, raw) => {
    const value = raw.trim();
    if (/var\(/.test(value)) return whole;
    const name = value === '76' ? 'panel' : value === '78' ? 'panel-top' : value === '80' ? 'overlay' : value === '82' ? 'overlay-1' : value === '85' ? 'overlay-2' : value === '88' ? 'curtain' : value === '100' ? 'hud' : value === '250' ? 'toast' : value === '300' ? 'critical' : value === '320' ? 'critical-top' : value === '70' ? 'under-overlay' : Z_NAMES[value];
    if (!name) return whole;
    push('z-index', value, `--cr-z-${name}`, 0);
    return `z-index:var(--cr-z-${name});`;
  });
}

// ── 7) 颜色 ──────────────────────────────────────────────────────────────
function parseColor(text) {
  if (text.startsWith('#')) {
    let h = text.slice(1);
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const m = /^rgba?\(([^)]*)\)$/.exec(text.replace(/\s+/g, ''));
  if (!m) return null;
  const parts = m[1].split(',').map((x) => Number(x));
  if (parts.length < 3 || parts.some((x) => Number.isNaN(x))) return null;
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

function nearestBase(color) {
  let best = PALETTE[0];
  let bestD = Infinity;
  for (const p of PALETTE) {
    const d = Math.max(
      Math.abs(p.rgb[0] - color.r),
      Math.abs(p.rgb[1] - color.g),
      Math.abs(p.rgb[2] - color.b)
    );
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return { palette: best, dist: bestD };
}

const SKIP_BLOCK = /:root|dye-spectrum-band/;

/** 一条声明内的颜色替换（跳过自定义属性、var() 内嵌颜色）。 */
function colorizeDecl(prop, value) {
  let out = value;
  // rgb()/rgba() 调用
  const calls = findCalls(out, ['rgba', 'rgb']).reverse();
  for (const call of calls) {
    const color = parseColor(call.text);
    if (!color) continue;
    const { palette, dist } = nearestBase(color);
    if (dist > RGB_TOLERANCE) {
      push('color', call.text.replace(/\s+/g, ''), `未吸附（最近 ${palette.name} 差 ${dist}）`, dist);
      continue;
    }
    const alpha = pct(color.a, ALPHA);
    if (!alpha) continue;
    // 透明度差 >0.02 说明这是「一次性精确值」，保留字面量，只把 RGB 换成令牌
    if (alpha.delta > 0.02) {
      push('color', call.text.replace(/\s+/g, ''), `${palette.name}/alpha=${fmt(color.a)}`, dist);
      out = out.slice(0, call.start) + `rgba(var(--cr-rgb-${palette.name}), ${fmt(color.a)})` + out.slice(call.end);
      continue;
    }
    const replacement =
      alpha.value >= 1 && ['white', 'black', 'accent', 'mint', 'gold', 'danger', 'violet', 'text-hi', 'text-md', 'text-lo', 'text-dim', 'bg-0', 'bg-1', 'bg-2'].includes(palette.name)
        ? `var(--cr-${palette.name})`
        : alpha.value >= 1
          ? `rgb(var(--cr-rgb-${palette.name}))`
          : `rgba(var(--cr-rgb-${palette.name}), var(--cr-a-${Math.round(alpha.value * 100)}))`;
    push('color', call.text.replace(/\s+/g, ''), `${palette.name}@${fmt(alpha.value)}`, dist);
    out = out.slice(0, call.start) + replacement + out.slice(call.end);
  }
  // 十六进制
  out = out.replace(/#[0-9a-fA-F]{3,8}\b/g, (hex) => {
    const color = parseColor(hex);
    if (!color) return hex;
    const { palette, dist } = nearestBase(color);
    if (dist > RGB_TOLERANCE) {
      push('color', hex, `未吸附（最近 ${palette.name} 差 ${dist}）`, dist);
      return hex;
    }
    const alpha = pct(color.a, ALPHA);
    const replacement =
      alpha && alpha.value >= 1 ? `var(--cr-${palette.name})` : `rgba(var(--cr-rgb-${palette.name}), ${fmt(color.a)})`;
    push('color', hex, `${palette.name}@${fmt(alpha ? alpha.value : 1)}`, dist);
    return replacement;
  });
  return { value: out, prop };
}

function normalizeColors(css) {
  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (whole, selector, body) => {
    if (SKIP_BLOCK.test(selector)) return whole;
    const decls = body.split(';').map((d) => {
      const i = d.indexOf(':');
      if (i < 0) return d;
      const prop = d.slice(0, i).trim();
      if (prop.startsWith('--')) return d; // 自定义属性本身是定义，不能再自引用
      return `${d.slice(0, i)}:${colorizeDecl(prop, d.slice(i + 1)).value}`;
    });
    return `${selector}{${decls.join(';')}}`;
  });
}

// ── 令牌块 ───────────────────────────────────────────────────────────────
/** 幂等标记：重复运行只替换两者之间的内容，不会叠加第二份。 */
const MARK_START = '/* @ui-tokens:start */';
const MARK_END = '/* @ui-tokens:end */';

function tokenBlock() {
  const radius = RADIUS.map((v) => `--cr-r-${key(v)}: ${v}px`).join('; ');
  const border = BORDER_W.map((v) => `--cr-bw-${key(v)}: ${v}px`).join('; ');
  const tracking = TRACKING.map((v) => `--cr-ls-${key(v)}: ${v}em`).join('; ');
  const opacity = OPACITY.map((v) => `--cr-o-${key(v)}: ${v}`).join('; ');
  const duration = DURATION.map((v) => `--cr-d-${v}ms: ${v}ms`).join('; ');
  const alpha = ALPHA.map((v) => `--cr-a-${Math.round(v * 100)}: ${v}`).join('; ');
  const single = PALETTE.map((p) => `--cr-${p.name}: rgb(${p.rgb.join(', ')})`).join('; ');
  const rgb = PALETTE.map((p) => `--cr-rgb-${p.name}: ${p.rgb.join(', ')}`).join('; ');
  const z = `--cr-z-behind: -2; --cr-z-under: -1; --cr-z-base: 1; --cr-z-base-2: 2; --cr-z-base-3: 3; --cr-z-base-4: 4;
        --cr-z-raised: 20; --cr-z-under-overlay: 70; --cr-z-panel: 76; --cr-z-panel-top: 78; --cr-z-overlay: 80;
        --cr-z-overlay-1: 82; --cr-z-overlay-2: 85; --cr-z-curtain: 88; --cr-z-hud: 100; --cr-z-toast: 250;
        --cr-z-critical: 300; --cr-z-critical-top: 320`;
  return `      ${MARK_START}
      /* ===== 数值档位令牌（2026-12-08 归一化，脚本生成；勿手改，改配置后重跑 npm run ui:normalize）=====
         圆角/边框/字距/透明度/时长/层级/颜色 各有唯一档位表，业务 CSS 只写 var()。 */
      :root {
        ${radius}; --cr-r-pill: 999px;
        ${border};
        ${tracking};
        ${opacity};
        ${duration};
        ${alpha};
        ${single};
        ${rgb};
        --cr-curtain: #071522;
        ${z};
      }
      ${MARK_END}
`;
}

// ── 反归一化（仅内部用：生成对照页 / 二次归一化基底）───────────────────
function denormalize(css) {
  const defs = new Map();
  for (const m of css.matchAll(/(--cr-[a-z0-9_-]+)\s*:\s*([^;{}]+);/g)) if (!defs.has(m[1])) defs.set(m[1], m[2].trim());
  let out = css;
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(/var\(\s*(--cr-[a-z0-9_-]+)\s*(?:,\s*([^()]*))?\)/g, (w, n, fb) => defs.get(n) ?? fb ?? w);
    if (next === out) break;
    out = next;
  }
  out = out.replace(/\s*\/\* @ui-tokens:start \*\/[\s\S]*?\/\* @ui-tokens:end \*\/\s*/g, '\n');
  return out;
}

// ── 主流程 ───────────────────────────────────────────────────────────────
const apply = process.argv.includes('--apply');
if (process.argv.includes('--denormalize')) {
  const denorm = denormalize(CSS);
  const out = process.argv.includes('--apply') ? HTML.replace(styleMatch[0], `<style>${denorm}</style>`) : '';
  if (out) writeFileSync(resolve(ROOT, 'index.denorm.html'), out);
  console.log(`反归一化：${CSS.length} → ${denorm.length} 字符${out ? '（已写 index.denorm.html）' : ''}`);
  process.exit(0);
}
CSS = normalizeRadius(CSS);
CSS = normalizeBorderWidth(CSS);
CSS = normalizeTracking(CSS);
CSS = normalizeOpacity(CSS);
CSS = normalizeDuration(CSS);
CSS = normalizeZIndex(CSS);
CSS = normalizeColors(CSS);

if (apply) {
  // 幂等：先移除上一次生成的块（标记之间），再插到既有设计令牌 :root 之后
  const stripRe = new RegExp(`\\s*/\\* @ui-tokens:start \\*/[\\s\\S]*?/\\* @ui-tokens:end \\*/\\s*`, 'g');
  CSS = CSS.replace(stripRe, '\n');
  const anchor = /(:root\s*\{[^}]*--cr-text-dim:[^}]*\}\n)/.exec(CSS);
  CSS = anchor ? CSS.replace(anchor[0], `${anchor[0]}${tokenBlock()}`) : `${tokenBlock()}${CSS}`;
  const next = HTML.replace(styleMatch[0], `<style>${CSS}</style>`);
  writeFileSync(HTML_PATH, next);
}

// 校验：每个 var(--cr-*) 引用都要能找到定义，否则运行期会静默失效
const defined = new Set([...CSS.matchAll(/(--cr-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const used = new Set([...CSS.matchAll(/var\((--cr-[a-z0-9-]+)/g)].map((m) => m[1]));
const missing = [...used].filter((v) => !defined.has(v));
if (missing.length) {
  console.log(`\n⚠ 未定义的变量引用 ${missing.length} 个（会导致该声明整条失效）：`);
  for (const m of missing.slice(0, 20)) console.log(`  ${m}`);
}

const byCat = {};
for (const r of records) {
  byCat[r.category] ??= { count: 0, maxDelta: 0, samples: new Map() };
  const c = byCat[r.category];
  c.count += 1;
  c.maxDelta = Math.max(c.maxDelta, r.delta ?? 0);
  const key = `${r.from} → ${r.to}`;
  c.samples.set(key, (c.samples.get(key) ?? 0) + 1);
}
const showMax = Number(process.argv.find((a) => a.startsWith('--samples='))?.split('=')[1] ?? 6);
console.log(`${apply ? '已写入' : '预检（未写盘）'}｜CSS ${ORIGINAL_CSS.length} → ${CSS.length} 字符`);
for (const [cat, info] of Object.entries(byCat)) {
  console.log(`\n[${cat}] ${info.count} 处替换，最大偏移 ${info.maxDelta.toFixed(3)}`);
  const sorted = [...info.samples.entries()].sort((a, b) => b[1] - a[1]);
  for (const [k, n] of sorted.slice(0, showMax)) console.log(`  ${String(n).padStart(4)}  ${k}`);
  if (sorted.length > showMax) console.log(`  …另有 ${sorted.length - showMax} 种映射`);
}
const unsnapped = records.filter((r) => (r.to ?? '').startsWith('未吸附'));
if (unsnapped.length) {
  console.log(`\n未吸附 ${unsnapped.length} 处（超出容差，需人工看）：`);
  const uniq = [...new Set(unsnapped.map((r) => `${r.from}（${r.to}）`))];
  for (const u of uniq.slice(0, 12)) console.log(`  ${u}`);
}
