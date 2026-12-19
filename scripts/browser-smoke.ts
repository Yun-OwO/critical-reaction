/**
 * 浏览器冒烟 + 性能读数（`npm run verify:browser`）。
 *
 * 用 GPU 优先的启动参数（见 tests/helpers/browser.ts 的对比表）：SwiftShader 只有 12–14fps，
 * 这里在真 GPU 上通常 70+fps，所有「等 N 秒」的判断都更可靠。
 *
 * 用法：
 *   npx vite-node scripts/browser-smoke.ts                 # 从开始界面进战斗并报帧率
 *   npx vite-node scripts/browser-smoke.ts --shot out.png  # 顺便存一张截图
 *   npx vite-node scripts/browser-smoke.ts --url http://127.0.0.1:5217/
 *
 * 前置：先起 `npx vite --port 5217 --strictPort`。
 */
import { launchChromium } from '../tests/helpers/browser';

const argv = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const url = arg('url', 'http://127.0.0.1:5217/?noprewarm');
const shot = arg('shot', '');
const waitMs = Number(arg('wait', '6000'));

const { browser, backend } = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));

try {
  await page.goto(url, { waitUntil: 'networkidle' });
  const renderer = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'none';
  });

  await page.waitForSelector('#start-game', { state: 'visible', timeout: 120_000 });
  await page.click('#start-game');
  await page.waitForTimeout(2500);
  await page.evaluate(async () => {
    const game = (window as unknown as { __game: { scene: { getScene(k: string): { interact?(a: string): void } } } }).__game;
    game.scene.getScene('LobbyScene').interact?.('start');
    for (let i = 0; i < 200; i += 1) {
      const gs = game.scene.getScene('GameScene') as { scene?: { isActive(): boolean } };
      if (gs?.scene?.isActive()) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  });
  await page.waitForTimeout(waitMs);

  const stats = await page.evaluate(() => {
    const game = (window as unknown as { __game: { loop: { actualFps: number; fpsLimit: number } } }).__game;
    return { fps: Math.round(game.loop.actualFps * 10) / 10, cap: game.loop.fpsLimit };
  });

  if (shot) await page.screenshot({ path: shot });
  console.log(JSON.stringify({ backend, renderer, ...stats, errors }, null, 1));
} finally {
  await browser.close();
}
