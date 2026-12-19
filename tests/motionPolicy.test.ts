import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOTION } from '../src/ui/motion';
import { readUiSource } from './helpers/uiSource';

/**
 * 动效策略契约（endfield UI/motion 原则）。
 *
 * 三条约束，都是「看着没问题、实际会伤人」的那类：
 * - 系统开了 prefers-reduced-motion 就必须有终态，否则前庭敏感用户无法关闭动效；
 * - 不允许常驻的无限装饰动画（`infinite`），它会一直占着合成器；
 * - 不允许没有消费者的死 keyframes —— 改一处忘一处，下次读代码的人会以为它还在生效。
 *
 * 断言只锚定"语义"（媒体查询存在、`infinite` 不出现、这些具体名字），
 * 不锁定空白、声明顺序或其它选择器写法。
 */

const ROOT = resolve(__dirname, '..');
const HTML = readUiSource();

/** 去掉注释再检查：注释里提到 `infinite` 不算违规，否则解释文字会把守卫卡死。 */
const HTML_CODE = HTML.replace(/\/\*[\s\S]*?\*\//g, '');

/** 取所有 `animation:` / `animation-name:` 声明值（分号或换行结束）。 */
function animationDeclarations(css: string): string[] {
  return [...css.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/g)].map((m) => m[1]);
}

/** 从媒体查询起点取整块（到其后第一个平衡的右花括号），供块级断言复用。 */
function balancedBlock(css: string, start: number): string {
  let depth = 0;
  let end = start;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) { end = i; break; }
    }
  }
  return css.slice(start, end + 1);
}

describe('prefers-reduced-motion', () => {
  it('index.html 有 prefers-reduced-motion: reduce 媒体查询', () => {
    expect(HTML_CODE).toMatch(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  });

  it('该媒体查询把动画与过渡压缩到终态（时长归零 / 迭代一次）', () => {
    const start = HTML_CODE.search(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
    expect(start, '未找到 reduced-motion 块').toBeGreaterThan(-1);
    const block = balancedBlock(HTML_CODE, start);
    expect(block).toMatch(/animation-duration\s*:\s*\.001m?s|animation-duration\s*:\s*0\.001m?s|animation-duration\s*:\s*0s/);
    expect(block).toMatch(/animation-iteration-count\s*:\s*1/);
    expect(block).toMatch(/transition-duration\s*:\s*\.001m?s|transition-duration\s*:\s*0\.001m?s|transition-duration\s*:\s*0s/);
  });

  it('时长归零作用在伪元素上（选择器组含 *, *::before, *::after）', () => {
    // 只写 `*` 会漏掉伪元素上的动画（按钮扫光、卡片光边都在 ::after 上）：三种都必须在同一组里。
    const start = HTML_CODE.search(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
    const block = balancedBlock(HTML_CODE, start);
    // 找到带 transition-duration 的规则，取其选择器头。
    const rule = block.match(/([^{}]+)\{[^{}]*transition-duration\s*:/);
    expect(rule, '未找到含 transition-duration 的规则').not.toBeNull();
    const selector = rule![1];
    expect(selector).toMatch(/(^|,)\s*\*\s*(,|$)/);
    expect(selector).toMatch(/\*::before/);
    expect(selector).toMatch(/\*::after/);
  });

  it('末帧不可见的动画有静态终态回退', () => {
    const start = HTML_CODE.search(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
    const block = balancedBlock(HTML_CODE, start);
    for (const sel of ['#upgrade-get.show', '.cr-press', '.relic-card.selected']) {
      expect(block, `reduced 块缺少 ${sel} 的终态回退`).toContain(sel);
    }
  });
});

describe('启动页编排闸门', () => {
  it('按钮浮现等待与加载停留都是 JS setTimeout 闸门，reduce 下必须归零', () => {
    // 这两段等待由 setTimeout 控制，CSS 的 transition-duration 管不到：
    // 不归零就成了「先空等 900/700ms、再硬切」，reduce 用户反而等得更久。
    expect(HTML_CODE, '按钮浮现前的等待未按 reduced-motion 归零').toMatch(/reduced\s*\?\s*0\s*:\s*900/);
    expect(HTML_CODE, '加载完成的停留未按 reduced-motion 归零').toMatch(/reduced\s*\?\s*0\s*:\s*700/);
  });

  it('地物铺开的兜底时长随 reduced-motion 收缩（零时长过渡可能不派发 transitionend）', () => {
    expect(HTML_CODE, '地物兜底仍是写死的 3200ms').toMatch(/reduced\s*\?\s*50\s*:\s*3200/);
    expect(HTML_CODE, '未监听 transitioncancel 收口被取消的过渡').toMatch(/'transitioncancel'/);
  });
});

describe('无无限装饰动画', () => {
  it('CSS 中没有任何 animation 声明带 infinite', () => {
    const offenders = animationDeclarations(HTML_CODE).filter((v) => /infinite/i.test(v));
    expect(offenders, `以下 animation 仍是无限循环：\n${offenders.join('\n')}`).toEqual([]);
  });
});

describe('死 keyframes', () => {
  const keyframes = [...HTML_CODE.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);

  it('title-float 已删除（无消费者）', () => {
    expect(keyframes).not.toContain('title-float');
    expect(HTML_CODE).not.toMatch(/\btitle-float\b/);
  });

  it('floor-drift 已删除（地板改为静态晶格）', () => {
    expect(keyframes).not.toContain('floor-drift');
    expect(HTML_CODE).not.toMatch(/\bfloor-drift\b/);
  });

  it('每个 @keyframes 都有消费者（不留死 CSS）', () => {
    const dead = keyframes.filter((name) => {
      const used = animationDeclarations(HTML_CODE).some((v) => new RegExp(`\\b${name}\\b`).test(v));
      return !used;
    });
    expect(dead, `这些 keyframes 没有 animation 引用：${dead.join(', ')}`).toEqual([]);
  });
});

describe('启动按钮扫光', () => {
  const btnAfter = HTML_CODE.match(/#start-overlay\s+\.start-btn::after\s*\{([^}]*)\}/g) ?? [];
  const baseDecl = btnAfter.find((rule) => !/:hover|:focus/.test(rule)) ?? '';

  it('btn-shimmer 默认不在按钮 ::after 上播放（只在 hover / focus-visible 触发）', () => {
    expect(baseDecl, '未找到 #start-overlay .start-btn::after 的默认规则').not.toBe('');
    expect(baseDecl).not.toMatch(/animation\s*:/);
  });

  it('btn-shimmer 只作为一次性动画被引用，且使用 vars(--cr-d-) 时长档', () => {
    const users = animationDeclarations(HTML_CODE).filter((v) => /\bbtn-shimmer\b/.test(v));
    expect(users.length, 'btn-shimmer 应只在一处 hover/focus 规则里被引用').toBe(1);
    expect(users[0]).toMatch(/btn-shimmer\s+var\(--cr-d-/);
    expect(users[0]).toMatch(/\b1\b/);
    expect(users[0]).not.toMatch(/infinite/i);
  });
});

describe('MOTION 时长令牌', () => {
  it('motion.ts 仍导出五档时长令牌且数值不变', () => {
    expect(MOTION).toEqual({ press: 120, exit: 180, enter: 260, page: 420, toast: 1000 });
  });

  it('index.html 的 --cr-d-* 变量与令牌一致', () => {
    for (const [key, ms] of Object.entries(MOTION)) {
      expect(HTML_CODE, `--cr-d-${key} 缺失或与 MOTION.${key} 不一致`).toMatch(
        new RegExp(`--cr-d-${key}\\s*:\\s*${ms}ms`)
      );
    }
  });
});
