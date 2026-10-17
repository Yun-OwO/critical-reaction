import Phaser from 'phaser';

/**
 * 竖直向上的锥形光束纹理（祝福拾取点用）。
 *
 * ## 形态
 *
 * 从地面一点向上张开的光锥：底窄（≈14px）顶宽（≈64px），
 * 底亮顶暗。**不做成矩形光柱**——光柱读作「一根杆子」，
 * 光锥读作「这里在往上抽东西」，与「凝聚/升起」的祝福语义一致。
 *
 * ## 为什么用 ImageData 逐像素烘，而不是 Canvas 渐变
 *
 * 需要**两个方向**都软：
 *   - 水平：边缘必须严格衰减到 0，否则 ADD 下会出现两根硬边亮线；
 *   - 垂直：越往上越淡。
 * `createLinearGradient` 只能管一个方向，叠两个方向要画 220 条逐行渐变，
 * 既慢又会在行与行之间留缝。逐像素只有一次循环、每个像素几次数值，
 * 且能顺手写出「边缘精确为 0」这种硬要求。
 *
 * 烘成纯白：颜色一律由调用方 `setTint` 给，一套纹理覆盖所有学派配色。
 */
export function createBoonBeamTexture(scene: Phaser.Scene, key = 'fx-boon-beam'): string {
  if (scene.textures.exists(key)) return key;
  // 尺寸由「贴地宽度 / 远端宽度 / 长度」三者决定，而不是一个笼统的 scale。
  // 上一版 w=64 让贴地端只有 14px 宽 —— 在 1280 宽的画面里几乎看不见。
  // 现在贴地端 46px、远端 130px、长 340，是一道真正能被读出的光柱。
  const w = 260;
  const h = 340;
  const canvas = scene.textures.createCanvas(key, w, h);
  if (!canvas) return '__MISSING';
  const ctx = canvas.getContext();
  if (!ctx) return '__MISSING';

  const img = ctx.createImageData(w, h);
  const px = img.data;
  const topHalf = w / 2;      // 远端半宽（最宽）
  const botHalf = 23;         // 贴地端半宽（最窄）
  for (let y = 0; y < h; y += 1) {
    // t: 0 = 图顶（远端）, 1 = 图底（贴地端）。
    // 精灵用 origin(0.5, 1)，所以「图底」才是光束的起点。
    const t = y / (h - 1);
    // 锥形：贴地端最窄（46px），远端张开（260px）——向上扩散。
    const halfW = botHalf + (topHalf - botHalf) * (1 - t);
    // 垂直衰减：贴地端最实，往远端按幂次淡出。
    // （幂次 >1：线性淡出会在半途显得「被切断」，读成两段而不是一道光）
    const vert = Math.pow(t, 1.4);
    for (let x = 0; x < w; x += 1) {
      const u = Math.abs(x + 0.5 - w / 2) / halfW;
      if (u >= 1) continue;                 // 锥外：保持 0
      // 横向软边：边缘处严格为 0（ADD 下才不会出现亮边）
      const edge = Math.pow(1 - u * u, 1.6);
      // 内芯：窄于锥宽 1/3 的更亮一条，读作光束的轴
      const core = Math.max(0, 1 - u * 3.2);
      const a = Math.min(1, edge * 0.5 + core * 0.5) * vert;
      const i = (y * w + x) * 4;
      px[i] = 255;
      px[i + 1] = 255;
      px[i + 2] = 255;
      px[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  canvas.refresh();
  return key;
}
