import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 结算战报的「被裁剪」（用户 2026-11-29 实机截图：「继续」被卡片下沿切掉一半）。
 *
 * 真因：`.report-panel` 是 `max-height: 92vh` + `overflow: hidden` 的居中卡片，
 * 内容一高就整段被切掉，且按钮跟着一起切。两条约束锁住修法：
 * 1. 面板自身纵向可滚（overflow-y: auto），
 * 2. 「继续」sticky 贴底（滚到任何位置都点得到），
 * 3. 滚动容器里的 flex 子项 `flex: none`——否则浏览器会压缩各段（实测装备条被压到 10px、
 *    文字互相叠在一起），而不是让面板滚动。
 */
const ROOT = resolve(__dirname, '..');
import { resolveCssVars } from './helpers/cssVars';
import { readUiSource } from './helpers/uiSource';

// 令牌化后渐变里的颜色是 var(--cr-*)，展开后再断言「贴底必须不透明」。
const HTML = resolveCssVars(readUiSource());

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = [...HTML.matchAll(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'g'))];
  return all.map((m) => m[1]).join('\n');
}

describe('结算战报不被裁剪', () => {
  it('面板自身纵向可滚', () => {
    const body = rule('.report-panel');
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(body).toMatch(/overscroll-behavior:\s*contain/);
  });

  it('「继续」贴底常驻，且贴底时用面板底色压住滚动内容', () => {
    const btn = rule('.report-panel > #report-continue');
    expect(btn).toMatch(/position:\s*sticky/);
    expect(btn).toMatch(/bottom:\s*0/);
    // 贴底背景必须是不透明的（否则下方文字会从按钮里透出来）
    expect(btn).toMatch(/linear-gradient\(180deg,\s*rgba\(6,\s*13,\s*22,\s*0\)\s*0%/);
  });

  it('滚动容器内的各段不允许被 flex 压缩', () => {
    const body = rule('.report-panel > .report-title,');
    // 选择器块被上面的 rule() 拆开，这里直接扫源码里的声明组
    const flexNone = /\.report-panel > \.report-title,[\s\S]{0,260}?\.report-panel > \.report-foot\s*\{\s*flex:\s*none;/.test(HTML);
    expect(flexNone, '缺少 flex:none 声明组：内容超高时各段会被压扁而不是滚动').toBe(true);
    expect(body).not.toMatch(/overflow:\s*hidden/);
  });

  it('矮视口有额外收紧（横屏手机 390~460px 高）', () => {
    expect(HTML).toMatch(/@media \(max-height: 460px\)\s*\{[\s\S]{0,400}?\.report-panel/);
  });
});
