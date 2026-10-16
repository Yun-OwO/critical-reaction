/**
 * UI 还原核对：确认运行时是「旧版 UI」，而不是后来那套改版。
 *
 * 2026-10-16 用户要求「UI 完全还原到旧版，不要任何后续修复」，所以本脚本
 * **不再**断言字号下限、出屏钳制、触控避让那些后来的修复，只核对旧版特征：
 *   - HUD 是 Phaser 绘制（电子轨道核心 + 温度计），没有 DOM HUD
 *   - 教程是 Phaser 画的一行横幅（TutorialController 的 container），不是 DOM
 *   - 没有内置字体：document.fonts 为空、无 woff2 请求、族名为 monospace
 *   - 多个视口往返无异常、无 404
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const out = resolve(process.env.RENDER_OUT ?? '.playtest/ui-restore');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2.75, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(180000);
  const errors = [];
  const failed = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  const fontRequests = [];
  page.on('request', r => { if (/\.(woff2?|ttf|otf)(\?|$)/i.test(r.url())) fontRequests.push(r.url()); });

  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
  await page.locator('#start-game').click({ noWaitAfter: true });
  await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));

  // 旧版大厅：左上角有 Phaser 文字（场景名 + 操作说明）
  const lobbyTexts = await page.evaluate(() => window.__game.scene.getScene('LobbyScene')
    .children.list.filter(o => o.type === 'Text' && o.text).map(o => o.text));
  assert.ok(lobbyTexts.includes('反应站 / LOBBY'), `大厅缺少旧版场景名文字，实际=${JSON.stringify(lobbyTexts)}`);

  await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
  await page.waitForTimeout(1500);

  const probe = () => page.evaluate(() => {
    const ui = window.__game.scene.getScene('UIScene');
    const faces = [];
    document.fonts.forEach(f => faces.push(f.family));
    return {
      hasCore: !!ui?.electronCore,
      hasThermo: !!ui?.tempFill,
      hasDashText: !!ui?.dashText,
      domHud: document.querySelectorAll('.cr-hud').length,
      domTutorial: document.querySelectorAll('.cr-tutorial').length,
      canvasFont: ui?.hpValText?.style?._font ?? null,
      faces
    };
  });

  const first = await probe();
  assert.equal(first.hasCore, true, 'HUD 应为 Phaser 绘制的电子轨道核心');
  assert.equal(first.hasThermo, true, 'HUD 应为 Phaser 绘制的温度计');
  assert.equal(first.domHud, 0, '不应存在 DOM HUD（那是改版才有的）');
  assert.equal(first.domTutorial, 0, '教程应为 Phaser 横幅，不应是 DOM');
  assert.equal(first.faces.length, 0, '不应注入任何 @font-face');
  assert.ok(first.canvasFont && first.canvasFont.includes('monospace'),
    `Canvas 字体族应为 monospace，实际=${first.canvasFont}`);

  const cdp = await page.context().newCDPSession(page);
  const viewports = [];
  for (const [w, h] of [[640, 360], [800, 360], [844, 390], [360, 800], [1280, 720], [1024, 768]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2.75, mobile: true });
    await page.waitForFunction(([a, b]) => innerWidth === a && innerHeight === b, [w, h]);
    await page.waitForTimeout(900);
    const state = await probe();
    assert.equal(state.hasCore, true, `${w}x${h} HUD 缺失`);
    assert.equal(state.hasThermo, true, `${w}x${h} 温度计缺失`);
    viewports.push(`${w}x${h}:ok`);
  }
  await page.screenshot({ path: `${out}/ui-restored.png`, timeout: 180000 });

  assert.deepEqual(errors, [], '页面不应有异常');
  assert.deepEqual(failed, [], '不应有 404/500');
  assert.deepEqual(fontRequests, [], '不应再请求任何字体文件');

  writeFileSync(`${out}/report.json`, JSON.stringify({ viewports, first, errors, failed, fontRequests }, null, 2));
  console.log(JSON.stringify({ viewports, fontRequests: fontRequests.length, errors, failed }, null, 2));
} finally { await browser.close(); }