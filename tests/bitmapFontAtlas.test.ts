import { describe, expect, it } from 'vitest';
import { launchChromium } from './helpers/browser';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * HUD 位图字体图集的「先画后搬」契约（2026-12-11）。
 *
 * 真实事故：`bakeHudBitmapFont` 里 `target.drawImage(canvas, 0, 0)` 写在字形循环**之前** ——
 * 也就是把一张还没画字的空白离屏画布搬进了纹理，随后所有字形都画在离屏画布上再没人搬。
 * 后果极其隐蔽：字体对象、`chars` 数据、`xAdvance` 全部正确，`BitmapText` 能创建、
 * 能 `setText`、不抛任何错误，只是**图集 100% 透明** —— HUD 里的价电子 / 样本 / 负载
 * 读数既不显示也不报错。靠肉眼看代码完全看不出来，只能读图集像素才抓得到。
 *
 * 这里锁两件事：
 *  1. 源码里「搬图」必须在「画字」之后（顺序守卫）；
 *  2. 这条 canvas 管线本身是通的（离屏画字 → drawImage 进目标画布 → 读得回像素）。
 */
const SRC = readFileSync(resolve(__dirname, '../src/game/visual/bitmapFont.ts'), 'utf8');

describe('HUD 位图字体图集', () => {
  it('搬图（drawImage）必须在字形循环之后、refresh 之前', () => {
    const code = SRC.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line)).join('\n');
    const loopAt = code.indexOf('for (let i = 0; i < chars.length');
    const drawAt = code.indexOf('target.drawImage(');
    const refreshAt = code.indexOf('canvasTexture.refresh();');
    expect(loopAt, '找不到字形循环').toBeGreaterThan(-1);
    expect(drawAt, '找不到 target.drawImage').toBeGreaterThan(-1);
    expect(refreshAt, '找不到 canvasTexture.refresh').toBeGreaterThan(-1);
    expect(drawAt, '搬图必须在字形循环之后（否则搬到的是空白画布）').toBeGreaterThan(loopAt);
    expect(refreshAt, 'refresh 必须在搬图之后（否则 GPU 拿到的是旧内容）').toBeGreaterThan(drawAt);
  });

  it('离屏画字 → drawImage 进目标画布 → 读得回像素', async () => {
    const { browser } = await launchChromium();
    try {
      const page = await browser.newPage();
      const result = await page.evaluate(() => {
        const read = (canvas: HTMLCanvasElement): number => {
          const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
          let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n += 1;
          return n;
        };
        const off = document.createElement('canvas');
        off.width = 200; off.height = 100;
        const octx = off.getContext('2d')!;
        octx.fillStyle = '#ffffff';
        octx.font = 'bold 32px monospace';
        octx.textBaseline = 'alphabetic';
        octx.fillText('0123456789', 4, 60);

        const target = document.createElement('canvas');
        target.width = 200; target.height = 100;
        const tctx = target.getContext('2d')!;
        // 复现 bake 的顺序：先搬（此时 off 已画好）、再读
        tctx.drawImage(off, 0, 0);
        const afterDraw = read(target);

        // 反例：先搬空白画布再画字 —— 目标画布应当仍是空的（正是原来的 bug）
        const blank = document.createElement('canvas');
        blank.width = 200; blank.height = 100;
        const bctx = blank.getContext('2d')!;
        const empty = document.createElement('canvas');
        empty.width = 200; empty.height = 100;
        bctx.drawImage(empty, 0, 0);
        empty.getContext('2d')!.fillText('0123456789', 4, 60);
        const wrongOrder = read(blank);
        return { afterDraw, wrongOrder, offInk: read(off) };
      });
      expect(result.offInk, '离屏画布本身应当有字形像素').toBeGreaterThan(300);
      expect(result.afterDraw, '按正确顺序搬图后目标画布必须有字形').toBeGreaterThan(300);
      expect(result.wrongOrder, '先搬后画会让目标画布保持空白（这就是原 bug）').toBe(0);
    } finally {
      await browser.close();
    }
  }, 30000);
});

/**
 * 字形朝向（2026-12-12 用户报「数值全都镜像颠倒了」）。
 *
 * 真实事故：HUD 的位图读数（`0/150`、`50°`、`55%`、`稳定 +10`）每个字形上下镜像 ——
 * `9` 看起来像 `6`、`/` 看起来像 `\`、数字站得住但笔画全是反的，排版与 advance 却完全正确。
 *
 * 根因是**翻了两次**：Phaser 采集 canvas 纹理时会把 V 轴翻一次，UV 因此写成
 * `v = 1 - y/texH`（行定位必须这样，否则整行错位、采样到别的字形）；
 * 而烘图时字形是正着画的，于是「行对了、格子里的内容反了」。
 * 修法是保持 UV 的行翻转、把字形在格子里也上下翻一次，两者抵消。
 *
 * 这两个断言都很脆（写错一个字符就镜像），所以用源码守卫钉住，另外用真实 canvas
 * 复核「格子里存的是正常字形的上下镜像」这一等价关系。
 */
describe('HUD 位图字体的字形朝向', () => {
  it('UV 保留行翻转（v = 1 - y / 图集高）', () => {
    expect(SRC, 'UV 必须按翻转后的 V 给，否则整行会采样到别的字形').toMatch(
      /v0:\s*1 - \(gy \+ gh\) \/ texH/
    );
    expect(SRC).toMatch(/v1:\s*1 - gy \/ texH/);
  });

  it('烘图时字形在格子里上下翻一次（抵消纹理的 V 翻转）', () => {
    const code = SRC.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line)).join('\n');
    const loopAt = code.indexOf('for (let i = 0; i < chars.length');
    const flipAt = code.indexOf('ctx.scale(1, -1)');
    const fillAt = code.indexOf('ctx.fillText(ch');
    expect(flipAt, '找不到字形翻转').toBeGreaterThan(-1);
    expect(fillAt, '找不到 glyph 绘制').toBeGreaterThan(-1);
    expect(flipAt, '翻转必须在字形循环内').toBeGreaterThan(loopAt);
    expect(fillAt, '翻转必须发生在 fillText 之前').toBeGreaterThan(flipAt);
  });

  it('格子里存的确实是正常字形的上下镜像（真实 canvas 复核）', async () => {
    const { browser } = await launchChromium();
    try {
      const page = await browser.newPage();
      const result = await page.evaluate(() => {
        const draw = (flip: boolean): HTMLCanvasElement => {
          const c = document.createElement('canvas');
          c.width = 60; c.height = 60;
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 40px monospace';
          ctx.textBaseline = 'alphabetic';
          if (flip) {
            // 与 bakeHudBitmapFont 一致：先移到格子底部再 scale(1,-1)
            ctx.translate(0, 60);
            ctx.scale(1, -1);
            ctx.fillText('9', 2, 44);
          } else {
            ctx.fillText('9', 2, 44);
          }
          return c;
        };
        const pixels = (c: HTMLCanvasElement): number[] => {
          const d = c.getContext('2d')!.getImageData(0, 0, 60, 60).data;
          const out: number[] = [];
          for (let i = 3; i < d.length; i += 4) out.push(d[i] > 96 ? 1 : 0);
          return out;
        };
        const normal = pixels(draw(false));
        const flipped = pixels(draw(true));
        // 把 flipped 上下翻回来，应当与 normal 完全一致
        const back: number[] = new Array(60 * 60);
        for (let y = 0; y < 60; y += 1) for (let x = 0; x < 60; x += 1) back[y * 60 + x] = flipped[(59 - y) * 60 + x];
        let diff = 0;
        for (let i = 0; i < normal.length; i += 1) if (normal[i] !== back[i]) diff += 1;
        let ink = 0;
        for (const v of normal) ink += v;
        return { diff, ink };
      });
      expect(result.ink, '参考字形应当有像素').toBeGreaterThan(100);
      // 允许极小的抗锯齿噪点：上下翻转是精确的整数像素映射，但边缘覆盖率的
      // 舍入在两次栅格化之间会有个位数像素的差别（实测 4/3600）。
      expect(result.diff, '翻转再翻回来必须与正常字形基本逐像素一致').toBeLessThan(20);
    } finally {
      await browser.close();
    }
  }, 30000);
});
