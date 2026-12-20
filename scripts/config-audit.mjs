#!/usr/bin/env node
/**
 * 数值审计：找出「本该进 src/config/params.ts 却还写死在业务代码里」的数字。
 *
 * 为什么需要它：数值搬迁是一次性的，**防回退**才是长期的。没有审计，
 * 三个月后又会有人图省事写 `setVelocity(220, 220)`，配置文件和真实手感重新分家。
 *
 * 判定口径（刻意保守，避免误报变成噪音）：
 *   - 只扫 `src/` 下全部 .ts，排除 `src/config/` 目录（配置本身就是字面量集合）；
 *   - 「命名常量」= `const NAME = <数字>;`（NAME 全大写）——这类**必须**来自配置；
 *   - 「内联字面量」= 其余所有数字——只统计数量与热点文件，不判错（算法常数、
 *     数组索引、颜色通道这类留在原地是对的）。
 *
 * 用法：
 *   node scripts/config-audit.mjs            # 概览：命名常量违规 + 内联字面量热点
 *   node scripts/config-audit.mjs --json     # 机器可读
 *   node scripts/config-audit.mjs --limit 20 # 热点文件条数
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const CONFIG_DIR = join(ROOT, 'src', 'config');
/** 第 2 批才迁的 UI 目录：第 1 批口径下不算违规。 */
const UI_DIRS = ['src/ui/', 'src/game/ui/'];

/** 允许保留字面量的白名单（名字 → 原因）。加一项必须写清楚为什么它不是配置。 */
export const NAMED_CONST_ALLOWLIST = {
  // 形状枚举位：不是可调手感参数，改了会直接破坏 ShapeBatch 的着色器契约
  SHAPE_CIRCLE: '着色器形状枚举',
  SHAPE_RECT: '着色器形状枚举',
  ICON_EDGE_WIDTH: '24 单位图标轮廓几何；独立导出器与 Path2D 共享，非战斗调参',
  // 存档 schema 之外的实现细节常量留待各自模块评估
};

function walkTs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walkTs(p));
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const NAMED_CONST_RE = /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]+)\s*=\s*(-?\d+(?:\.\d+)?)\s*;/gm;
const NUMERIC_RE = /(?<![\w.$])(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)(?![\w.])/g;

/** 扫描全仓源码：命名常量字面量与内联数字分布。 */
export function scanSources(root = ROOT, { scope = 'non-ui' } = {}) {
  const files = walkTs(join(root, 'src'))
    .filter((f) => !f.startsWith(CONFIG_DIR))
    .filter((f) => {
      if (scope === 'all') return true;
      const rel = relative(root, f).replaceAll('\\', '/');
      return !UI_DIRS.some((d) => rel.startsWith(d));
    });
  const named = [];
  const inline = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file);
    for (const m of text.matchAll(NAMED_CONST_RE)) {
      named.push({ file: rel, name: m[1], value: m[2], line: text.slice(0, m.index).split('\n').length });
    }
    // 去掉注释与字符串，避免把说明文字里的数字算成代码
    const stripped = text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/`(?:\\.|[^`\\])*`/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, '""')
      .replace(/"(?:\\.|[^"\\])*"/g, '""');
    const count = [...stripped.matchAll(NUMERIC_RE)].length;
    const colors = [...stripped.matchAll(/0x[0-9a-fA-F]{6}\b/g)].length;
    if (count > 0) inline.push({ file: rel, count, colors });
  }
  inline.sort((a, b) => b.count - a.count);
  return {
    files: files.length,
    named,
    inline,
    totals: {
      named: named.length,
      inline: inline.reduce((s, x) => s + x.count, 0),
      inlineColors: inline.reduce((s, x) => s + x.colors, 0)
    }
  };
}

/** 找出「该来自配置却仍是字面量」的命名常量。 */
export function findNamedConstLiterals(root = ROOT, allowlist = NAMED_CONST_ALLOWLIST, options = {}) {
  const { named } = scanSources(root, options);
  return named.filter((n) => !(n.name in allowlist));
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const limitIdx = argv.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(argv[limitIdx + 1]) || 15 : 15;
  const scopeIdx = argv.indexOf('--scope');
  const scope = scopeIdx >= 0 ? argv[scopeIdx + 1] : 'non-ui';
  if (!['non-ui', 'all'].includes(scope)) {
    console.error('--scope 只接受 non-ui | all');
    process.exit(2);
  }

  const report = scanSources(ROOT, { scope });
  const violations = findNamedConstLiterals(ROOT, NAMED_CONST_ALLOWLIST, { scope });
  if (json) {
    console.log(JSON.stringify({ ...report, violations }, null, 2));
    process.exit(violations.length ? 1 : 0);
  }
  console.log(`扫描 ${report.files} 个 TS 文件（不含 src/config；口径 ${scope}${scope === 'non-ui' ? '：UI 目录留待第 2 批' : ''}）`);
  console.log(`  命名数值常量：${report.totals.named} 个，其中 ${violations.length} 个仍写死字面量`);
  console.log(`  内联数字：${report.totals.inline} 个，其中 0x 色值 ${report.totals.inlineColors} 个（不判错，只用于定位热点）\n`);
  if (violations.length) {
    console.log('应迁入 src/config/params.ts 的命名常量：');
    for (const v of violations) console.log(`  ✗ ${v.file}:${v.line}  ${v.name} = ${v.value}`);
    console.log('');
  }
  console.log(`内联数字最多的 ${Math.min(limit, report.inline.length)} 个文件（括号内为 0x 色值）：`);
  for (const f of report.inline.slice(0, limit)) console.log(`  ${String(f.count).padStart(5)} (${f.colors})  ${f.file}`);
  process.exit(violations.length ? 1 : 0);
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) main();
