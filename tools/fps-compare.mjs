/**
 * 帧时间对比：同一台机器、同样的加载路径下量多次运行的中位帧时间。
 * 本机是 SwiftShader 软件光栅，绝对值不代表真机 GPU，但**同一环境内的相对值**可比。
 *
 * 用法：node tools/fps-compare.mjs <基线URL> <当前URL> [标签]
 */
import { chromium } from 'playwright';

const urls = [
  { url: process.argv[2], label: process.argv[4] ?? 'baseline' },
  { url: process.argv[3], label: process.argv[5] ?? 'current' }
];

const browser = await chromium.launch({ args: [
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'
] });
const out = [];
try {
  for (const { url, label } of urls) {
    const page = await browser.newPage({ viewport: { width: 960, height: 432 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(240000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.locator('#start-game').click({ noWaitAfter: true });
    await page.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
    await page.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
    await page.waitForFunction(() => window.__game.scene.isActive('GameScene'));
    await page.waitForTimeout(6000);   // 预热：首次 shader 编译极慢
    const measure = () => page.evaluate(() => new Promise(res => {
      const t = []; let last = performance.now(); let n = 0;
      const tick = () => {
        const now = performance.now(); t.push(now - last); last = now; n++;
        if (n < 60) requestAnimationFrame(tick);
        else { t.sort((a, b) => a - b); res({ p50: +t[30].toFixed(1), p95: +t[57].toFixed(1) }); }
      };
      requestAnimationFrame(tick);
    }));
    const a = await measure();
    const b = await measure();
    const glow = await page.evaluate(() => {
      const g = window.__game;
      const gl = g.scene.getScene('GlowScene');
      return gl?.sys?.isActive?.() ? gl.describePasses() : null;
    });
    out.push({ label, ...a, ...b, glow, errors: errors.slice(0, 2) });
    await page.close();
  }
} finally { await browser.close(); }

const [x, y] = out;
console.log(JSON.stringify({ runs: out, ratio_p50: x && y ? +(y.p50 / x.p50).toFixed(2) : null }, null, 2));