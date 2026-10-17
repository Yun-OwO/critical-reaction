import { chromium } from 'playwright';

/**
 * 本机是 SwiftShader 软件光栅（约 1.2fps），等待时间必须按帧数换算，
 * 否则截图会落在两帧之间，看到的是上一状态。
 */
const frameWait = (n) => Math.ceil((n / 1.25) * 1000);

const br = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
});
const p = await br.newPage({ viewport: { width: 1100, height: 620 }, deviceScaleFactor: 1 });
p.setDefaultTimeout(180000);
const errs = [];
p.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));

await p.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
await p.locator('#start-game').click({ noWaitAfter: true });
await p.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
await p.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
await p.waitForTimeout(frameWait(10));

// 1) 装两个真实祝福，检查左缘芯片是否还印着英文键名。
//    gameState 只挂在模块里、不在 window 上；dev 模式下 Vite 直接按路径 import 同一个模块实例。
const chip = await p.evaluate(async () => {
  const g = window.__game.scene.getScene('GameScene');
  const { gameState } = await import('/src/game/state/GameState.ts');
  const pool = g.rollBoonChoices(2);
  for (const def of pool) {
    gameState.equippedBoons.push({ id: def.id, level: 0, icon: def.icon });
  }
  return pool.map(d => ({ id: d.id, icon: d.icon }));
});

// 2) 生成祝福拾取点，检查竖直光束
await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  g.spawnBoonPickup(g.rollBoonChoices(3), false);
});
await p.waitForTimeout(frameWait(6));

const beam = await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  const bp = g.boonPickup;
  const beamObj = g.roomProps.find(o => o.texture?.key === 'fx-boon-beam');
  return {
    has: !!bp,
    glowType: bp?.glow?.type,
    ringType: bp?.ring?.type,
    beamFound: !!beamObj,
    beamAlpha: beamObj ? +beamObj.alpha.toFixed(2) : null,
    beamOriginY: beamObj?.originY,
    beamHeight: beamObj ? Math.round(beamObj.displayHeight) : null
  };
});

await p.screenshot({ path: '/tmp/opencode/boon-beam.png' });
// 光束最低亮度（yoyo 起点）也要看得见：单独裁一块放大检查
await p.screenshot({ path: '/tmp/opencode/boon-beam-crop.png', clip: { x: 470, y: 0, width: 260, height: 260 } });
await p.screenshot({ path: '/tmp/opencode/chip-crop.png', clip: { x: 0, y: 110, width: 120, height: 110 } });
console.log(JSON.stringify({ equipped: chip, beam, errs }, null, 1));
await br.close();
