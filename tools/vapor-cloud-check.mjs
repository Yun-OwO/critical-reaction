import { chromium } from 'playwright';

/**
 * 逸散光雾云层验证。
 *
 * 注意：本机是 SwiftShader 软件光栅，实测约 1.2fps，**每两三次测量之间
 * 才跑一帧**。早期版本用 180ms 之类的短等待取样，结果几乎必然落在
 * 两帧之间（看到 peak=0 / visible=false），一度被误判成逻辑坏了。
 * 这里一律按「至少 10 帧」换算等待时间。
 */
const fps = 1.25;
const frameWait = (n) => Math.ceil((n / fps) * 1000);

const br = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
});
const p = await br.newPage({ viewport: { width: 1100, height: 620 }, deviceScaleFactor: 1 });
p.setDefaultTimeout(180000);
const errs = [];
p.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });

await p.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
await p.locator('#start-game').click({ noWaitAfter: true });
await p.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
await p.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
await p.waitForTimeout(frameWait(8));

await p.screenshot({ path: '/tmp/opencode/vapor-0-baseline.png' });

// 沿玩家周围六向发射 G2 云雾（模拟一次 Boss 招式级事件）
for (let i = 0; i < 6; i += 1) {
  await p.evaluate((i) => {
    const g = window.__game.scene.getScene('GameScene');
    const a = (i / 6) * Math.PI * 2;
    g.emitVapor('G2', g.player.x + Math.cos(a) * 130, g.player.y + Math.sin(a) * 130, a, 0xff6a3b, 1);
  }, i);
}
await p.waitForTimeout(frameWait(3));

const diag = await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  const r = g.vaporRenderer;
  return {
    particles: g.vapor.activeCount,
    peak: +r.peakDensity.toFixed(2),
    grid: r.gridSize,
    cloudVisible: r.cloudImage.visible,
    displaySize: [Math.round(r.cloudImage.displayWidth), Math.round(r.cloudImage.displayHeight)],
    alpha: +r.cloudImage.alpha.toFixed(2),
    span: r.opts.span,
    cellSize: r.opts.cellSize
  };
});
await p.screenshot({ path: '/tmp/opencode/vapor-1-cloud.png' });

await p.waitForTimeout(frameWait(14));
const after = await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  const r = g.vaporRenderer;
  return { particles: g.vapor.activeCount, peak: +r.peakDensity.toFixed(2), cloudVisible: r.cloudImage.visible };
});
await p.screenshot({ path: '/tmp/opencode/vapor-2-fade.png' });

console.log(JSON.stringify({ diag, after, errs }, null, 1));
await br.close();
