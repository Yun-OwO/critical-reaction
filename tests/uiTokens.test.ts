import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readUiSource } from './helpers/uiSource';

/**
 * 数值档位令牌的完整性守卫。
 *
 * 历史（两次都踩过，所以都钉住）：
 *  1. **令牌名非法**：`--cr-ls-0.08` 这种带点号的名字不是合法 ident，整条声明失效，
 *     表现是字距全局丢失、按钮字距翻倍。
 *  2. **引用未定义**：写了 `var(--cr-x)` 却没定义 → 浏览器静默丢弃整条声明。
 *
 * 2026-12-10 精简后，本测试同时锁住「哪些值**不该**进档位表」：
 *  - 一次性美术值（40px 大圆角、3px 强调边框）→ 字面量；
 *  - 跟元素走的相对值（`letter-spacing` 的 em）→ 不再设档，字体变大字距自然变大。
 */
const ROOT = resolve(__dirname, '..');
const HTML = readUiSource();
const CSS = /<style>([\s\S]*?)<\/style>/.exec(HTML)?.[1] ?? '';
const CODE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
const count = (prefix: string): number =>
  new Set([...CODE.matchAll(new RegExp(`(${prefix}[a-z0-9_-]+)\\s*:`, 'g'))].map((m) => m[1])).size;

describe('数值令牌完整性', () => {
  it('令牌名合法：自定义属性名里不能有点号（否则整条声明失效）', () => {
    const bad = [...CODE.matchAll(/(--cr-[a-z0-9._-]*\.[a-z0-9._-]*)\s*:/g)].map((m) => m[1]);
    expect(bad, `非法令牌名（含点号）：${bad.slice(0, 5).join(', ')}`).toEqual([]);
  });

  it('每个 var(--cr-*) 引用都有定义', () => {
    const defined = new Set([...CODE.matchAll(/(--cr-[a-z0-9_-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...CODE.matchAll(/var\(\s*(--cr-[a-z0-9_-]+)/g)].map((m) => m[1]));
    const missing = [...used].filter((v) => !defined.has(v));
    expect(missing, `未定义的引用（会让整条声明失效）：${missing.slice(0, 8).join(', ')}`).toEqual([]);
  });

  it('字距不再设档：em 天然随 font-size 缩放，属于元素相关值', () => {
    expect(count('--cr-ls-'), '字距档位应已撤销，回到 em 字面量').toBe(0);
    // 字距只允许 em 写法（px 会脱离字号，正是要避免的）
    const pxTracking = [...CODE.matchAll(/letter-spacing:\s*-?[\d.]+px/g)].map((m) => m[0]);
    expect(pxTracking, '字距应写成 em，不要写死 px').toEqual([]);
  });

  it('一次性特例保持字面量，不进配置表', () => {
    // 圆角只允许 0 / 50% / 40px（一次性大圆角）与 var()
    const radiusLiterals = [...CODE.matchAll(/border-radius:\s*([^;}]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => !v.includes('var(') && !/^(0|50%|100%|40px)$/.test(v));
    expect(radiusLiterals, `圆角出现计划外字面量：${radiusLiterals.slice(0, 5).join(' | ')}`).toEqual([]);
    // 边框只允许 0 / 3px（强调边框）与 var()
    const borderLiterals = [...CODE.matchAll(/(?:^|[;{\s])border(?:-(?:top|right|bottom|left|width))?:\s*([^;}]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => /(?:^|\s)\d*\.?\d+px/.test(v) && !v.includes('var('))
      .filter((v) => !/(?:^|\s)(?:0|3px)(?:\s|$)/.test(v));
    expect(borderLiterals, `边框出现计划外字面量：${borderLiterals.slice(0, 5).join(' | ')}`).toEqual([]);
  });

  it('透明度/时长/层级 不再出现字面量（归一化棘轮）', () => {
    const checks: Array<[string, RegExp]> = [
      ['opacity', /(?:^|[;{\s])opacity:\s*0?\.\d+/g],
      ['时长', /(?:transition|animation)(?:-duration)?:[^;}]*?(?<![-_\w.])(?:\d+\.?\d*|\.\d+)m?s\b/g],
      ['z-index', /z-index:\s*-?\d+/g]
    ];
    const leftovers: string[] = [];
    for (const [label, re] of checks) {
      for (const m of CODE.matchAll(re)) leftovers.push(`${label}: ${m[0].trim().slice(0, 50)}`);
    }
    const real = leftovers.filter((l) => {
      const v = l.slice(l.lastIndexOf(': ') + 2);
      if (/var\(/.test(v)) return false; // 令牌引用不是字面量
      if (/\b0\b(?!\.)/.test(v)) return false; // 0 是结构值
      if (/\.001ms/.test(v)) return false; // 动画重启用的既定 hack，注释里已说明
      return true;
    });
    expect(real, `仍有字面量：\n  ${real.slice(0, 10).join('\n  ')}`).toEqual([]);
  });

  it('档位数量落在精简后的目标区间（只许持平或继续下降）', () => {
    expect(count('--cr-r-'), '圆角：0/4/6/12/16/pill').toBeLessThanOrEqual(6);
    expect(count('--cr-bw-'), '边框：1/2').toBeLessThanOrEqual(2);
    expect(count('--cr-o-'), '透明度：≤7').toBeLessThanOrEqual(7);
    expect(count('--cr-d-'), '时长：≤10（四档交互 + 长演出 + toast）').toBeLessThanOrEqual(10);
    expect(count('--cr-a-'), '颜色 alpha：≤9').toBeLessThanOrEqual(9);
    expect(count('--cr-rgb-'), '调色板：≤24').toBeLessThanOrEqual(24);
    // 下限：这些档必须还在，否则说明被误删
    expect(count('--cr-r-')).toBeGreaterThanOrEqual(4);
    expect(count('--cr-bw-')).toBeGreaterThanOrEqual(2);
    expect(count('--cr-o-')).toBeGreaterThanOrEqual(4);
    expect(count('--cr-d-')).toBeGreaterThanOrEqual(6);
    expect(count('--cr-z-'), '层级是行为，不能被合并掉').toBeGreaterThanOrEqual(18);
  });
});
