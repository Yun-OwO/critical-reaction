import { describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { FONT_STACK, FONT_STACK_NUMERIC, displayFontStack } from '../src/game/visual/FontLoader';

describe('Canvas 接受最终字体，而不是静默回到10px', () => {
  it('常规/加粗/数字/标题在14–64px均保留请求字号与内置族名', async () => {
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
      }, [FONT_STACK, FONT_STACK_NUMERIC, displayFontStack()]);
      for (const result of results) {
        expect(result.actual).toContain(`${result.size}px`);
        expect(result.actual).toContain(result.family.includes('CRDisplay') ? 'CRDisplay' : 'CRBody');
      }
    } finally { await browser.close(); }
  }, 30000);
});
