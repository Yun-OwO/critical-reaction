import { chromium } from 'playwright';
const url = process.argv[2];
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.setDefaultTimeout(240000);
await p.goto(url);
await p.locator('#start-game').click({ noWaitAfter: true });
await p.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
await p.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
await p.waitForFunction(() => window.__game.scene.isActive('GameScene'));
await p.waitForTimeout(6000); // 预热：SwiftShader 首次编译 shader 极慢
const measure = () => p.evaluate(() => new Promise((res) => {
  const times = []; let last = performance.now(); let n = 0;
  const tick = () => { const now = performance.now(); times.push(now - last); last = now; n++;
    if (n < 40) requestAnimationFrame(tick);
    else { times.sort((a,b)=>a-b); res(+times[20].toFixed(1)); } };
  requestAnimationFrame(tick);
}));
const set = (mode) => p.evaluate((m) => {
  const sc = window.__game.scene.getScene('GameScene');
  const g = sc.glowComposer; const cam = sc.cameras.main;
  cam.setForceComposite(true);
  g.capture.setVisible(m !== 'compositeOnly');
  g.quads.forEach((q, k) => q.setVisible(m === 'both' || (m === 'near' && k === 'near')));
  return m;
}, mode);
const round = async (m) => { await set(m); await p.waitForTimeout(900); return await measure(); };
for (const pass of [1, 2]) {
  const out = [];
  for (const m of ['compositeOnly', 'capture', 'near', 'both']) out.push(`${m}=${await round(m)}ms`);
  console.log(`pass${pass}`, out.join('  '));
}
await b.close();
