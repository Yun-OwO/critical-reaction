#!/usr/bin/env node
/**
 * Figma 导出 → 项目 SVG 规范 的归一化 + 验收（默认只读，不写盘）。
 *
 * 为什么需要这一层：Figma 的 SVG 导出是「给浏览器看的」，本项目的资产规范是
 * 「给 Phaser + 一套既成画法看的」，两者之间有四道硬门禁（见
 * tests/svgDetail.test.ts、tests/roomThemeIcons.test.ts）：
 *
 *   1. 禁止 <image> / <linearGradient> / <radialGradient> / <filter> / <pattern>
 *      —— 渐变会把「五阶明暗」压平，本项目的明暗是硬边色块不是渐变；
 *   2. stroke-width 必须落在合法阶梯 1.2–3.4（且是 0.2 步进）；
 *   3. 文件里第一处 stroke-width 必须是主轮廓线宽（Figma 图层顺序常常不是这样）；
 *   4. 排线必须是 <g> 包一组 <line>、组线宽 = room-combat 的 1.2；
 *      明暗面必须是 fill="#rrggbb" + fill-opacity 的硬边面。
 *
 * 本脚本把 Figma 的产物压成符合上述规范的形态，再按测试的口径逐条复检。
 * 它不会画图，也不会替你补明暗面——缺的东西只报 WARN，由人或重画决定。
 *
 * 用法：
 *   node scripts/figma-import.mjs --in docs/figma-in                      # 预检（不写盘）
 *   node scripts/figma-import.mjs --in docs/figma-in --write              # 归一化后写回 --out
 *   node scripts/figma-import.mjs --selfcheck                             # 用现有 70 张资产自检
 *
 * 依赖：@xmldom/xmldom（tests/ 已在用，node_modules 内已有；若被移除，需补进 devDependencies）
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve, basename, join, dirname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const ROOT = resolve(import.meta.dirname, '..');

/** 与 tests/svgDetail.test.ts 同源：合法描边阶梯。 */
export const LEGAL_WIDTHS = ['1.2', '1.4', '1.6', '1.8', '2', '2.2', '2.4', '2.6', '2.8', '3', '3.2', '3.4'];
/** 大尺寸资产（玩家 128、Boss 192、polymer 112）在用的更粗一档——既有画法，不得被吸附掉。 */
export const EXTENDED_WIDTHS = ['3.6', '3.8', '4'];

/** 按画布尺寸选线宽阶梯：≥112px 的画布允许 3.6/3.8/4（既有玩家与 Boss 就这么画）。 */
export function ladderFor(viewBox) {
  const vb = String(viewBox || '').split(/[\s,]+/).map(Number);
  const maxSide = vb.length === 4 ? Math.max(vb[2], vb[3]) : 0;
  return maxSide >= 112 ? [...LEGAL_WIDTHS, ...EXTENDED_WIDTHS] : LEGAL_WIDTHS;
}

/** R02 禁项：raster / 渐变 / 滤镜 / 图案。 */
export const BANNED_TAGS = ['image', 'linearGradient', 'radialGradient', 'filter', 'pattern'];
/** 参与「节点数」统计的画面元素（与测试一致）。 */
const NODE_TAGS = ['path', 'line', 'circle', 'polygon', 'polyline'];
/** 需要做数值规整的属性（保留 2 位小数，去掉浮点尾巴）。 */
const NUMERIC_ATTRS = [
  'x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry',
  'x1', 'y1', 'x2', 'y2', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity',
  'stroke-miterlimit', 'stroke-dashoffset'
];
/** Figma 特有、对渲染无意义但会让 diff 噪声爆炸的属性。 */
const DROP_ATTRS = ['data-name', 'data-tag', 'class', 'xml:space'];

const num = (v) => Number.parseFloat(String(v));
const round2 = (v) => {
  const n = Math.round(num(v) * 100) / 100;
  return String(n);
};

/** 把任意线宽吸附到最近的合法阶梯（并列时取更粗的一档：小尺寸下更耐看）。 */
export function snapWidth(w, ladder = LEGAL_WIDTHS) {
  const v = num(w);
  if (!Number.isFinite(v)) return null;
  let best = ladder[0];
  let bestD = Infinity;
  for (const cand of ladder) {
    const d = Math.abs(num(cand) - v);
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) < 1e-9 && num(cand) > num(best))) {
      best = cand;
      bestD = d;
    }
  }
  return best;
}

function parseStyle(style) {
  const out = {};
  for (const part of String(style).split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

/** 收集 defs 里渐变的第一档颜色，用于把 url(#id) 压成实色。 */
function collectFlattenColors(doc) {
  const map = new Map();
  for (const tag of ['linearGradient', 'radialGradient', 'pattern']) {
    for (const el of Array.from(doc.getElementsByTagName(tag))) {
      const stops = Array.from(el.getElementsByTagName('stop'));
      let color = null;
      for (const s of stops) {
        const c = s.getAttribute('stop-color');
        if (c && c !== 'none' && c !== 'transparent') { color = c; break; }
        const style = s.getAttribute('style');
        if (style) {
          const m = /stop-color\s*:\s*([^;]+)/.exec(style);
          if (m) { color = m[1].trim(); break; }
        }
      }
      const id = el.getAttribute('id');
      if (id) map.set(id, color);
    }
  }
  return map;
}

function roundPathData(d) {
  return String(d).replace(/-?\d*\.?\d+(?:e-?\d+)?/gi, (m) => round2(m));
}

/** 归一化一棵 SVG DOM（原地修改）。返回改动清单，供报告使用。 */
export function normalize(doc, opts) {
  const notes = [];
  const flatten = collectFlattenColors(doc);

  // 1) 丢掉 Figma 的元信息层
  for (const tag of ['title', 'desc', 'metadata', 'style']) {
    for (const el of Array.from(doc.getElementsByTagName(tag))) {
      el.parentNode?.removeChild(el);
      notes.push(`removed <${tag}>`);
    }
  }

  // 2) url(#渐变) → 实色；filter 引用直接摘掉
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of ['fill', 'stroke']) {
      const v = el.getAttribute?.(attr);
      if (v && v.startsWith('url(')) {
        const id = v.replace(/^url\(#?/, '').replace(/\)$/, '');
        const color = flatten.get(id);
        if (color) {
          el.setAttribute(attr, color);
          notes.push(`flattened ${attr}=url(#${id}) → ${color}`);
        } else {
          notes.push(`WARN unresolved ${attr}=url(#${id})（保持原样，需人工确认）`);
        }
      }
    }
    if (el.getAttribute?.('filter')) {
      el.removeAttribute('filter');
      notes.push('dropped filter attribute');
    }
  }

  // 3) style="" 内联成属性（Phaser 走的 DOMParser 不解析 CSS 类）
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    const style = el.getAttribute?.('style');
    if (!style) continue;
    for (const [k, v] of Object.entries(parseStyle(style))) {
      if (!el.getAttribute(k)) el.setAttribute(k, v);
    }
    el.removeAttribute('style');
    notes.push('inlined style=');
  }

  // 4) 删掉 defs 里的渐变/图案/滤镜，只留 clipPath（排线靠它，测试允许）
  for (const defs of Array.from(doc.getElementsByTagName('defs'))) {
    for (const child of Array.from(defs.childNodes)) {
      const name = child.nodeName;
      if (BANNED_TAGS.includes(name)) {
        defs.removeChild(child);
        notes.push(`removed <defs><${name}>`);
      }
    }
    const remaining = Array.from(defs.childNodes ?? []).filter((n) => n.nodeType === 1);
    if (remaining.length === 0) {
      defs.parentNode?.removeChild(defs);
      notes.push('removed empty <defs>');
    }
  }

  // 5) 逐元素：数值规整 / 线宽吸附 / 清垃圾属性
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    if (!el.getAttribute) continue;
    for (const a of DROP_ATTRS) if (el.getAttribute(a) !== null) el.removeAttribute(a);

    const w = el.getAttribute('stroke-width');
    if (w) {
      const snapped = snapWidth(w, opts.ladder);
      if (snapped && snapped !== w) {
        el.setAttribute('stroke-width', snapped);
        notes.push(`stroke-width ${w} → ${snapped}`);
      }
    }
    for (const a of NUMERIC_ATTRS) {
      const v = el.getAttribute(a);
      if (v && v !== 'none' && Number.isFinite(num(v)) && !/^url\(/.test(v)) {
        const r = round2(v);
        if (r !== v) el.setAttribute(a, r);
      }
    }
    const d = el.getAttribute('d');
    if (d) {
      const r = roundPathData(d);
      if (r !== d) {
        el.setAttribute('d', r);
        notes.push('rounded path d');
      }
    }
  }

  // 6) 排线组：<g> 直接包 <line> → 组线宽强制 1.2，子线不再自带线宽（继承）
  for (const g of Array.from(doc.getElementsByTagName('g'))) {
    const lines = Array.from(g.childNodes).filter((n) => n.nodeName === 'line');
    if (lines.length === 0) continue;
    if (g.getAttribute('stroke-width') !== '1.2') {
      g.setAttribute('stroke-width', '1.2');
      notes.push('hatch group stroke-width → 1.2');
    }
    for (const ln of lines) {
      if (ln.getAttribute?.('stroke-width') !== null) {
        ln.removeAttribute('stroke-width');
        notes.push('hatch line stroke-width removed (inherit)');
      }
    }
  }

  // 7) 主轮廓必须排在最前：测试读的是「文件里第一处 stroke-width」。
  //    只重排同级兄弟、不跨 <g> 的 transform/clip 边界，几何不会变。
  const host = doc.documentElement;
  if (host && opts.outlineWidth) {
    const withWidth = Array.from(doc.getElementsByTagName('*')).filter(
      (el) => el.getAttribute?.('stroke-width') !== null && el.nodeName !== 'defs'
    );
    const inDefs = (el) => {
      let n = el.parentNode;
      while (n) { if (n.nodeName === 'defs') return true; n = n.parentNode; }
      return false;
    };
    const drawn = withWidth.filter((el) => !inDefs(el));
    const firstNow = drawn[0];
    if (firstNow && firstNow.getAttribute('stroke-width') !== opts.outlineWidth) {
      let target = firstNow;
      let bestW = -Infinity;
      for (const el of drawn) {
        const w = num(el.getAttribute('stroke-width'));
        if (Number.isFinite(w) && w > bestW) { bestW = w; target = el; }
      }
      // 排线组不参与：它们必须保持 1.2
      const isHatch = (el) => Array.from(el.childNodes ?? []).some((n) => n.nodeName === 'line');
      if (!isHatch(target)) {
        target.setAttribute('stroke-width', opts.outlineWidth);
        notes.push(`outline stroke-width → ${opts.outlineWidth}`);
      }
      // 沿父链把自己与容器依次提到最前（只在同级内移动）
      let cur = target;
      let guard = 0;
      while (cur.parentNode && cur.parentNode !== host && guard < 12) {
        const parent = cur.parentNode;
        if (parent.firstChild !== cur) {
          parent.removeChild(cur);
          parent.insertBefore(cur, parent.firstChild);
          notes.push('reordered: outline to front');
        }
        cur = parent;
        guard += 1;
      }
      if (host.firstChild !== cur) {
        host.removeChild(cur);
        host.insertBefore(cur, host.firstChild);
        notes.push('reordered: container to front');
      }
    }
  }

  // 8) 根节点：viewBox 钉死，width/height 由 viewBox 推出（Phaser raster 尺寸来源）
  const svg = doc.documentElement;
  if (svg) {
    if (opts.viewBox && svg.getAttribute('viewBox') !== opts.viewBox) {
      svg.setAttribute('viewBox', opts.viewBox);
      notes.push(`viewBox → ${opts.viewBox}`);
    }
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (vb.length === 4) {
      const [w, h] = [Math.round(vb[2]), Math.round(vb[3])];
      if (svg.getAttribute('width') !== String(w)) { svg.setAttribute('width', String(w)); }
      if (svg.getAttribute('height') !== String(h)) { svg.setAttribute('height', String(h)); }
    }
    for (const a of ['xmlns', 'xmlns:xlink']) {
      if (!svg.getAttribute(a)) svg.setAttribute(a, a === 'xmlns' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xlink');
    }
  }

  return notes;
}

/** 按测试口径逐条验收，返回 { pass, fails[], warns[] }。 */
export function validate(svgText, opts) {
  const fails = [];
  const warns = [];
  for (const banned of BANNED_TAGS) {
    if (svgText.includes(`<${banned}`)) fails.push(`含禁用元素 <${banned}>`);
  }
  const ladder = opts.ladder ?? LEGAL_WIDTHS;
  const widths = [...new Set([...svgText.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => m[1]))];
  for (const w of widths) if (!ladder.includes(w)) fails.push(`非法线宽 ${w}（阶梯 ${ladder[0]}–${ladder[ladder.length - 1]}）`);

  const first = /stroke-width="([\d.]+)"/.exec(svgText);
  if (opts.outlineWidth && first?.[1] !== opts.outlineWidth) {
    fails.push(`第一处 stroke-width 是 ${first?.[1] ?? '无'}，应为 ${opts.outlineWidth}`);
  }

  const body = svgText.replace(/<!--[\s\S]*?-->/g, '').replace(/<defs>[\s\S]*?<\/defs>/g, '');
  const nodes = [...body.matchAll(/<(?:path|line|circle|polygon|polyline)\b/g)].length;
  if (opts.minNodes && nodes < opts.minNodes) fails.push(`节点数 ${nodes} < ${opts.minNodes}`);
  else if (!opts.minNodes && nodes < 6) warns.push(`节点数偏少（${nodes}）`);

  // 排线组要用 DOM 判断：正则匹配嵌套 <g> 会把外层容器误判成排线组
  const hatch = [];
  {
    const parsed = new DOMParser().parseFromString(svgText, 'text/xml');
    for (const g of Array.from(parsed.getElementsByTagName('g'))) {
      const lines = Array.from(g.childNodes ?? []).filter((n) => n.nodeType === 1 && n.nodeName === 'line');
      if (lines.length === 0) continue;
      hatch.push(g.getAttribute('stroke-width') ?? '');
    }
  }
  if (hatch.length === 0) warns.push('没有 <g> 包住的 <line> 排线组');
  for (const w of hatch) if (w !== '1.2') fails.push(`排线组线宽 ${w} ≠ 1.2`);

  const shades = [...body.matchAll(/<(path|polygon|polyline)\b([^>]*)>/g)]
    .map((m) => m[2])
    .filter((attrs) => /fill="#[0-9a-f]{6}"/i.test(attrs) && /fill-opacity="/.test(attrs));
  if (shades.length === 0) warns.push('没有硬边明暗面（fill=#rrggbb + fill-opacity）');

  const colors = [...new Set([...svgText.matchAll(/stroke="#([0-9a-f]{6})"/gi)].map((m) => `#${m[1].toLowerCase()}`))];
  for (const c of opts.themeStrokes ?? []) {
    if (!colors.includes(c.toLowerCase())) fails.push(`缺少主题描边 ${c}`);
  }

  if (opts.viewBox && !svgText.includes(`viewBox="${opts.viewBox}"`)) fails.push(`viewBox 不是 ${opts.viewBox}`);
  return { pass: fails.length === 0, fails, warns, nodes, widths };
}

/** 极简美化输出：一层一缩进，元素一行（与现有资产的可读风格一致）。 */
export function serialize(doc) {
  const ESELF = new Set(['path', 'line', 'circle', 'polygon', 'polyline', 'rect', 'use', 'stop', 'ellipse']);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const head = (n) => {
    const attrs = [];
    for (let i = 0; i < n.attributes.length; i += 1) {
      const a = n.attributes[i];
      attrs.push(`${a.name}="${esc(a.value)}"`);
    }
    return attrs.length ? `${n.nodeName} ${attrs.join(' ')}` : n.nodeName;
  };
  const walk = (n, depth) => {
    const pad = '  '.repeat(depth);
    if (n.nodeType === 3) {
      const t = n.nodeValue.trim();
      return t ? `${pad}${esc(t)}` : '';
    }
    if (n.nodeType !== 1) return '';
    const kids = Array.from(n.childNodes).filter((c) => c.nodeType === 1 || (c.nodeType === 3 && c.nodeValue.trim()));
    if (kids.length === 0 || ESELF.has(n.nodeName)) return `${pad}<${head(n)}/>`;
    const inner = kids.map((c) => walk(c, depth + 1)).filter(Boolean).join('\n');
    return `${pad}<${head(n)}>\n${inner}\n${pad}</${n.nodeName}>`;
  };
  return `${walk(doc.documentElement, 0)}\n`;
}

export function loadSvg(file) {
  const errs = [];
  const doc = new DOMParser({ onError: (_lvl, msg) => errs.push(msg) }).parseFromString(readFileSync(file, 'utf8'), 'text/xml');
  return { doc, errs };
}

/** 从既有资产反推验收参数（viewBox / 主轮廓线宽 / 主题描边），保证与测试同口径。 */
export function inferOpts(existingFile) {
  if (!existsSync(existingFile)) return {};
  const text = readFileSync(existingFile, 'utf8');
  const viewBox = /viewBox="([^"]+)"/.exec(text)?.[1];
  const outlineWidth = /stroke-width="([\d.]+)"/.exec(text.replace(/<!--[\s\S]*?-->/g, ''))?.[1];
  const themeStrokes = [...new Set([...text.matchAll(/stroke="#([0-9a-f]{6})"/gi)].map((m) => m[0].slice(8, -1)))];
  // 既有图的机械管线、反光细线也由 stroke 表达，不能把它们吸附到轮廓线宽。
  // 仅复用目标文件本身的附加线宽，不放宽新图的默认阶梯。
  const widths = [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/stroke-width="([\d.]+)"/g)]
    .map(m => m[1]).filter(w => Number(w) > 0);
  const ladder = [...new Set([...ladderFor(viewBox), ...widths])].sort((a, b) => Number(a) - Number(b));
  return { viewBox, outlineWidth, themeStrokes: themeStrokes.slice(0, 3), ladder };
}

export function processFile(srcFile, opts, { write = false, outPath = null } = {}) {
  const { doc, errs } = loadSvg(srcFile);
  if (errs.length) return { file: srcFile, ok: false, fails: [`XML 解析报错：${errs[0]}`], warns: [] };
  // 阶梯由画布尺寸决定：目标 viewBox 优先，其次文件自带
  const effectiveViewBox = opts.viewBox ?? doc.documentElement?.getAttribute('viewBox') ?? '';
  opts = { ...opts, ladder: opts.ladder ?? ladderFor(effectiveViewBox) };
  const notes = normalize(doc, opts);
  const text = serialize(doc);
  const check = validate(text, opts);
  if (write && outPath && check.pass) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, text);
  }
  return { file: basename(srcFile), ok: check.pass, fails: check.fails, warns: check.warns, notes, text, outPath };
}

export function walkSvg(dir) {
  const out = [];
  const visit = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) visit(p);
      else if (name.toLowerCase().endsWith('.svg')) out.push(p);
    }
  };
  if (existsSync(dir)) visit(dir);
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (name, fallback = null) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
  };
  const selfcheck = argv.includes('--selfcheck');
  const write = argv.includes('--write');
  const inputDir = flag('in');
  const outDir = flag('out', 'assets/sprites/icons');

  if (selfcheck) {
    const files = walkSvg(resolve(ROOT, 'assets'));
    let pass = 0;
    const bad = [];
    const noisy = [];
    for (const f of files) {
      const rel = f.slice(ROOT.length + 1);
      const r = processFile(f, inferOpts(f));
      const again = processFile(f, inferOpts(f));
      const fixpoint = r.text === again.text;
      if (r.ok && fixpoint) pass += 1;
      else bad.push({ rel, fails: r.fails, fixpoint });
      if (r.notes.length) noisy.push({ rel, n: r.notes.length });
    }
    console.log(`自检：${pass}/${files.length} 张既有资产在归一化后仍合法且达到不动点`);
    if (bad.length) {
      console.log('\n需要人工看的：');
      for (const b of bad) console.log(`  ✗ ${b.rel}: ${b.fails.join('；') || (b.fixpoint ? '' : '未达不动点')}`);
    }
    if (noisy.length) {
      console.log(`\n${noisy.length} 张既有资产会与手写原文有差异（排版/数值规整，不改画面）；已确认二次归一化为不动点：`);
      for (const n of noisy.slice(0, 8)) console.log(`  · ${n.rel}（${n.n} 处）`);
      if (noisy.length > 8) console.log(`  · …另有 ${noisy.length - 8} 张`);
    }
    process.exit(bad.length ? 1 : 0);
  }

  if (!inputDir) {
    console.error('用法：node scripts/figma-import.mjs --in <目录> [--out <目录>] [--write] | --selfcheck');
    process.exit(2);
  }
  const files = walkSvg(resolve(ROOT, inputDir));
  if (files.length === 0) {
    console.log(`${inputDir} 里没有 .svg。Figma 导出时请选「SVG」并逐个 frame 导出。`);
    process.exit(0);
  }
  let failed = 0;
  for (const f of files) {
    const name = basename(f);
    const outPath = resolve(ROOT, outDir, name);
    const opts = inferOpts(outPath);
    const r = processFile(f, opts, { write, outPath });
    const tag = r.ok ? '✓' : '✗';
    console.log(`${tag} ${name}  节点=${validate(r.text, opts).nodes}  改动=${r.notes.length}${write && r.ok ? `  → ${outDir}/${name}` : ''}`);
    for (const x of r.fails) console.log(`    FAIL ${x}`);
    for (const x of r.warns) console.log(`    WARN ${x}`);
    if (!r.ok) failed += 1;
    if (!write && r.notes.length) for (const n of r.notes.slice(0, 6)) console.log(`    · ${n}`);
  }
  console.log(`\n${files.length - failed}/${files.length} 通过${write ? '（已写入）' : '（预检，未写盘；加 --write 落盘）'}`);
  process.exit(failed ? 1 : 0);
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('figma-import.mjs');
if (invokedDirectly) main();
