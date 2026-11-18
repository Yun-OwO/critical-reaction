/**
 * 实机浏览器验证脚本（T00 证据采集 / 本地冒烟）
 *
 * ## 为什么需要它
 *
 * 本会话一直无法做浏览器实机验证：桌面浏览器工具无 WebGL 上下文，
 * BootScene 停在原地。playwright 的 MCP 工具又被固定到
 * `/opt/google/chrome/chrome`（需要 sudo 才能装 chrome 渠道）。
 *
 * 但 `npx playwright install chromium` 下载的**完整 chromium** 就在本地，
 * 且项目里有 `playwright` 包——所以直接用脚本驱动它即可绕开渠道限制。
 *
 * ## 采集什么
 *
 * 1. WebGL 是否可用（此前所有失败的根因）
 * 2. 控制台 error（卡死那次是 `Cannot read properties of undefined`）
 * 3. 内置字体是否真的加载、是否有 404
 * 4. 进入战斗后能否稳定跑帧（卡死复现与否）
 * 5. 场景是否到达 GameScene
 *
 * 用法：`node tools/browser-smoke.mjs [--shots]`
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const URL = process.env.SMOKE_URL ?? 'http://localhost:5173/';
const SHOTS = process.argv.includes('--shots');
const OUT = resolve('docs/验证截图');
mkdirSync(OUT, { recursive: true });

const logs = [];
const errors = [];
const failedRequests = [];

function log(...a) { console.log(...a); }

const browser = await chromium.launch({
  args: [
    // 软件渲染：无独显/无 GPU 的环境也能拿到 WebGL 上下文
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-gpu-sandbox',
    '--no-sandbox'
  ]
});
const page = await browser.newPage({ viewport: { width: 1080, height: 2400 } });

page.on('console', (m) => {
  const t = m.text();
  logs.push(`[${m.type()}] ${t}`);
  if (m.type() === 'error') errors.push(t);
});
page.on('pageerror', (e) => {
  // 保留完整堆栈：同一个报错每秒重复几十次时，堆栈是唯一能定位到行的线索
  const st = (e && e.stack) ? e.stack.split('\n').slice(0, 6).join(' | ') : '(无堆栈)';
  errors.push(`pageerror: ${e.message} :: ${st}`);
});
page.on('requestfailed', (r) => failedRequests.push(`${r.url()} :: ${r.failure()?.errorText}`));
page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.status()} ${r.url()}`); });

log(`→ 打开 ${URL}`);
await page.goto(URL, { waitUntil: 'load', timeout: 60000 });

// 1) WebGL 能力
const gl = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const g = c.getContext('webgl2') || c.getContext('webgl');
  if (!g) return { ok: false };
  const dbg = g.getExtension('WEBGL_debug_renderer_info');
  return {
    ok: true,
    version: g.getParameter(g.VERSION),
    renderer: dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)
  };
});
log('WebGL:', JSON.stringify(gl));

// 2) 等开始按钮可点（预加载完成）
await page.waitForFunction(() => {
  const b = document.getElementById('start-game');
  return b && b.style.display !== 'none' && b.style.opacity !== '0';
}, { timeout: 90000 }).catch(() => log('! 开始按钮未就绪'));
await page.screenshot({ path: `${OUT}/01-boot.png` }).catch(() => {});
await page.click('#start-game').catch((e) => log('! 点击失败', e.message));

// 3) 等进入大厅
await page.waitForFunction(() => window.__game?.scene?.isActive('LobbyScene'), { timeout: 60000 })
  .catch(() => log('! 未到达 LobbyScene'));
const lobby = await page.evaluate(() => ({
  scenes: window.__game ? window.__game.scene.getScenes(true).map((s) => s.scene.key) : null
}));
log('大厅:', JSON.stringify(lobby));
await page.screenshot({ path: `${OUT}/02-lobby.png` }).catch(() => {});

// 4) 字体与图标加载结果
const assets = await page.evaluate(async () => {
  await document.fonts.ready;
  const loaded = [];
  document.fonts.forEach((f) => loaded.push(`${f.family}/${f.weight}:${f.status}`));
  return { fontFaces: loaded, bodyOk: document.fonts.check('20px "CRBody"'), displayOk: document.fonts.check('20px "CRDisplay"') };
});
log('字体:', JSON.stringify(assets));

// 5) 进入战斗
// 开场揭幕期间 LobbyScene 会锁输入（用户 m03169：地板回正→地物渐现→HUD 亮起），
// 这里等它结束再交互；等不到就直接跳过（revealAllInstant 是同一套收尾）。
await page.waitForFunction(() => {
  const l = window.__game?.scene?.getScene('LobbyScene');
  return Boolean(l && l.scene.isActive() && l.revealPending === false);
}, { timeout: 15000 }).catch(async () => {
  await page.evaluate(() => window.__game?.scene?.getScene('LobbyScene')?.revealAllInstant?.());
});
await page.evaluate(() => {
  const l = window.__game.scene.getScene('LobbyScene');
  const a = l.points || [];
  const s = a.find((p) => p.action === 'start');
  if (s) { l.player.setPosition(s.x, s.y); l.interact('start'); }
});
const combat = await page.waitForFunction(() => {
  const gs = window.__game?.scene?.getScene('GameScene');
  return !!(gs && gs.player);
}, { timeout: 60000 }).then(() => true).catch(() => false);
log('进入战斗:', combat);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/03-combat.png` }).catch(() => {});

// 6) 关键：进入战斗后采样帧率，看是否卡死（几百毫秒后卡死是本次回归症状）
const perf = await page.evaluate(async () => {
  const samples = [];
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => requestAnimationFrame(r));
    samples.push(window.__game.loop.actualFps);
  }
  return {
    min: Math.min(...samples).toFixed(1),
    max: Math.max(...samples).toFixed(1),
    last: samples[samples.length - 1].toFixed(1),
    vapor: window.__game.scene.getScene('GameScene')?.vaporParticleCount?.() ?? null
  };
});
log('战斗帧率采样(40 帧):', JSON.stringify(perf));
await page.screenshot({ path: `${OUT}/04-combat-late.png` }).catch(() => {});

log('\n=== 控制台 error ===');
log(errors.length ? errors.slice(0, 20).join('\n') : '（无）');
log('\n=== 失败请求 ===');
log(failedRequests.length ? [...new Set(failedRequests)].slice(0, 20).join('\n') : '（无）');

await browser.close();
if (SHOTS) log(`截图目录: ${OUT}`);