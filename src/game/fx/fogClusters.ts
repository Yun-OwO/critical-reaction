import Phaser from 'phaser';

/**
 * 预烘焙的雾团纹理：**一颗粒子 = 一张多团合并的贴图**。
 *
 * ## 为什么这么做
 *
 * 用户 m03170 的两条要求直接决定了这个文件：
 *   1. 「雾气粒子可以做的比现在粗糙很多，甚至单粒子 > 2px 程度，减轻渲染压力」；
 *   2. 「若能增强性能，可以做几种粒子随机组合的纹理，直接作为一个精灵渲染，
 *      相当于多粒子合并渲染」。
 *
 * 旧实现每颗粒子用 `fx-spark`（12×12 软光点）单团渲染：想画出「一团有形状的
 * 雾」必须叠很多颗粒子，颗粒数直接转成 draw call。改成簇纹理后，一颗粒子就
 * 自带 3–6 个小团 + 几个硬点，同样的观感只需要约 1/3 的粒子数，而且**所有变体
 * 共用 4 张纹理**（同一批次打包，Phaser 的批处理能合并），比每颗粒子单独一张
 * 更省。
 *
 * ## 为什么是「阶梯 alpha」而不是模糊
 *
 * 真机上模糊（`ctx.filter = 'blur()'`）会走浏览器的软件/硬件滤镜路径，
 * 烘焙一次无所谓 —— 但阶梯 alpha 更可控：同一个多边形按 1.0 / 0.78 / 0.56 /
 * 0.34 缩放叠 4 层，alpha 呈**阶跃**而不是连续渐变，读图时就是「粗粝的雾块」，
 * 正是用户要的「比现在粗糙很多」。模糊会把它抹回软圆斑。
 *
 * ## 为什么不用圆形
 *
 * 用户明确要求「不保留单纯圆形环的缩放、平移类特效」。簇纹理里每个小团都是
 * **7–9 边的随机多边形**（半径抖动 0.72–1.24），所以单颗粒子放大时轮廓永远是
 * 不规则的，不会读成一个圆。
 */

/** 簇纹理的边长（像素）。粒子缩放按它换算，改这里必须同步 `VaporRenderer.sync()` 的除数。 */
export const FOG_CLUSTER_PX = 64;

/** 四种变体：3 / 4 / 5 / 6 团。粒子按池内序号轮转，保证同屏分布均匀且**可复现**。 */
export const FOG_CLUSTER_KEYS = [
  'fog-cluster-0',
  'fog-cluster-1',
  'fog-cluster-2',
  'fog-cluster-3'
] as const;

export type FogClusterKey = (typeof FOG_CLUSTER_KEYS)[number];

/** 池内第 index 个精灵用哪张簇纹理（稳定映射，避免每帧换纹理打断批处理）。 */
export function fogClusterFor(index: number): FogClusterKey {
  return FOG_CLUSTER_KEYS[index % FOG_CLUSTER_KEYS.length];
}

/**
 * 烘焙四张簇纹理。幂等：已存在则先移除再重建（场景重启不会叠纹理）。
 *
 * 必须在 BootScene 里调用一次（与 `fx-spark` 等一起），不要放进
 * `VaporRenderer` 的构造器 —— 单元测试用假场景桩，没有 TextureManager。
 */
export function bakeFogClusters(scene: Phaser.Scene): void {
  const textures = scene.textures;
  FOG_CLUSTER_KEYS.forEach((key, variant) => {
    if (textures.exists(key)) textures.remove(key);
    const tex = textures.createCanvas(key, FOG_CLUSTER_PX, FOG_CLUSTER_PX);
    if (!tex) return;
    const ctx = tex.getContext();
    if (!ctx) return;
    ctx.clearRect(0, 0, FOG_CLUSTER_PX, FOG_CLUSTER_PX);
    const rng = new Phaser.Math.RandomDataGenerator([`fog-cluster-${variant}`]);
    const half = FOG_CLUSTER_PX / 2;
    const blobs = 3 + variant; // 3..6
    for (let i = 0; i < blobs; i += 1) {
      const angle = (i / blobs) * Math.PI * 2 + rng.realInRange(-0.55, 0.55);
      const dist = rng.realInRange(0, half * 0.4);
      drawRoughBlob(
        ctx,
        rng,
        half + Math.cos(angle) * dist,
        half + Math.sin(angle) * dist,
        rng.realInRange(half * 0.2, half * 0.33)
      );
    }
    // 2–3 个硬点：粗糙度在 1:1 读图时可见，也是「单粒子 > 2px」的直接证据。
    const specks = 2 + (variant % 2);
    for (let i = 0; i < specks; i += 1) {
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(
        rng.realInRange(half * 0.3, half * 1.7),
        rng.realInRange(half * 0.3, half * 1.7),
        rng.realInRange(1.2, 2.4),
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    tex.refresh();
  });
}

/** 单个小团：同一轮廓叠 4 层阶梯 alpha（0.22 一层，中心累积 ≈ 0.68）。 */
function drawRoughBlob(
  ctx: CanvasRenderingContext2D,
  rng: Phaser.Math.RandomDataGenerator,
  cx: number,
  cy: number,
  radius: number
): void {
  const n = 7 + Math.floor(rng.frac() * 3); // 7..9 边
  const angles: number[] = [];
  const radii: number[] = [];
  for (let i = 0; i < n; i += 1) {
    angles.push((i / n) * Math.PI * 2 + rng.realInRange(-0.13, 0.13));
    radii.push(radius * rng.realInRange(0.72, 1.24));
  }
  ctx.fillStyle = '#ffffff';
  for (const k of [1, 0.78, 0.56, 0.34]) {
    ctx.globalAlpha = 0.22;
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = cx + Math.cos(angles[i]) * radii[i] * k;
      const y = cy + Math.sin(angles[i]) * radii[i] * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
