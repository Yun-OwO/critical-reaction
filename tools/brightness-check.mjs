import { chromium } from 'playwright';

/**
 * 画面亮度与发光可见度度量。
 *
 * ## 为什么用截图而不是回读 canvas
 *
 * WebGL 上下文默认 `preserveDrawingBuffer: false`，`drawImage(canvas)` 在
 * 帧结束后读到的是全黑（实测 meanLinearY = 0、直方图只有第 0 格）。
 * 所以这里对**截图 PNG** 做直方图。截图本身仍带 SwiftShader 帧间噪声，
 * 但亮度这类**整体统计量**的噪声远小于逐像素比较（后者信噪比只有 1:14）。
 *
 * 输出三项硬指标：
 *   - meanLinearY：sRGB 线性化后的平均亮度（深色区不被高估）；
 *   - brightFrac：Y>0.30 的像素占比 —— 「画面有没有亮起来」；
 *   - glowFrac：  Y>0.55 的像素占比 —— 「发光/高光是否明显」。
 */
const frameWait = (n) => Math.ceil((n / 1.25) * 1000);

const br = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
});
const p = await br.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
p.setDefaultTimeout(180000);
const errs = [];
p.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
await p.goto(process.env.SMOKE_URL ?? 'http://localhost:5173/');
await p.locator('#start-game').click({ noWaitAfter: true });
await p.waitForFunction(() => window.__game?.scene.isActive('LobbyScene'));
await p.evaluate(() => window.__game.scene.getScene('LobbyScene').interact('start'));
await p.waitForTimeout(frameWait(14));

const measure = async () => {
  const shot = await p.screenshot();
  const b64 = shot.toString('base64');
  return p.evaluate(async (b64) => {
    const img = await new Promise((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej;
      i.src = 'data:image/png;base64,' + b64;
    });
    const t = document.createElement('canvas'); t.width = img.width; t.height = img.height;
    const c = t.getContext('2d'); c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, t.width, t.height).data;
    const lin = v => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    let n = 0, sum = 0, bright = 0, glow = 0;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.2126 * lin(d[i]) + 0.7152 * lin(d[i+1]) + 0.0722 * lin(d[i+2]);
      n++; sum += y;
      if (y > 0.30) bright++;
      if (y > 0.55) glow++;
    }
    return { meanLinearY: +(sum / n).toFixed(4), brightFrac: +(bright / n).toFixed(4), glowFrac: +(glow / n).toFixed(4) };
  }, b64);
};

const base = await measure();
const tiers = {};
for (const q of ['low', 'medium', 'high']) {
  await p.evaluate(async (q) => {
    const { setVisualQuality } = await import('/src/game/visual/quality.ts');
    setVisualQuality(q);
  }, q);
  await p.waitForTimeout(frameWait(3));
  tiers[q] = await measure();
}
// 还原 auto
await p.evaluate(async () => {
  const { setVisualQuality } = await import('/src/game/visual/quality.ts');
  setVisualQuality('auto');
});

await p.screenshot({ path: '/tmp/opencode/brightness.png' });
console.log(JSON.stringify({ base, tiers, errs }, null, 1));
await br.close();
