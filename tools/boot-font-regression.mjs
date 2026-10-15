/** Hold font network responses across the old 800ms transition deadline. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 432 } });
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let fontRequests = 0;
  await page.route('**/*.woff2', async route => { fontRequests++; await gate; await route.continue(); });
  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
  // Font responses are deliberately held; don't let Playwright's navigation
  // auto-wait turn that intentional gate into a click timeout.
  await page.locator('#start-game').click({ noWaitAfter: true });
  await page.waitForFunction(() => window.__game?.scene?.getScene('BootScene')?.sys?.isActive());
  await page.waitForTimeout(1600);
  assert.ok(fontRequests > 0, 'font requests must actually be intercepted');
  assert.equal(await page.evaluate(() => window.__game.scene.isActive('LobbyScene')), false,
    'lobby must not build Canvas text before held fonts finish');
  release();
  await page.waitForFunction(() => window.__game.scene.isActive('LobbyScene'), null, { timeout: 90000 });
  const report = await page.evaluate(() => window.__game.scene.getScene('BootScene').fontLoadReport);
  assert.equal(report.ok, true);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, heldFontRequests: fontRequests, report }, null, 2));
} finally { await browser.close(); }
