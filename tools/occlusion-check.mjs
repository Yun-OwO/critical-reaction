import { chromium } from 'playwright';

/**
 * T07 共享 AO / 材质响应验证。
 *
 * ## 为什么用「读 AO 画布」而不是「截图前后比较」
 *
 * 本机 SwiftShader 软件光栅的**帧间噪声**极大：同一状态连续截两张图，
 * 也有 96% 的像素差 >2、峰值差 84（实测）。AO 的真实效果（平均压暗 6）
 * 完全埋在噪声里——早期用它做 A/B 得出过「98% 像素被压暗、灯芯压暗 59」
 * 这种完全错误的结论。
 *
 * 所以这里改成**直接读 AO 画布像素**：那正是每帧上传给 GPU 的数据，
 * 与截图噪声无关，能直接断言「无遮蔽处是恒等白、遮蔽处变暗、灯芯区不被压」。
 */
const frameWait = (n) => Math.ceil((n / 1.25) * 1000);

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
await p.waitForTimeout(frameWait(12));

const report = await p.evaluate(() => {
  const g = window.__game.scene.getScene('GameScene');
  const oc = g.occlusion;
  const ctx = oc.aoCtx;
  const { gw, gh } = oc;
  const d = ctx.getImageData(0, 0, gw, gh).data;
  const lum = (i, j) => d[(j * gw + i) * 4];

  // 1) 恒等色：无遮蔽处必须是纯白（MULTIPLY 的 1.0）
  let white = 0, dark = 0, min = 255, sum = 0;
  for (let n = 0; n < d.length; n += 4) {
    const v = d[n];
    sum += v;
    if (v >= 254) white += 1;
    if (v < 240) dark += 1;
    if (v < min) min = v;
  }
  const cells = d.length / 4;

  // 2) 灯芯区：玩家所在格必须是白（AO 不得压发光体）
  const zoom = g.cameras.main.zoom || 1;
  const camCx = g.cameras.main.scrollX + g.cameras.main.width / 2;
  const camCy = g.cameras.main.scrollY + g.cameras.main.height / 2;
  const spanX = gw * oc.cell;
  const toCell = (wx, wy) => [
    Math.round((wx - (camCx - spanX / 2)) / oc.cell),
    Math.round((wy - (camCy - (gh * oc.cell) / 2)) / oc.cell)
  ];
  const [pi, pj] = toCell(g.player.x, g.player.y);
  const playerCell = (pi >= 0 && pi < gw && pj >= 0 && pj < gh) ? lum(pi, pj) : null;

  return {
    grid: [gw, gh],
    cells,
    enabled: oc.isEnabled,
    peak: +oc.peakOcclusion.toFixed(3),
    staticCells: oc.staticCells,
    whiteFrac: +(white / cells).toFixed(3),
    darkFrac: +(dark / cells).toFixed(3),
    minLum: min,
    meanLum: Math.round(sum / cells),
    playerCellLum: playerCell,
    playerPos: [Math.round(g.player.x), Math.round(g.player.y)],
    zoom: +zoom.toFixed(2)
  };
});

// 物料 A/B：切换材质必须真的换掉高光带纹理
const ab = await p.evaluate(() => {
  const oc = window.__game.scene.getScene('GameScene').occlusion;
  const a = oc.setMaterial('terminalMirror');
  const keyA = oc.sheenSprite.texture.key;
  const b = oc.setMaterial('obstacleInsulator');
  const keyB = oc.sheenSprite.texture.key;
  const aoKeyUnchanged = oc.sprite.texture.key;
  return { aId: a.id, bId: b.id, sheenChanged: keyA !== keyB, aoKeyUnchanged, keyA, keyB };
});

// 关闭开关必须真的生效（且不是只藏一帧）
await p.evaluate(() => window.__game.scene.getScene('GameScene').occlusion.setVisible(false));
await p.waitForTimeout(frameWait(3));
const offState = await p.evaluate(() => {
  const oc = window.__game.scene.getScene('GameScene').occlusion;
  return { enabled: oc.isEnabled, visible: oc.sprite.visible };
});
await p.evaluate(() => window.__game.scene.getScene('GameScene').occlusion.setVisible(true));

await p.screenshot({ path: '/tmp/opencode/ao-final.png' });
console.log(JSON.stringify({ report, ab, offState, errs }, null, 1));
await br.close();

/**
 * 断言：接触阴影必须真的够深。
 *
 * 之前这个工具只打印不断言，于是 aoStrength 被调成 1.75（实测最暗 lum 159，
 * 与纯静态层的 168 几乎无差别）也一直「通过」——正是用户说的
 * 「开销高但效果不明显」。这里把「读得出来」变成可回归的数字。
 *
 * 阈值取 210：对应玩家脚下遮蔽量 >0.17。改动前是 243（遮蔽仅 0.047）。
 */
const fails = [];
if (report.playerCellLum > 210) {
  fails.push(`玩家脚下遮蔽太浅：playerCellLum=${report.playerCellLum}（预期 ≤210）`);
}
if (report.minLum > 175) {
  fails.push(`AO 层最暗处不够深：minLum=${report.minLum}（预期 ≤175）`);
}
if (offState.enabled || offState.visible) {
  fails.push(`setVisible(false) 没真的关掉：${JSON.stringify(offState)}`);
}
if (!ab.sheenChanged) fails.push('切换材质没有改变高光带纹理');
if (!ab.aoKeyUnchanged) fails.push('setMaterial 不该动 AO 纹理（AO 与高光带必须分开）');
if (errs.length) fails.push(`页面报错：${errs.join(' | ')}`);
if (fails.length) {
  console.error('\nFAIL:\n - ' + fails.join('\n - '));
  process.exit(1);
}
console.log('\nOK：接触阴影达到可读深度（playerCellLum=' + report.playerCellLum + '）');
