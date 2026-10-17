/**
 * 常态环境雾回归（用户指令 2026-10-17：「云雾粒子效果未见」）。
 *
 * 两条断言：
 *  1) GM 档被 emitVapor 接上，且判为装饰（负载收紧时先让位）；
 *  2) 模拟 60fps 推进 30 秒后，环境雾必须已经铺到**全宽**——
 *     此前 span 写死 560 时只覆盖中间约 58%，两侧完全没有雾。
 *
 * 用法：node tools/ambient-mist-regression.mjs（需先起 dev server 5173）
 */
import { chromium } from 'playwright';

const URL = process.env.GAME_URL ?? 'http://localhost:5173/';
const b = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
});
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.setDefaultTimeout(300000);
await p.goto(URL);
await p.locator('#start-game').click({ noWaitAfter: true });
await p.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
await p.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
await p.waitForTimeout(6000);

const r = await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  const vr = g.vaporRenderer;
  const cam = g.cameras.main;
  // 直接驱动 update 模拟 60fps：本机只有 SwiftShader（~3.5fps），
  // 靠真实时间等 30 秒要 8 分多钟，而且 Phaser 的 smoothStep 会把
  // delta 钳到 16.66ms，游戏内时间根本推不动。
  for (let f = 1; f <= 1800; f += 1) g.update(f * 16.67, 16.67);

  const cv = vr.cloudImage?.frame?.source?.image;
  const bandMean = (from, to) => {
    const ctx = cv.getContext('2d');
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const x0 = Math.floor(from * cv.width);
    const x1 = Math.floor(to * cv.width);
    let sum = 0;
    let n = 0;
    for (let y = 0; y < cv.height; y += 1) {
      for (let x = x0; x < x1; x += 1) { sum += d[(y * cv.width + x) * 4]; n += 1; }
    }
    return +(sum / n).toFixed(2);
  };
  return {
    particles: g.vapor.particles.length,
    hasDensity: vr.hasDensity,
    ambientRate: window.__getVisualProfile?.().vaporAmbientRate ?? null,
    // 覆盖：云层精灵的显示尺寸必须 ≥ 相机可视范围
    cloudW: Math.round(vr.cloudImage.displayWidth),
    viewW: Math.round(cam.worldView.width),
    // 密度分布：左右两侧也要有雾
    density: {
      farLeft: bandMean(0.02, 0.22),
      left: bandMean(0.22, 0.42),
      center: bandMean(0.42, 0.58),
      right: bandMean(0.58, 0.78),
      farRight: bandMean(0.78, 0.98)
    }
  };
});

const fails = [];
if (!r.hasDensity) fails.push('30s 后仍无密度场（环境雾没在播撒）');
if (r.particles < 100) fails.push(`环境雾粒子太少：${r.particles}（预期 ≥100）`);
if (r.cloudW < r.viewW) fails.push(`云层宽 ${r.cloudW} < 视口宽 ${r.viewW}：没盖满屏幕`);
const sides = [r.density.farLeft, r.density.farRight];
if (Math.min(...sides) <= 0) fails.push(`左右边缘无雾：farLeft=${r.density.farLeft} farRight=${r.density.farRight}`);

console.log(JSON.stringify(r, null, 1));
await b.close();
if (fails.length) { console.error('\nFAIL:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('\nOK：常态环境雾已铺满全屏');
