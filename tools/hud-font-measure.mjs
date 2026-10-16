/** Measure real CSS px rendered by Phaser HUD text before/after any fix. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const out = resolve(process.env.RENDER_OUT ?? '/tmp/opencode/hud-font');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  const results = [];
  for (const [w, h] of [[800, 360], [960, 432], [640, 360]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2.75, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.stack ?? e.message));
    await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
    await page.locator('#start-game').click({ noWaitAfter: true });
    await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'), null, { timeout: 90000 });
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'), null, { timeout: 90000 });
    await page.waitForTimeout(1200);
    const m = await page.evaluate(() => {
      const ui = window.__game.scene.getScene('UIScene');
      const canvas = ui.game.canvas;
      const rect = canvas.getBoundingClientRect();
      const per = rect.width / canvas.width; // design unit -> CSS px
      const probe = (name, stylePx) => {
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        ctx.font = stylePx; // e.g. "15px"
        const accepted = ctx.font;
        const font = new FontFace('probe', `local("${accepted.split(' ').slice(1).join(' ')}")`);
        return { name, requested: stylePx, accepted };
      };
      const designToCss = (stylePx) => parseFloat(stylePx) * per;
      return {
        viewport: { cssW: innerWidth, cssH: innerHeight, canvasCssW: rect.width, canvasCssH: rect.height, canvasW: canvas.width, canvasH: canvas.height },
        per,
        texts: {
          hp: ui.hpValText ? { style: ui.hpValText.style.fontSize, css: designToCss(ui.hpValText.style.fontSize) } : null,
          electron: ui.electronValText ? { style: ui.electronValText.style.fontSize, css: designToCss(ui.electronValText.style.fontSize) } : null,
          mode: ui.modeChipText ? { style: ui.modeChipText.style.fontSize, css: designToCss(ui.modeChipText.style.fontSize) } : null,
          temp: ui.tempLabel ? { style: ui.tempLabel.style.fontSize, css: designToCss(ui.tempLabel.style.fontSize) } : null,
          core: ui.electronCore ? { style: ui.electronCore.countText.style.fontSize, css: designToCss(ui.electronCore.countText.style.fontSize) } : null,
          sample: ui.sampleValText ? { style: ui.sampleValText.style.fontSize, css: designToCss(ui.sampleValText.style.fontSize) } : null,
          dash: ui.dashText ? { style: ui.dashText.style.fontSize, css: designToCss(ui.dashText.style.fontSize) } : null,
          touch: ui.attackBtnText ? { style: ui.attackBtnText.style.fontSize, css: designToCss(ui.attackBtnText.style.fontSize) } : null
        },
        electronCorePresent: !!ui.electronCore,
        thermometerPresent: !!ui.tempFill
      };
    });
    results.push({ viewport: `${w}x${h}`, ...m, errors });
    await page.close();
  }
  writeFileSync(`${out}/measure.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
