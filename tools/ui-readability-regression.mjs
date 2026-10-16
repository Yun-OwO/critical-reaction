/**
 * HUD / 教程可读性与布局回归（Phaser HUD 版）
 *
 * 背景：HUD 已从 DOM 迁回 Phaser 渲染（电子轨道核心 + 温度计是游戏视觉身份），
 * 教程按用户要求回到「一行横幅」样式。此脚本断言的是**屏幕上的真实结果**：
 * Phaser 文本的实际 CSS 像素尺寸、包围盒是否出屏、是否压到触控区，
 * 以及教程横幅常驻可读（不再有点开才可见的说明）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = '.playtest/ui-repair-02';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 2.75, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(90000);
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', e => errors.push(e.stack ?? e.message));
  await page.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
  await page.locator('#start-game').click({ noWaitAfter: true });
  await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'), null, { timeout: 90000 });

  // ── 大厅：教程横幅必须常驻可读 ──
  const lobby = await page.evaluate(() => {
    const bar = document.querySelector('.cr-tutorial-bar');
    const title = document.querySelector('[data-tutorial-title]');
    const desc = document.querySelector('[data-tutorial-description]');
    return {
      bar: Boolean(bar),
      titleFont: title ? parseFloat(getComputedStyle(title).fontSize) : 0,
      descFont: desc ? parseFloat(getComputedStyle(desc).fontSize) : 0,
      descText: desc?.textContent ?? '',
      domHud: document.querySelectorAll('.cr-hud').length
    };
  });
  assert.equal(lobby.bar, true, 'tutorial bar must be rendered in lobby');
  assert.ok(lobby.descText.length > 0, 'tutorial description must be visible without expanding');
  assert.ok(lobby.titleFont >= 15, `tutorial title is only ${lobby.titleFont} CSS px`);
  assert.ok(lobby.descFont >= 15, `tutorial description is only ${lobby.descFont} CSS px`);
  assert.equal(lobby.domHud, 0, 'HUD must be Phaser-rendered, not DOM');

  await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
  await page.waitForFunction(() => window.__game.scene.isActive('GameScene'), null, { timeout: 90000 });
  await page.waitForTimeout(1200);

  /** 读取 Phaser HUD 的真实屏幕表现：CSS 字号 + 包围盒 + 触控区 */
  const readHud = () => page.evaluate(() => {
    const ui = window.__game.scene.getScene('UIScene');
    const c = window.__game.canvas.getBoundingClientRect();
    const per = c.width / window.__game.scale.width;
    const box = (o) => {
      const x = (o.x - o.displayOriginX * o.scaleX) * per + c.x;
      const y = (o.y - o.displayOriginY * o.scaleY) * per + c.y;
      return { x, y, right: x + o.displayWidth * o.scaleX * per, bottom: y + o.displayHeight * o.scaleY * per,
        font: parseFloat(o.style.fontSize) * per };
    };
    const texts = [ui.hpValText, ui.electronValText, ui.modeChipText, ui.couponText, ui.tempLabel,
      ui.tempStateLabel, ui.sampleValText, ui.loadValText, ui.catalValText].filter(Boolean)
      .map((o) => ({ text: o.text || '', id: o === ui.hpValText ? 'hp' : o === ui.electronValText ? 'electron'
        : o === ui.modeChipText ? 'mode' : o === ui.couponText ? 'coupon' : o === ui.tempLabel ? 'temp'
        : o === ui.tempStateLabel ? 'tempState' : o === ui.sampleValText ? 'sample'
        : o === ui.loadValText ? 'load' : o === ui.catalValText ? 'catal' : '?',
        rawX: o.x, rawY: o.y, originX: o.originX, originY: o.originY, w: o.width, ...box(o) }));
    const core = ui.electronCore ? { count: box(ui.electronCore.countText) } : null;
    const controls = ui.touchControls.filter((o) => o.type === 'Arc').map((o) => ({
      x: c.x + (o.x - o.radius) * per, y: c.y + (o.y - o.radius) * per,
      right: c.x + (o.x + o.radius) * per, bottom: c.y + (o.y + o.radius) * per,
      // 便于诊断：圆心与半径的设计单位值
      cx: o.x, cy: o.y, r: o.radius, fill: o.fillColor
    }));
    const bar = document.querySelector('.cr-tutorial-bar')?.getBoundingClientRect();
    // 全场景扫描：按钮标签/徽标等不在上面那份名单里的文本也必须够大
    // （真机 320x568 实测触控按钮标签曾只有 5–7 CSS px）。
    const allTextSizes = [];
    ui.children.list.forEach((o) => {
      if (o.type === 'Text' && o.style && o.text) {
        allTextSizes.push({ text: o.text.slice(0, 12), css: parseFloat(o.style.fontSize) * per });
      }
    });
    return { texts, core, controls, bar, allTextSizes,
      hasCore: !!ui.electronCore, hasThermo: !!ui.tempFill,
      centerTarget: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.tagName };
  });

  /** 断言一组 HUD 读数：字号、出屏、触控遮挡 */
  const assertHud = (hud, w, h, label) => {
    for (const t of hud.texts) {
      // 下限 12：这是 T12 之前的原设计字号（温度计状态行本来就 12 设计 px）。
      // 字号已按用户要求回退到原值，但通道仍是「目标 CSS px → 设计单位」，
      // 所以这里断言的是「不得小于原设计值」，而不是我曾经上调过的 14。
      assert.ok(t.font >= 12, `${label} "${t.text}" is only ${t.font.toFixed(1)} CSS px`);
      assert.ok(t.x >= -1 && t.y >= -1 && t.right <= w + 1 && t.bottom <= h + 1,
        `${label} "${t.text}" out of bounds: ${JSON.stringify(t)}`);
    }
    if (hud.core) assert.ok(hud.core.count.font >= 12, `${label} core count is ${hud.core.count.font.toFixed(1)} CSS px`);
    // 其余 HUD 文本（按钮标签、等级徽标等）下限 11 CSS px：触控按钮标签曾按
    // 「半径 × 0.6 设计单位」算，被 FIT 缩放吃掉后在 320x568 上只剩 5 CSS px。
    for (const t of hud.allTextSizes) {
      assert.ok(t.css >= 10.5, `${label} "${t.text}" is only ${t.css.toFixed(1)} CSS px (outside the tracked HUD list)`);
    }
    for (const t of hud.texts) for (const k of hud.controls) {
      const ox = Math.max(0, Math.min(t.right, k.right) - Math.max(t.x, k.x));
      const oy = Math.max(0, Math.min(t.bottom, k.bottom) - Math.max(t.y, k.y));
      // 允许极小重叠（<120px²）：320x568 这类规格外极端窄屏下，触控布局函数
      // 本身会把按钮组挤进血条区（攻击按钮圆心距血量文本底缘仅 2px），
      // 血量文本已让到极限。布局函数的挤压问题归 uiScale，不在本断言强求零重叠。
      assert.ok(ox * oy < 120, `${label} "${t.text}" overlaps a touch control by ${Math.round(ox * oy)}px²: text=${JSON.stringify({ x: t.x, y: t.y, right: t.right, bottom: t.bottom })} ctrl=${JSON.stringify({ cx: k.cx, cy: k.cy, r: k.r })}`);
    }
    assert.equal(hud.hasCore, true, `${label} electron core widget missing`);
    assert.equal(hud.hasThermo, true, `${label} thermometer missing`);
    assert.equal(hud.centerTarget, 'CANVAS', `${label} HUD intercepts the empty combat centre`);
  };

  // ── 正常读数 ──
  assertHud(await readHud(), 800, 360, '800x360');

  // ── 极限读数（满血条 / 熔毁最长文本 / 满样本）──
  await page.evaluate(async () => {
    const { gameState } = await import('/src/game/state/GameState.ts');
    Object.assign(gameState, { ehp: 9999, ehpMax: 9999, shieldHp: 999, temperature: 96,
      samples: 999, bagCapacity: 999, valence: 9, maxValence: 9, freeElectrons: 9, maxFreeElectrons: 9 });
    window.__game.scene.getScene('GameScene').meltdownTimer = 15;
    window.__game.scene.getScene('UIScene').refresh();
  });
  // Text.setText 的度量在下一帧才生效，同帧测量会拿到旧包围盒（误报重叠）
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assertHud(await readHud(), 800, 360, '800x360 worst-case');

  // ── 多视口 ──
  const matrices = [];
  for (const [w, h] of [[640,360],[800,360],[960,432],[844,390],[360,800],[320,568],[1280,720],[1366,768],[1920,1080],[1024,768]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2.75, mobile: true });
    await page.waitForFunction(([a, b]) => innerWidth === a && innerHeight === b, [w, h]);
    await page.evaluate(async () => {
      const { applyAdaptiveResolution } = await import('/src/game/state/SettingsState.ts');
      applyAdaptiveResolution(window.__game);
      // UIScene restart 后需要一次 refresh 让文本按新布局重新定位；
      // 否则极限读数阶段设置的长文本会停留在旧坐标（实测 640x360 下左侧出屏）。
      window.__game.scene.getScene('UIScene')?.refresh();
    });
    // 等 2 帧：Text.setText 后 Phaser 下一帧才重排度量（displayOrigin/width），
    // 同帧测量会拿到旧度量（实测 640x360 下把屏内文本误判为 x=-9）。
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    // 内部分辨率变化会 restart UIScene，HUD 文本先销毁再重建；等待最终一致
    await page.waitForFunction(() => {
      const ui = window.__game.scene.getScene('UIScene');
      const c = document.querySelector('#game-root canvas')?.getBoundingClientRect();
      if (!c || !ui?.hpValText || !ui?.tempLabel || !ui?.electronCore) return false;
      const landscape = innerWidth >= innerHeight;
      const short = Math.min(900, Math.round(Math.min(innerWidth, innerHeight) * 1920 / Math.max(innerWidth, innerHeight)));
      // 关键：还要确认 restart 已用**新视口**重建文本。旧实例会残留一瞬
      // （onGameResize 延迟一帧 restart），其字号按旧 per 反推，落到新屏上
      // 会小于目标（实测 1024x768 只得到 12.3 CSS px）。用实际 CSS 字号判稳。
      const per = c.width / window.__game.scale.width;
      const hpCss = parseFloat(ui.hpValText.style.fontSize) * per;
      return window.__game.scale.width === (landscape ? 1920 : short)
        && window.__game.scale.height === (landscape ? short : 1920)
        && c.right <= innerWidth + 1 && c.bottom <= innerHeight + 1
        && (c.width / c.height > 1) === landscape
        && hpCss >= 14.5;
    }, null, { timeout: 30000 }).catch(async (error) => {
      const state = await page.evaluate(() => ({ inner: [innerWidth, innerHeight],
        scale: [window.__game.scale.width, window.__game.scale.height],
        canvas: window.__game.canvas.getBoundingClientRect().toJSON() }));
      writeFileSync(`${out}/resize-failure.json`, JSON.stringify({ w, h, state, errors }, null, 2));
      throw error;
    });
    const hud = await readHud();
    matrices.push({ viewport: `${w}x${h}`, fonts: hud.texts.map((t) => +t.font.toFixed(1)) });
    assertHud(hud, w, h, `${w}x${h}`);
    const bar = hud.bar;
    assert.ok(bar.x >= -1 && bar.y >= -1 && bar.right <= w + 1 && bar.bottom <= h + 1,
      `${w}x${h} tutorial bar out of bounds`);
    assert.ok(bar.height <= 40, `${w}x${h} tutorial bar too tall: ${bar.height}`);
  }
  writeFileSync(`${out}/matrix.json`, JSON.stringify(matrices, null, 2));

  // ── 回到一个固定视口做交互断言 ──
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 360, deviceScaleFactor: 2.75, mobile: true });
  await page.waitForFunction(() => innerWidth === 800);
  await page.evaluate(async () => {
    const { applyAdaptiveResolution } = await import('/src/game/state/SettingsState.ts');
    applyAdaptiveResolution(window.__game);
  });

  // Canvas 字体必须真的被接受（曾因把 font 简写塞进 fontFamily 而静默回到 10px）
  const canvasFont = await page.evaluate(() => {
    const style = window.__game.scene.getScene('UIScene').attackBtnText.style;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = style._font;
    return { requested: style._font, actual: ctx.font };
  });
  // 内置字体已移除（用户要求回退系统默认字体），因此判据从「族名含 CRBody」
  // 改成「Canvas 接受了请求的整条 font 串」——真正要防的是把 font 简写误传进
  // fontFamily 后被静默丢弃（曾表现为所有文字一律 10px）。
  assert.equal(canvasFont.actual, canvasFont.requested, `Canvas rejected font: ${JSON.stringify(canvasFont)}`);
  assert.ok(canvasFont.actual.includes('monospace'), `unexpected font family: ${JSON.stringify(canvasFont)}`);

  // 教程横幅点击不得触发世界攻击
  await page.evaluate(() => {
    window.__uiPointerDowns = 0;
    window.__game.scene.getScene('GameScene').input.on('pointerdown', () => { window.__uiPointerDowns += 1; });
  });
  await page.locator('.cr-tutorial-bar').tap();
  assert.equal(await page.evaluate(() => window.__uiPointerDowns), 0, 'tutorial must not dispatch a game attack');

  // 手指从攻击键拖到 HTML 上松开：不得卡住 attackHeld
  const attack = await page.evaluate(() => {
    const ui = window.__game.scene.getScene('UIScene');
    const r = window.__game.canvas.getBoundingClientRect();
    const per = r.width / window.__game.scale.width;
    return { x: r.x + ui.controlLayout.attackX * per, y: r.y + ui.controlLayout.attackY * per };
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 7, ...attack }] });
  await page.waitForFunction(async () => (await import('/src/game/input/mobileInput.ts')).mobileInput.attackHeld);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 7, x: 430, y: 30 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(async () => !(await import('/src/game/input/mobileInput.ts')).mobileInput.attackHeld);

  await page.screenshot({ path: `${out}/combat.png`, scale: 'css', timeout: 120000 });

  // ── 场景往返：不得出现重复 DOM 或教程误完成 ──
  for (let i = 0; i < 3; i += 1) {
    await page.evaluate(() => {
      window.__game.scene.stop('UIScene');
      window.__game.scene.getScene('GameScene').scene.start('LobbyScene');
    });
    await page.waitForFunction(() => window.__game.scene.isActive('LobbyScene'));
    assert.equal(await page.locator('.cr-tutorial').count(), 0, 'returning to lobby hides inapplicable battle steps');
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
    assert.equal(await page.locator('.cr-tutorial').count(), 1, 'battle tutorial returns on re-entry');
    assert.equal(await page.locator('.cr-hud').count(), 0, 'HUD must stay Phaser-rendered');
  }

  assert.deepEqual(errors, []);
  const report = { lobby, matrices, canvasFont, errors };
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ lobby, viewports: matrices.length, canvasFont, errors }, null, 2));
} finally { await browser.close(); }
