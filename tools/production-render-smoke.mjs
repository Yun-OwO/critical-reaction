/** Untouched production bundle: real start gesture, fonts, canvas output, requests. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const out = resolve('.playtest/render-repair-01/production');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 436 },
    deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const errors = [], failed = [];
  page.on('pageerror', e => errors.push(e.stack ?? e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', r => failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:4173/', { waitUntil: 'load' });
  await page.locator('#start-game').click();
  await page.locator('#start-overlay').waitFor({ state: 'hidden', timeout: 90000 });
  await page.waitForTimeout(15000);
  const fonts = await page.evaluate(() => {
    const list = []; document.fonts.forEach(f => list.push({ family: f.family, status: f.status }));
    return list;
  });
  assert.ok(fonts.some(f => f.family === 'CRBody' && f.status === 'loaded'));
  assert.equal(await page.locator('#game-root canvas').count(), 1);
  const hud = await page.locator('[data-hud="health"]').evaluate(el => ({
    text:el.textContent, fontSize:getComputedStyle(el).fontSize,
    count:document.querySelectorAll('.cr-hud').length,
    overlay:getComputedStyle(document.body,'::after').content
  }));
  assert.equal(hud.fontSize, '16px');
  assert.equal(hud.count, 1);
  assert.equal(hud.overlay, 'none');
  await page.locator('#open-settings').evaluate(button => button.click());
  await page.locator('#settings-panel').evaluate(async panel => { await Promise.all(panel.getAnimations().map(a=>a.finished)); });
  const settings = await page.locator('#settings-panel').evaluate(panel => ({
    labelFont:getComputedStyle(panel.querySelector('.setting-label')).fontSize,
    valueFont:getComputedStyle(panel.querySelector('.setting-value')).fontSize,
    panelHeight:panel.getBoundingClientRect().height,
    viewportHeight:innerHeight, marker:panel.querySelector('#settings-hint').textContent
  }));
  assert.equal(settings.labelFont,'16px');
  assert.equal(settings.valueFont,'16px');
  assert.ok(settings.panelHeight<=settings.viewportHeight*.8+1);
  assert.match(settings.marker,/UI-03/);
  await page.locator('#back-home').click();
  await page.locator('#settings-panel').waitFor({state:'hidden'});
  const shot = await page.screenshot({ path: `${out}/lobby.png`, timeout: 120000, scale: 'css' });
  const pixels = await page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i+1], data[i+2]) > 80) lit++;
    return { lit, total: c.width * c.height };
  }, shot.toString('base64'));
  assert.ok(pixels.lit > 100, 'production canvas must not be black');
  assert.deepEqual(errors, []);
  assert.deepEqual(failed, []);
  const report = { ok: true, fonts, hud, settings, pixels, errors, failed,
    settle: '15s wall time for software-rendered fade; not a startup performance measurement',
    scope: 'production Boot→lobby only; detailed combat checks run against dev, no production debug hooks' };
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
