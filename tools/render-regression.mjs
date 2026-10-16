/** Real Boot → lobby → combat, menu settings, same-frame pixel A/B. No silent skips. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const out = resolve(process.env.RENDER_OUT ?? '.playtest/render-repair-01/dev');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
const context = await browser.newContext({
  viewport: { width: 960, height: 436 }, deviceScaleFactor: 2.75, hasTouch: true, isMobile: true
});
const page = await context.newPage();
page.setDefaultTimeout(90000);
const errors = [];
const failedRequests = [];
const checkpoints = [];
page.on('pageerror', e => errors.push(e.stack ?? e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('response', r => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });
page.on('requestfailed', r => failedRequests.push(`${r.url()} ${r.failure()?.errorText}`));
await page.addInitScript(() => localStorage.setItem('critical-reaction-visual-quality', 'high'));

async function render() {
  await page.evaluate(() => {
    const game = window.__game;
    game.renderer.preRender();
    game.scene.render(game.renderer);
    game.renderer.postRender();
  });
}

async function inspect(sceneKey) {
  return page.evaluate(key => {
    const s = window.__game.scene.getScene(key);
    const filters = s.cameras.main.filters;
    const all = [...filters.internal.list, ...filters.external.list];
    // T05：辉光不再是相机滤镜，而是主场景抓帧 + 独立 GlowScene 的两个 ADD 四边形
    const glowScene = window.__game.scene.getScene('GlowScene');
    const glow = glowScene?.sys?.isActive?.() ? glowScene.describePasses() : null;
    const glowSource = s.glowComposer?.captureKey ?? null;
    return {
      scene: key, status: s.sys.settings.status,
      bloom: Boolean(glow?.enabled), glow, glowSource,
      // 旧相机 Bloom 必须已退出，否则与新链叠加造成双曝光
      cameraBloomChains: all.filter(f => f.top && f.bottom && f.blend).length,
      pool: s.playerLightPool ? {
        alpha: s.playerLightPool.img.alpha, tint: s.playerLightPool.img.tintTopLeft,
        x: s.playerLightPool.img.x, y: s.playerLightPool.img.y
      } : null,
      shadow: { blend: s.playerShadowInner.blendMode, color: s.playerShadowInner.fillColor,
        alpha: s.playerShadowInner.alpha },
      player: { x: s.player.x, y: s.player.y, scaleX: s.player.scaleX, scaleY: s.player.scaleY }
    };
  }, sceneKey);
}

async function toggleBloom() {
  await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('settings'));
  await page.locator('[data-setting="bloom"]').click();
}

async function shot(name) {
  await render();
  const bytes = await page.screenshot({ path: `${out}/${name}.png`, timeout: 120000, scale: 'css' });
  return bytes.toString('base64');
}

async function compare(a, b) {
  return page.evaluate(async ([first, second]) => {
    async function pixels(base64) {
      const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
      const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
      const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
      return { data: ctx.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
    }
    const x = await pixels(first), y = await pixels(second);
    let changed = 0, diff = 0;
    for (let i = 0; i < x.data.length; i += 4) {
      const delta = Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i+1] - y.data[i+1]) + Math.abs(x.data[i+2] - y.data[i+2]);
      diff += delta;
      if (delta > 3) changed++;
    }
    return { changedPixels: changed, meanChannelDelta: diff / (x.width * x.height * 3) };
  }, [a, b]);
}

async function assertLoadedArt() {
  const art = await page.evaluate(async () => {
    const entries = [['hydrogen-core', 'actors/hydrogen-core.svg', 128],
      ['free-radical', 'enemies/free-radical.svg', 96], ['photom', 'enemies/photom.svg', 96]];
    const result = [];
    for (const [key, path, size] of entries) {
      const actual = window.__game.textures.get(key).getSourceImage();
      const expected = new Image();
      const url = new URL(`assets/sprites/${path}`, location.href).href;
      const xml = new DOMParser().parseFromString(await (await fetch(url)).text(), 'image/svg+xml');
      xml.documentElement.setAttribute('width', `${size}px`);
      xml.documentElement.setAttribute('height', `${size}px`);
      expected.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(xml.documentElement))}`;
      await expected.decode();
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d');
      ctx.drawImage(actual, 0, 0, size, size);
      const actualPng = c.toDataURL();
      const a = ctx.getImageData(0, 0, size, size).data;
      ctx.clearRect(0, 0, size, size); ctx.drawImage(expected, 0, 0, size, size);
      const expectedPng = c.toDataURL();
      const b = ctx.getImageData(0, 0, size, size).data;
      let diff = 0, visible = 0;
      // Compare premultiplied color: at alpha=1/255 unpremultiplication can
      // turn a one-bit coverage difference into a 255 RGB delta.
      for (let i = 0; i < a.length; i += 4) {
        if (a[i+3] > 0) visible++;
        diff += Math.abs(a[i+3] - b[i+3]);
        for (let ch = 0; ch < 3; ch++) diff += Math.abs(a[i+ch] * a[i+3] / 255 - b[i+ch] * b[i+3] / 255);
      }
      result.push({ key, width: actual.width, height: actual.height,
        meanPremultipliedDelta: diff / a.length, visible, actualPng, expectedPng });
    }
    return result;
  });
  for (const item of art) {
    writeFileSync(`${out}/${item.key}-actual.png`, Buffer.from(item.actualPng.split(',')[1], 'base64'));
    writeFileSync(`${out}/${item.key}-expected.png`, Buffer.from(item.expectedPng.split(',')[1], 'base64'));
    delete item.actualPng; delete item.expectedPng;
  }
  writeFileSync(`${out}/asset-probe.json`, JSON.stringify(art, null, 2));
  for (const item of art) {
    assert.ok(item.visible > 100, `${item.key} is visible`);
    assert.ok(item.meanPremultipliedDelta < 0.5, `${item.key} loaded texture must match SVG pixels within subpixel rasterization tolerance`);
  }
  return art;
}

try {
  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/', { waitUntil: 'load' });
  await page.locator('#start-game').click();
  await page.waitForFunction(() => {
    const s = window.__game?.scene?.getScene('LobbyScene');
    return s?.sys?.isActive() && s.playerBody && s.prompt;
  }, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  const art = await assertLoadedArt();
  const before = await inspect('LobbyScene');
  assert.equal(before.bloom, true, 'high starts with glow');
  assert.equal(before.cameraBloomChains, 0, '旧相机 Bloom 链必须为 0（否则与新链双曝光）');
  await toggleBloom();
  const disabled = await inspect('LobbyScene');
  writeFileSync(`${out}/settings-repro.json`, JSON.stringify({ before, disabled }, null, 2));
  assert.equal(disabled.bloom, false, 'menu must disable existing Bloom immediately, even while paused');
  await page.locator('[data-setting="bloom"]').click();
  assert.equal((await inspect('LobbyScene')).bloom, true);
  // Close through the real UI.
  await page.locator('#back-home').click();
  await page.locator('#settings-panel').waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    const l = window.__game.scene.getScene('LobbyScene');
    const start = l.points.find(p => p.action === 'start');
    if (!start) throw new Error('missing start station');
    l.player.setPosition(start.x, start.y);
    l.interact('start');
  });
  await page.waitForFunction(() => {
    const s = window.__game?.scene?.getScene('GameScene');
    return s?.sys?.isActive() && s.playerBody && s.tutorial;
  }, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  // Reveals the real touch UI, instead of capturing a phone scene with hidden controls.
  await page.touchscreen.tap(480, 200);
  await page.evaluate(() => {
    const g = window.__game;
    g.loop.sleep();
    const s = g.scene.getScene('GameScene');
    s.cameras.main.fadeEffect.reset();
    s.updateLighting(0);
    // ScenePlugin.pause is queued until the next update; the loop is asleep.
    // Use SceneManager here so the paused-path assertion is actually exercised.
    g.scene.pause('GameScene');
  });
  const on = await shot('combat-on');
  const combat = await inspect('GameScene');
  assert.equal(combat.status, 6, 'A/B and settings checks must run on a genuinely paused scene');
  assert.ok(combat.pool, 'combat has light pool');
  assert.notEqual(combat.pool.tint, 0xffffff, 'pool must not be white');
  assert.equal(combat.shadow.blend, 2, 'shadow uses MULTIPLY');
  assert.equal(combat.shadow.color, 0x000000, 'contact shadow is black');
  const poolEdges = await page.evaluate(() => {
    const image = window.__game.textures.get('fx-lightpool').getSourceImage();
    const c = document.createElement('canvas'); c.width = image.width; c.height = image.height;
    const ctx = c.getContext('2d'); ctx.drawImage(image, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let edgeAlpha = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      if (x === 0 || x === c.width - 1 || y === 0 || y === c.height - 1) edgeAlpha = Math.max(edgeAlpha, d[(y*c.width+x)*4+3]);
    }
    return { edgeAlpha, centerAlpha: d[((c.height / 2)*c.width+c.width/2)*4+3] };
  });
  assert.equal(poolEdges.edgeAlpha, 0, 'light pool must have fully transparent texture edges');
  assert.ok(poolEdges.centerAlpha > 200);
  // Real menu toggle while scene paused: no restart, no damage/timer advancement.
  await page.evaluate(() => document.getElementById('open-settings').click());
  await page.locator('[data-setting="bloom"]').click();
  // high→auto→low. Low must not silently remove Bloom; inspect actual Blur.
  await page.locator('[data-setting="quality"]').click();
  await page.locator('[data-setting="quality"]').click();
  const low = await inspect('GameScene');
  assert.equal(low.bloom, false, 'quality changes must not override the user Bloom-off switch');
  assert.equal(low.cameraBloomChains, 0, '旧相机 Bloom 链始终为 0');
  await page.locator('[data-setting="quality"]').click();
  await page.locator('[data-setting="quality"]').click();
  // 回到 high：两层尺度（近 1/2 / 远 1/4），旧链仍为 0
  const high = await inspect('GameScene');
  assert.equal(high.cameraBloomChains, 0);
  assert.ok(String(high.glow?.scales ?? '').includes('1/2)') || high.glow === null,
    'high 档应重新启用辉光');
  await page.locator('[data-setting="ambient"]').click();
  assert.equal((await inspect('GameScene')).pool.alpha, 0);
  await page.locator('[data-setting="ambient"]').click();
  await page.locator('[data-setting="shadow"]').click();
  assert.equal((await inspect('GameScene')).shadow.alpha, 0);
  await page.locator('[data-setting="shadow"]').click();
  await page.locator('#back-home').click();
  await page.locator('#settings-panel').waitFor({ state: 'hidden' });
  assert.equal((await inspect('GameScene')).bloom, false);
  const bloomOff = await shot('combat-bloom-off');
  const bloomDiff = await compare(on, bloomOff);
  assert.ok(bloomDiff.changedPixels > 0, 'Bloom must affect rendered pixels, not just a handle');
  checkpoints.push({ effect: 'bloom', ...bloomDiff });
  await page.evaluate(() => document.getElementById('open-settings').click());
  await page.locator('[data-setting="bloom"]').click();
  await page.locator('#back-home').click();
  await page.locator('#settings-panel').waitFor({ state: 'hidden' });
  await page.evaluate(() => { window.__game.scene.getScene('GameScene').playerLightPool.img.visible = false; });
  const poolOff = await shot('combat-pool-off');
  const poolDiff = await compare(on, poolOff);
  assert.ok(poolDiff.changedPixels > 0, 'ground pool must affect rendered pixels');
  checkpoints.push({ effect: 'pool', ...poolDiff });
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('GameScene');
    s.playerLightPool.img.visible = true;
    s.worldPostFx.vignette.active = false;
  });
  const vignetteOff = await shot('combat-vignette-off');
  checkpoints.push({ effect: 'vignette', ...await compare(on, vignetteOff) });
  // Fixed simulation/camera frame; only cosmetic layer visibility changes.
  await page.evaluate(() => {
    const s = window.__game.scene.getScene('GameScene');
    s.playerLightPool.img.visible = false;
    s.worldPostFx.setDiagnosticEnabled(false);
  });
  await shot('combat-off');
  assert.deepEqual((await inspect('GameScene')).player, combat.player, 'A/B must not advance simulation');
  assert.deepEqual(errors, [], 'no browser errors');
  assert.deepEqual(failedRequests, [], 'no failed assets');
  // Repeat real combat→lobby→combat ownership transitions; no duplicate filters.
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const g = window.__game;
      g.scene.resume('GameScene');
      g.scene.stop('UIScene');
      g.scene.getScene('GameScene').scene.start('LobbyScene');
      g.loop.wake();
    });
    await page.waitForFunction(() => window.__game.scene.isActive('LobbyScene'));
    assert.equal((await inspect('LobbyScene')).cameraBloomChains, 0);
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
    assert.equal((await inspect('GameScene')).cameraBloomChains, 0);
  }
  await page.evaluate(() => window.__game.scene.getScene('GameScene').toggleStatusPanel());
  await page.locator('#status-close').click();
  assert.equal(await page.evaluate(() => window.__game.scene.getScene('GameScene').statusPanelOpen), false,
    'one close intent after three restarts must close status once, not toggle several leaked listeners');
  assert.deepEqual(errors, [], 'no restart errors');
  const viewport = await page.evaluate(() => ({
    innerWidth, innerHeight, dpr: devicePixelRatio,
    visualWidth: visualViewport?.width, visualScale: visualViewport?.scale,
    canvas: window.__game.canvas.getBoundingClientRect().toJSON(),
    uiFontScale: window.__game.scene.getScene('UIScene').fs
  }));
  const renderer = await page.evaluate(() => {
    const g = window.__game;
    const gl = g.renderer.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return { version: gl.getParameter(gl.VERSION),
      gpu: gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      width: g.canvas.width, height: g.canvas.height,
      runSeed: g.scene.getScene('GameScene').runSeed };
  });
  const report = { ok: true, out, renderer, viewport, before, disabled, combat, art, poolEdges, checkpoints, errors, failedRequests };
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
