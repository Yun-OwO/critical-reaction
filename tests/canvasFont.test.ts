import { describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { FONT_STACK, FONT_STACK_NUMERIC } from '../src/game/visual/fontStack';

describe('Canvas 接受最终字体，而不是静默回到10px', () => {
  it('常规/加粗/数字在14–64px均保留请求字号与族名', async () => {
    const browser = await chromium.launch({ args:['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      const results = await page.evaluate(families => {
        const ctx = document.createElement('canvas').getContext('2d')!;
        return families.flatMap(family => [14, 28, 48, 64].flatMap(size => ['', 'bold'].map(weight => {
          ctx.font = '10px sans-serif';
          ctx.font = `${weight} ${size}px ${family}`.trim();
          return { size, family, actual:ctx.font };
        })));
      }, [FONT_STACK, FONT_STACK_NUMERIC]);
      for (const result of results) {
        // 回归点：把 font 简写误传进 fontFamily 会拼出 `28px 400 20px ...`，
        // Canvas 拒绝后保留上一次的 `10px sans-serif`，表现为「所有文字都一样小」。
        expect(result.actual).toContain(`${result.size}px`);
        expect(result.actual).toContain(FONT_STACK);
      }
    } finally { await browser.close(); }
  }, 30000);

  it('不再注入任何 @font-face（内置字体已按用户要求移除）', () => {
    // 系统字体随时可用：既不需要注入，也不该再有「等字体加载完再建文本」的启动竞态。
    expect(FONT_STACK).toBe('monospace');
    expect(FONT_STACK).not.toContain('CRBody');
    expect(FONT_STACK).not.toContain('CRDisplay');
  });
});