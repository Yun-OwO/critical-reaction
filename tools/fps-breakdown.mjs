/**
 * 真机帧率归因（按帧类别拆账）。
 *
 * ## 为什么必须是真机
 *
 * 本机 headless Chromium 只能走 SwiftShader 软件光栅，帧率完全没有参考价值。
 * 而且**在浏览器里数 `requestAnimationFrame` 的回调间隔是错的仪器**：那量的是
 * 合成器「供给」节奏，主线程再忙也能读到满帧（本项目在 2026-10-30 因此得出过
 * 「渲染已经不是瓶颈」的错误结论）。唯一可信的口径是 **Phaser 自己的步进**：
 *
 *     stepFps = (game.loop.frame 的增量) / 经过的墙钟
 *
 * 本工具读的就是它，另外读 `FramePacer` 的 `divisor` 以免把「分频」误读成
 * 「跑不动」。
 *
 * ## 用法
 *
 *   adb connect <ip>:5555
 *   node tools/fps-breakdown.mjs [serial]        # 默认第一个在线设备
 *
 * 脚本会：起应用 → 进关 → 保活（切成无敌、关掉结算遮罩）→ 造 24 只怪 →
 * 依次「全量 / 藏 UIScene / 藏 GameScene 可见对象 / 藏 Text / 藏 Graphics /
 * 藏 Sprite 类」各测 4s，打印一张对照表。
 *
 * 注意：隐藏对象用的是 `setVisible(false)`，Phaser 的渲染路径按**渲染名单**
 * 付费（本轮实测：隐藏确实有效，530 个 children 本身不花钱）。恢复用
 * `setVisible(true)`，不改动游戏状态，跑完可以直接继续玩。
 */
import { execFileSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, serial) {
  const full = serial ? ['-s', serial, ...args] : args;
  return execFileSync('adb', full, { encoding: 'utf8' }).trim();
}

function pickSerial() {
  const explicit = process.argv[2];
  const lines = execFileSync('adb', ['devices'], { encoding: 'utf8' })
    .split('\n').slice(1).map((l) => l.trim()).filter((l) => l.endsWith('device'));
  const serials = lines.map((l) => l.split(/\s+/)[0]);
  if (explicit) {
    if (!serials.includes(explicit)) throw new Error(`设备不在线：${explicit}（在线：${serials.join(', ') || '无'}）`);
    return explicit;
  }
  if (serials.length === 0) throw new Error('没有在线设备，先 adb connect <ip>:5555');
  return serials[0];
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.page = null; }

  static async connect(port) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (!page) throw new Error('没有可用的 page target');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new Cdp(ws);
    c.page = page;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { resolve, reject } = c.pending.get(msg.id);
        c.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    };
    return c;
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expr, { awaitPromise = false } = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise, userGesture: true
    });
    if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r.result?.value;
  }

  close() { try { this.ws.close(); } catch { /* noop */ } }
}

const PKG = 'com.criticalreaction.game';

async function main() {
  const serial = pickSerial();
  console.log(`device ${serial}`);

  adb(['shell', 'settings', 'put', 'system', 'screen_off_timeout', '1800000'], serial);
  adb(['shell', 'dumpsys', 'deviceidle', 'unforce'], serial);
  adb(['shell', 'svc', 'power', 'stayon', 'true'], serial);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], serial);
  adb(['shell', 'wm', 'dismiss-keyguard'], serial);
  adb(['shell', 'am', 'force-stop', PKG], serial);
  adb(['shell', 'am', 'start', '-n', `${PKG}/.MainActivity`], serial);
  await sleep(7000);
  const pid = adb(['shell', 'pidof', PKG], serial);
  adb(['forward', '--remove-all'], serial);
  adb(['forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`], serial);

  const c = await Cdp.connect(9222);
  await c.evaluate(`localStorage.setItem('critical-reaction-diag','on'); 1`);
  await c.send('Page.enable');
  await c.send('Page.reload', { ignoreCache: true });
  await sleep(8000);

  // 进关：点开始 → 大厅 → 直接进战斗
  for (let i = 0; i < 40; i++) {
    if (await c.evaluate(`!!window.__game?.scene?.getScene('GameScene')?.player`)) break;
    await c.evaluate(`(() => { const b=document.getElementById('start-game'); if (b) b.click(); return 1; })()`);
    await sleep(700);
    await c.evaluate(`(() => { const l=window.__game?.scene?.getScene('LobbyScene'); if (l?.scene?.isActive()) l.interact('start'); return 1; })()`);
    await sleep(700);
  }

  await c.evaluate(`(() => {
    const g = window.__game.scene.getScene('GameScene');
    g.damagePlayer = () => {};
    window.__KEEP = setInterval(() => {
      try { const o = document.getElementById('report-overlay'); if (o) o.style.display = 'none'; } catch {}
    }, 300);
    const px = g.player.x, py = g.player.y;
    const kinds = ['polymer','oxidizer','reducer','acid-drop','photom','monomer','catalyst','free-radical'];
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * Math.PI * 2;
      g.spawnEnemy(kinds[i % kinds.length], px + Math.cos(a) * 300, py + Math.sin(a) * 300, 'chaser', 9999, 0);
    }
    return 1; })()`);
  await sleep(2500);

  const measure = (ms) => `new Promise((res) => {
    const G = window.__game, f0 = G.loop.frame, t0 = performance.now();
    const tick = () => {
      if (performance.now() - t0 < ${ms}) { requestAnimationFrame(tick); return; }
      const dt = performance.now() - t0, d = G.loop.frame - f0;
      const p = window.__framePacer;
      res({ step: +(d * 1000 / dt).toFixed(1), ms: +(dt / d).toFixed(2),
            raf: p ? +p.rafFps.toFixed(1) : null, div: p ? p.divisor : null, cap: p ? p.capFps : null });
    };
    requestAnimationFrame(tick);
  })`;

  const hide = (what, on) => `(() => {
    const g = window.__game.scene.getScene('GameScene'), u = window.__game.scene.getScene('UIScene');
    if (!window.__K) window.__K = { gs: [], gfx: [], text: [], sprite: [], ui: [] };
    const K = window.__K;
    const collect = (scene, key, pred) => {
      for (const o of scene.children.list) {
        if (!o.visible || K[key].includes(o)) continue;
        if (pred(o)) K[key].push(o);
      }
    };
    if ('${what}' === 'gs') collect(g, 'gs', () => true);
    if ('${what}' === 'gfx') collect(g, 'gfx', (o) => o.type === 'Graphics');
    if ('${what}' === 'text') collect(g, 'text', (o) => o.type === 'Text' || o.type === 'BitmapText');
    if ('${what}' === 'sprite') collect(g, 'sprite', (o) => o.type === 'SpriteGPULayer' || o.type === 'ShapeBatch' || o.type === 'Sprite' || o.type === 'Image');
    if ('${what}' === 'ui') collect(u, 'ui', () => true);
    const key = '${what}';
    for (const o of K[key]) { try { o.setVisible(${on}); } catch {} }
    return K[key].length; })()`;

  const rows = [];
  const run = async (label, prep) => {
    const n = prep ? await c.evaluate(prep) : 0;
    await sleep(200);
    const r = await c.evaluate(measure(4000), { awaitPromise: true });
    rows.push({ label, n, ...r });
    console.log(`${label.padEnd(22)} n=${String(n).padStart(4)}  step ${String(r.step).padStart(6)}  ${String(r.ms).padStart(6)}ms  raf ${r.raf}  div ${r.div}  cap ${r.cap}`);
  };

  await run('base', null);
  await run('base(2)', null);
  await run('-GameScene 全部可见', hide('gs', false));
  await c.evaluate(hide('gs', true));
  await run('-UIScene 全部可见', hide('ui', false));
  await c.evaluate(hide('ui', true));
  await run('-GameScene Text', hide('text', false));
  await c.evaluate(hide('text', true));
  await run('-GameScene Graphics', hide('gfx', false));
  await c.evaluate(hide('gfx', true));
  await run('-GameScene Sprite/Image', hide('sprite', false));
  await c.evaluate(hide('sprite', true));
  await run('base(3)', null);

  console.log('\n读数口径：step = loop.frame 增量/墙钟（真实步进）；raf = 浏览器供给；div/cap = FramePacer 分频与上限。');
  console.log('若 raf 远高于 step，说明瓶颈在我们自己的每帧成本；若 raf 本身就低，是平台供给（热节流 / 面板档位）。');

  await c.evaluate(`clearInterval(window.__KEEP); 1`);
  c.close();
  adb(['shell', 'am', 'force-stop', PKG], serial);
  process.exit(0);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
