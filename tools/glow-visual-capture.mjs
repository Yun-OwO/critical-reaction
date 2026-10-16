/** 抓 T05 辉光的开/关对照截图，供人工与回归对比。 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const out = resolve(process.env.RENDER_OUT ?? '.playtest/glow-t05');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  for (const [label, url] of [['new', process.env.SMOKE_URL ?? 'http://localhost:5173/'],
    ['baseline', process.env.BASE_URL ?? 'http://localhost:5199/']]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(240000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.locator('#start-game').click({ noWaitAfter: true });
    await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
    await page.waitForTimeout(4000);
    const info = await page.evaluate(() => {
      const sc = window.__game.scene.getScene('GameScene');
      return sc.glowComposer ? sc.glowComposer.describePasses() : { note: 'baseline: 相机单链 AddEffectBloom' };
    });
    await page.screenshot({ path: `${out}/${label}-on.png`, timeout: 180000 });
    await page.evaluate(async () => { (await import('/src/game/state/SettingsState.ts')).toggleSetting('bloom'); });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${out}/${label}-off.png`, timeout: 180000 });
    console.log(label, JSON.stringify(info), 'errors:', errors.slice(0, 2));
    await page.close();
  }
} finally { await browser.close(); }
