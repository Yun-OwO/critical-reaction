import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { planTooltipPosition } from '../src/ui/keywordTooltip';
import { readUiSource } from './helpers/uiSource';

/**
 * 关键字提示框的定位（纯函数，不碰 DOM）。
 *
 * 为什么单独测：定位靠肉眼在截图里判断极不可靠（尤其是「贴边被裁掉」这种），
 * 而它的输入输出全是数字，直接算就行。
 */
const VIEWPORT = { width: 1280, height: 800 };
const TIP = { width: 320, height: 120 };

describe('关键字提示框定位', () => {
  it('空间够就放在关键字上方', () => {
    const p = planTooltipPosition({ left: 600, top: 500, width: 40, height: 18 }, TIP, VIEWPORT);
    expect(p.side).toBe('above');
    expect(p.top).toBe(500 - 120 - 10);
  });

  it('上方空间不足时翻到下方', () => {
    const p = planTooltipPosition({ left: 600, top: 40, width: 40, height: 18 }, TIP, VIEWPORT);
    expect(p.side).toBe('below');
    expect(p.top).toBe(40 + 18 + 10);
  });

  it('贴左边缘时水平居中会被夹回视口内', () => {
    const p = planTooltipPosition({ left: 4, top: 400, width: 30, height: 18 }, TIP, VIEWPORT);
    expect(p.left).toBe(12);
  });

  it('贴右边缘时同样被夹住（不会伸到屏幕外）', () => {
    const p = planTooltipPosition({ left: 1270, top: 400, width: 30, height: 18 }, TIP, VIEWPORT);
    expect(p.left).toBe(1280 - 320 - 12);
  });

  it('竖屏小视口也不会算出负数或越界', () => {
    const p = planTooltipPosition(
      { left: 10, top: 600, width: 40, height: 18 },
      { width: 260, height: 400 },
      { width: 360, height: 640 }
    );
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.top).toBeGreaterThanOrEqual(0);
    expect(p.top).toBeLessThanOrEqual(640 - 400);
  });

  it('CSS 与登记表都接上了提示框节点', () => {
    const html = readUiSource();
    expect(html).toMatch(/id="kw-tooltip"/);
    expect(html).toMatch(/#kw-tooltip\s*\{/);
    expect(html).toMatch(/\.kw\s*\{/);
  });
});
