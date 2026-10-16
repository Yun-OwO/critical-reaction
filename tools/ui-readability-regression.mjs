import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = '.playtest/ui-repair-02';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2.75, hasTouch: true, isMobile: true });
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.stack ?? e.message));
  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
  await page.locator('#start-game').click({ noWaitAfter: true });
  await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'), null, { timeout: 90000 });
  const baseline = await page.evaluate(() => {
    const ui = window.__game.scene.getScene('UIScene');
    const l = window.__game.scene.getScene('LobbyScene');
    const per = window.__game.canvas.getBoundingClientRect().width / window.__game.canvas.width;
    const hud = document.querySelector('[data-hud="health"]');
    const tutorial = document.querySelector('[data-tutorial-title]');
    return {
      healthFontCss: hud ? parseFloat(getComputedStyle(hud).fontSize) : parseFloat(ui.hpValText.style.fontSize) * per,
      tutorialFontCss: tutorial ? parseFloat(getComputedStyle(tutorial).fontSize) : parseFloat(l.tutorial.titleText.style.fontSize) * per,
      domHud: Boolean(hud), domTutorial: Boolean(tutorial)
    };
  });
  writeFileSync(`${out}/measurements.json`, JSON.stringify(baseline, null, 2));
  assert.ok(baseline.healthFontCss >= 14, `health is only ${baseline.healthFontCss.toFixed(2)} CSS px`);
  assert.ok(baseline.tutorialFontCss >= 16, `tutorial is only ${baseline.tutorialFontCss.toFixed(2)} CSS px`);
  assert.equal(baseline.domHud, true);
  assert.equal(baseline.domTutorial, true);
  const matrices = [];
  for (const [width, height] of [[640,360], [800,360], [960,432], [844,390], [360,800], [320,568], [1280,720], [1366,768], [1920,1080], [1024,768]]) {
    // Start gesture enters fullscreen; override page metrics, not OS window bounds.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2.75, mobile:true });
    await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h, [width,height]);
    // Emulation doesn't produce a native fullscreen/orientation transition.
    // Invoke the same public resize adapter used by that real transition.
    await page.evaluate(async () => {
      const { applyAdaptiveResolution } = await import('/src/game/state/SettingsState.ts');
      applyAdaptiveResolution(window.__game);
    });
    await page.waitForFunction(() => {
      const c = document.querySelector('#game-root canvas').getBoundingClientRect();
      const h = document.querySelector('.cr-hud').getBoundingClientRect();
      const g = window.__game;
      const landscape = innerWidth >= innerHeight;
      const short = Math.min(900, Math.round(Math.min(innerWidth,innerHeight)*1920/Math.max(innerWidth,innerHeight)));
      return g.scale.width === (landscape ? 1920 : short) && g.scale.height === (landscape ? short : 1920)
        && c.right <= innerWidth+1 && c.bottom <= innerHeight+1 && Math.abs(c.width-h.width)<1 && Math.abs(c.x-h.x)<1
        && Math.abs(c.height-h.height)<1 && (c.width/c.height > 1) === landscape;
    }, null, { timeout:30000 }).catch(async error => {
      const state = await page.evaluate(() => ({ innerWidth, innerHeight,
        scale:[window.__game.scale.width,window.__game.scale.height],
        canvas:window.__game.canvas.getBoundingClientRect().toJSON(),
        hud:document.querySelector('.cr-hud')?.getBoundingClientRect().toJSON(),
        active:window.__game.scene.getScenes(true).map(s=>s.scene.key) }));
      writeFileSync(`${out}/resize-failure.json`, JSON.stringify({width,height,state,errors}, null, 2));
      throw error;
    });
    const result = await page.evaluate(() => {
      const rect = el => { const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, right:r.right, bottom:r.bottom }; };
      const panels = [...document.querySelectorAll('.cr-hud-surface')].map(rect);
      const summary = rect(document.querySelector('.cr-tutorial summary'));
      const text = [...document.querySelectorAll('[data-hud]')].filter(e => e.textContent && e.getBoundingClientRect().width > 0)
        .map(e => ({ text: e.textContent, font: parseFloat(getComputedStyle(e).fontSize), ...rect(e) }));
      return { width:innerWidth, height:innerHeight, panels, summary, text,
        area: panels.reduce((sum, r) => sum + r.width*r.height, 0) / (innerWidth*innerHeight),
        centerTarget: document.elementFromPoint(innerWidth/2, innerHeight/2)?.tagName,
        hudCount: document.querySelectorAll('.cr-hud').length,
        tutorialCount: document.querySelectorAll('.cr-tutorial').length,
        controls: window.__game.scene.getScene('UIScene').touchControls.filter(c => c.type === 'Arc')
          .map(c => { const p = window.__game.canvas.getBoundingClientRect().width / window.__game.scale.width;
            const canvas = window.__game.canvas.getBoundingClientRect();
            return { x:canvas.x+(c.x-c.radius)*p, y:canvas.y+(c.y-c.radius)*p, right:canvas.x+(c.x+c.radius)*p, bottom:canvas.y+(c.y+c.radius)*p }; }) };
    });
    matrices.push(result);
    writeFileSync(`${out}/matrix.json`, JSON.stringify(matrices, null, 2));
    for (const box of [...result.panels, result.summary, ...result.text]) {
      assert.ok(box.x >= 0 && box.y >= 0 && box.right <= width + 1 && box.bottom <= height + 1, `${width}x${height} out of bounds: ${JSON.stringify(box)}`);
    }
    assert.ok(result.text.every(t => t.font >= 14), `${width} HUD text smaller than 14px`);
    assert.ok(result.area <= 0.15, `${width} HUD area ${result.area} >15%`);
    for (const panel of result.panels) for (const control of result.controls) {
      const overlap = Math.max(0, Math.min(panel.right,control.right)-Math.max(panel.x,control.x)) * Math.max(0, Math.min(panel.bottom,control.bottom)-Math.max(panel.y,control.y));
      assert.equal(overlap, 0, `${width}x${height} HUD overlaps touch control`);
    }
    assert.equal(result.centerTarget, 'CANVAS', 'HUD must not intercept empty combat center');
    assert.equal(result.hudCount, 1);
    assert.equal(result.tutorialCount, 1);
    await page.evaluate(async () => {
      const { gameState } = await import('/src/game/state/GameState.ts');
      const { hudSnapshot } = await import('/src/ui/hudSnapshot.ts');
      window.__game.scene.getScene('UIScene').hud.update(hudSnapshot({ ...gameState,
        ehp:9999, ehpMax:9999, shieldHp:999, temperature:100, samples:999,
        bagCapacity:999, valence:9, maxValence:9, freeElectrons:9, maxFreeElectrons:9,
        currentRoomType:'finalBoss', currentWeapon:'reaction-cannon' }, true, 15));
    });
    const worst = await page.evaluate(() => [...document.querySelectorAll('[data-hud]')]
      .filter(e => e.textContent).map(e => { const r=e.getBoundingClientRect(); return { text:e.textContent, x:r.x, right:r.right, y:r.y, bottom:r.bottom }; }));
    for (const box of worst) assert.ok(box.x >= 0 && box.right <= width+1 && box.y>=0 && box.bottom<=height+1,
      `${width} max HUD value out of bounds: ${JSON.stringify(box)}`);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width:800, height:360, deviceScaleFactor:2.75, mobile:true });
  await page.evaluate(async () => {
    const { applyAdaptiveResolution } = await import('/src/game/state/SettingsState.ts');
    applyAdaptiveResolution(window.__game);
  });
  await page.locator('.cr-tutorial summary').click();
  const detail = await page.locator('.cr-tutorial-content').boundingBox();
  assert.ok(detail.width <= 520 && detail.height <= 360*0.8);
  await page.locator('[data-tutorial-collapse]').click();
  assert.equal(await page.locator('.cr-tutorial details').getAttribute('open'), null);
  await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene'), null, { timeout:90000 });
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.cr-hud').count(), 1);
  assert.equal(await page.locator('.cr-tutorial').count(), 1);
  const canvasFont = await page.evaluate(() => {
    const text = window.__game.scene.getScene('UIScene').attackBtnText;
    const context = document.createElement('canvas').getContext('2d');
    context.font = text.style._font;
    return { requested: text.style._font, actual: context.font, fontSize: text.style.fontSize,
      cssSize: parseFloat(text.style.fontSize) * window.__game.canvas.getBoundingClientRect().width / window.__game.canvas.width };
  });
  writeFileSync(`${out}/canvas-font.json`, JSON.stringify(canvasFont, null, 2));
  assert.ok(canvasFont.actual.includes('CRBody'), `Canvas rejected requested font: ${JSON.stringify(canvasFont)}`);
  await page.evaluate(() => {
    window.__uiPointerDowns = 0;
    window.__game.scene.getScene('GameScene').input.on('pointerdown', () => window.__uiPointerDowns++);
  });
  await page.locator('.cr-tutorial summary').tap();
  assert.equal(await page.evaluate(() => window.__uiPointerDowns), 0, 'tutorial must not dispatch a game attack');
  await page.locator('[data-tutorial-collapse]').tap();
  const attack = await page.evaluate(() => {
    const ui=window.__game.scene.getScene('UIScene');
    const rect=window.__game.canvas.getBoundingClientRect();
    const p=rect.width/window.__game.scale.width;
    return {x:rect.x+ui.controlLayout.attackX*p, y:rect.y+ui.controlLayout.attackY*p};
  });
  await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{id:7,...attack}]});
  await page.waitForFunction(async () => (await import('/src/game/input/mobileInput.ts')).mobileInput.attackHeld);
  // Finger ends on HTML instead of canvas: release must not be swallowed.
  await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{id:7,x:430,y:30}]});
  await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await page.waitForFunction(async () => !(await import('/src/game/input/mobileInput.ts')).mobileInput.attackHeld);
  const stateCheck = await page.evaluate(async () => {
    const { gameState } = await import('/src/game/state/GameState.ts');
    gameState.ehp = 75; gameState.shieldHp = 30;
    gameState.freeElectrons = 3; gameState.temperature = 96; gameState.samples = 6;
    window.__game.scene.getScene('GameScene').meltdownTimer = 2.5;
    window.__game.scene.getScene('UIScene').refresh();
    return { health: document.querySelector('[data-hud="health"]').textContent,
      electrons: document.querySelector('[data-hud="electrons"]').textContent,
      shield: document.querySelector('[data-hud="shield"]').textContent,
      heat: document.querySelector('[data-hud="temperatureState"]').textContent };
  });
  assert.equal(stateCheck.health.startsWith('75/'), true);
  assert.equal(stateCheck.electrons, '自由 3/5');
  assert.equal(stateCheck.shield, '护盾 30');
  assert.equal(stateCheck.heat, '熔毁 2.5s');
  await page.evaluate(() => window.__game.scene.getScene('GameScene').cameras.main.fadeEffect.reset());
  await page.screenshot({ path: `${out}/combat.png`, scale:'css', timeout:120000 });
  // Lifecycle: stop the old scene-owned DOM before creating the next owner.
  for (let i=0; i<3; i++) {
    await page.evaluate(() => {
      window.__game.scene.stop('UIScene');
      window.__game.scene.getScene('GameScene').scene.start('LobbyScene');
    });
    await page.waitForFunction(() => window.__game.scene.isActive('LobbyScene'));
    assert.equal(await page.locator('.cr-hud').count(), 1);
    assert.equal(await page.locator('.cr-tutorial').count(), 0, 'returning to lobby hides inapplicable battle steps');
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
    assert.equal(await page.locator('.cr-hud').count(), 1);
    assert.equal(await page.locator('.cr-tutorial').count(), 1);
  }
  writeFileSync(`${out}/report.json`, JSON.stringify({ baseline, matrices, canvasFont, stateCheck, errors }, null, 2));
  assert.deepEqual(errors, []);
  console.log({ ...baseline, viewports:matrices.length, maxHudArea:Math.max(...matrices.map(r=>r.area)), errors });
} finally { await browser.close(); }
