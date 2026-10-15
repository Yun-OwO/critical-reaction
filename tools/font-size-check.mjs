/**
 * 移动端字号诊断（UI 可读性 / 规格 G2）
 *
 * ## 为什么要单独算
 *
 * 用户反馈「字体在移动端显示得非常小，几乎看不清楚」。
 * 肉眼描述无法定位是**哪个环节**偏小：设计字号、缩放系数、还是物理尺寸换算。
 * 所以这里把整条链路算出来，用数字说话。
 *
 * 链路：设计单位 → 逻辑单位（缩放）→ CSS 像素 → **物理像素 / 物理尺寸**
 *
 * 关键：CSS 像素不是物理像素。本项目真机 density=440，
 * 1 CSS px ≈ 2.75 物理 px。按「CSS px」设下限会严重高估可读性。
 *
 * 用法：`node tools/font-size-check.mjs [cssWidth] [cssHeight] [dpr]`
 */
const cssW = Number(process.argv[2] ?? 1080);
const cssH = Number(process.argv[3] ?? 2400);
const dpr = Number(process.argv[4] ?? 2.75);

// 与 src/game/ui/uiScale.ts 保持一致
const MIN_READABLE_MM = 2.0;
const MIN_READABLE_CSS_FLOOR = 11;
const BASE_FONT_DESIGN = 14;
const MAX_MOBILE_FONT_SCALE = 2.4;
const DESIGN_WIDTH = 1920;
const diagIn = 6.28;
const ppiGlobal = Math.hypot(cssW * dpr, cssH * dpr) / diagIn;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 复刻 computeFontScale：输入的是**逻辑**宽高（游戏内部分辨率）。 */
function fontScaleFor(logicW, logicH, cssW2, cssH2, touch) {
  const base = clamp(logicW / DESIGN_WIDTH, 0.5, 1);
  if (!touch) return base;
  const per = Math.min(cssW2 / logicW, cssH2 / logicH);
  if (per <= 0) return base;
  // 物理尺寸目标 → CSS px：inches*ppi，并保留 CSS px 兜底
  const inches = MIN_READABLE_MM / 25.4;
  const cssTarget = Math.max(MIN_READABLE_CSS_FLOOR, inches * ppiGlobal);
  const readable = cssTarget / (BASE_FONT_DESIGN * per);
  return clamp(Math.max(base, readable), 0.5, MAX_MOBILE_FONT_SCALE);
}

console.log(`设备: ${cssW}x${cssH} CSS px, dpr=${dpr} (density≈${Math.round(dpr * 160)})`);
console.log('');
console.log('内部分辨率        缩放    设计14→    CSS px    物理px   物理mm');

// 常见候选：项目按 20:9 取分辨率
const candidates = [
  [1080, 2400], [960, 2133], [900, 2000], [800, 1778],
  [720, 1600], [640, 1422], [540, 1200]
];
const mmPerInch = 25.4;
// 真机屏幕：2400x1080 物理，约 6.28 英寸对角 → 物理密度
const ppi = ppiGlobal;

for (const [w, h] of candidates) {
  const fs = fontScaleFor(w, h, cssW, cssH, true);
  const designPx = BASE_FONT_DESIGN * fs;   // 逻辑像素
  const per = Math.min(cssW / w, cssH / h); // 逻辑→CSS
  const cssPx = designPx * per;
  const physPx = cssPx * dpr;
  const physMm = (physPx / ppi) * mmPerInch;
  console.log(
    `${String(w + 'x' + h).padEnd(16)} ${fs.toFixed(2).padStart(5)}  ${designPx.toFixed(1).padStart(8)}  ${cssPx.toFixed(1).padStart(8)}  ${physPx.toFixed(1).padStart(8)}  ${physMm.toFixed(2).padStart(6)}`
  );
}

console.log('');
console.log(`屏幕 PPI ≈ ${ppi.toFixed(0)}`);
console.log('');
console.log('可读性参考（印刷/UI 通用经验值）：');
console.log('  < 1.5mm  极难辨认');
console.log('  1.5~2mm  勉强（小字极限）');
console.log('  2~2.5mm  舒适下限');
console.log('  > 2.5mm  舒适');