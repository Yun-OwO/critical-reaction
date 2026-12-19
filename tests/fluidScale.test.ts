import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';
import { readUiSource } from './helpers/uiSource';

/**
 * DOM UI 的「自动缩放」契约（2026-12-08 用户口径）。
 *
 * 背景：UI 原先靠 44 个 `@media` 手工重设字号/内边距，其中 495 条是纯数值声明
 * （padding 37 / font-size 31 / gap 29 …），换一个屏宽就要再写一遍。
 * 现在改成：**一个根字号 clamp 管全局**，排版与间距全部以 rem 表达，随视口连续缩放；
 * `@media` 只保留真正换布局/换触控尺寸的规则。
 *
 * 这条测试锁三件事：
 *   1. `--cr-fs-root` 的 clamp 系数与 `params.ts` 的 `ui.fsRoot*` 完全一致（两处不能各写各的）；
 *   2. `html` 真的吃这个变量（否则 clamp 写了也没用）；
 *   3. 小屏兜底块**不再**设字号（硬下限已取消），但触控 44px 必须还在。
 */
const ROOT = resolve(__dirname, '..');
const HTML = readUiSource();

/** 从 params 反推 clamp 的三个系数，再与 CSS 里的字面量比对。 */
function expectedClamp(ui: typeof P.ui) {
  const { fsRootMinPx: min, fsRootMaxPx: max, fsRootFromPx: from, fsRootToPx: to } = ui;
  const slope = (max - min) / (to - from); // px / px
  const vwCoeff = +(slope * 100).toFixed(4); // 换成 vw 单位
  const intercept = +(min - slope * from).toFixed(2);
  return { min, max, vwCoeff, intercept };
}

describe('DOM UI 自动缩放', () => {
  it('--cr-fs-root 的 clamp 与 params.ui 同源', () => {
    const m =
      /--cr-fs-root:\s*clamp\(\s*([\d.]+)px\s*,\s*calc\(\s*([\d.]+)px\s*\+\s*([\d.]+)vw\s*\)\s*,\s*([\d.]+)px\s*\)/.exec(
        HTML
      );
    expect(m, 'index.html 里找不到 --cr-fs-root 的 clamp 定义').not.toBeNull();
    const [, cssMin, cssIntercept, cssVw, cssMax] = m!;
    const want = expectedClamp(P.ui);
    expect(Number(cssMin), '根字号下界与 params.ui.fsRootMinPx 不一致').toBeCloseTo(want.min, 2);
    expect(Number(cssMax), '根字号上界与 params.ui.fsRootMaxPx 不一致').toBeCloseTo(want.max, 2);
    expect(Number(cssVw), 'clamp 的 vw 系数与 fsRootFrom/To 推出的斜率不一致').toBeCloseTo(want.vwCoeff, 2);
    expect(Number(cssIntercept), 'clamp 的常数项与 params.ui 推出的截距不一致').toBeCloseTo(want.intercept, 1);
  });

  it('html 的 font-size 真的引用这个变量（否则 clamp 形同虚设）', () => {
    expect(HTML).toMatch(/html\s*\{[^}]*font-size:\s*var\(--cr-fs-root/);
  });

  it('桌面视口（1600）根字号仍是 16px —— 自动缩放不得改动已验收的桌面观感', () => {
    const want = expectedClamp(P.ui);
    const at1600 = Math.min(want.max, Math.max(want.min, want.intercept + (want.vwCoeff / 100) * 1600));
    expect(at1600).toBeCloseTo(16, 2);
  });

  it('小屏兜底块不再设字号（硬下限已取消），但触控下限仍在（2rem = params.ui.touchTargetMinRem）', () => {
    const block = /小屏触控下限[\s\S]*?@media[^{]*\{([\s\S]*?)\n\s*\}/.exec(HTML)?.[1] ?? '';
    expect(block, '找不到小屏兜底块').not.toBe('');
    expect(block, '兜底块不应再出现 font-size（硬下限已取消）').not.toMatch(/font-size/);
    expect(block, '关闭出口的触控下限丢了').toMatch(/min-height:\s*2rem/);
    expect(block, 'tab 的触控下限丢了').toMatch(/\.ui-tabs \.ui-button\s*\{\s*min-height:\s*2rem/);
  });

  it('minReadableCssPx 不再夹硬下限（源码层面防止回退）', () => {
    // 先剥注释：源码注释里保留着「以前是 Math.max(MIN_READABLE_CSS_FLOOR, …)」的说明，
    // 那是历史记录，不该被当成回退。
    const src = readFileSync(resolve(ROOT, 'src/game/ui/uiScale.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    // 只检查「代码里还在用」：常量声明与夹取调用都算回退
    expect(src, 'MIN_READABLE_CSS_FLOOR 已被取消，不该再被定义').not.toMatch(
      /export const MIN_READABLE_CSS_FLOOR/
    );
    expect(src, 'minReadableCssPx 又出现了 Math.max 夹取').not.toMatch(/Math\.max\(\s*MIN_READABLE_CSS_FLOOR/);
    const body = /export function minReadableCssPx[\s\S]*?\n\}/.exec(src)?.[0] ?? '';
    expect(body, '找不到 minReadableCssPx 实现').not.toBe('');
    expect(body, 'minReadableCssPx 里又出现了 Math.max 夹取').not.toMatch(/Math\.max/);
  });
});
