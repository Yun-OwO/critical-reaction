/**
 * 地面光池（Hades 光影母题 · 光影方案改版第 2 步）
 *
 * ## 为什么需要它
 *
 * 真机截图实测：场景平均亮度只有 **19~33/255**（7~13%），
 * 亮像素仅约 1%。原因是场景里唯一的光源是菱形网格线，
 * 而它被三重削弱：
 *   1. tileSprite 自身 `alpha = 0.55`
 *   2. 呼吸补间把它压到 0.45~0.62
 *   3. 网格内部填充是 `rgba(24,44,60,0.16)` —— 接近全黑
 *
 * 于是地面几乎纯黑，玩家的六边形光晕孤零零地亮着，
 * 完全谈不上「主体亮 / 背景暗」的价值层级。
 *
 * ## Hades 的做法
 *
 * Hades 的环境光很大程度来自**地面彩色光池**：法术与角色把彩色光投到地板上，
 * 地板的明暗直接交代光照方向与强度。这是美术方向而非渲染算法，
 * 成本只有几个 ADD 混合的径向渐变。
 *
 * ## 实现要点
 *
 * - 单张预烘焙的径向渐变贴图，复用为多个光池（不每帧新建材质）；
 * - `ADD` 混合：只能加亮，因此**不会**把已有的网格线压暗；
 * - 光池跟随玩家（主光源）并可挂到任意事件点（爆炸/法术命中）；
 * - 强度走 `visualQuality.glowAlpha`，低画质档自动收敛，不额外占用预算。
 */
import Phaser from 'phaser';

/** 光池外观。 */
export interface LightPoolOptions {
  /** 半径（世界单位） */
  radius: number;
  /** 中心强度（alpha 峰值） */
  intensity: number;
  /** 颜色 */
  color: number;
  /** 混合模式：默认 ADD（加亮） */
  blend?: Phaser.BlendModes;
  /**
   * 深度。默认 0 —— 必须在场景的 MULTIPLY 暗幕（depth -1）**之上**，
   * 否则光会被整层盖住、完全看不见（真机实测就是这么白做的）。
   */
  depth?: number;
}

/** 默认：跟随玩家的柔光池。 */
export const PLAYER_LIGHT_POOL: LightPoolOptions = {
  radius: 260,
  intensity: 0.34,
  color: 0x1e90a8,
  blend: Phaser.BlendModes.ADD,
  depth: 1
};

/**
 * 单个光池。
 *
 * 用一张共享贴图 + `setTint`/`setScale` 表达不同颜色与大小，
 * 因此同时存在十几个光池也**不增加绘制纹理种类**。
 */
export class LightPool {
  private readonly img: Phaser.GameObjects.Image;
  private readonly opts: LightPoolOptions;
  private readonly origin: { x: number; y: number };
  private scaleMul = 1;

  public constructor(
    scene: Phaser.Scene,
    textureKey: string,
    x: number,
    y: number,
    opts: LightPoolOptions = PLAYER_LIGHT_POOL
  ) {
    this.opts = opts;
    this.origin = { x, y };
    this.img = scene.add.image(x, y, textureKey)
      .setBlendMode(opts.blend ?? Phaser.BlendModes.ADD)
      .setDepth(opts.depth ?? 1);
    this.applySize();
  }

  private applySize(): void {
    const d = this.opts.radius * 2 * this.scaleMul;
    this.img.setDisplaySize(d, d * 0.52);   // 等距压扁，贴合菱形地面
  }

  public setPosition(x: number, y: number): void {
    this.origin.x = x;
    this.origin.y = y;
    this.img.setPosition(x, y);
  }

  /** 强度倍率（画质档 / 玩家设置共用）。 */
  public setIntensityScale(s: number): void {
    this.img.setAlpha(Phaser.Math.Clamp(this.opts.intensity * s, 0, 1));
  }

  /** 整体尺寸倍率。 */
  public setScaleMul(s: number): void {
    this.scaleMul = s;
    this.applySize();
  }

  public destroy(): void {
    this.img.destroy();
  }
}

/**
 * 光池纹理：径向渐变，中心实、边缘**精确为 0**。
 *
 * 边缘必须真正归零而不是接近零——否则平铺时会看到方形接缝。
 * 生成一次后由所有光池共享。
 */
export function createLightPoolTexture(scene: Phaser.Scene, key = 'fx-lightpool'): string {
  if (scene.textures.exists(key)) return key;
  const size = 256;
  const canvas = scene.textures.createCanvas(key, size, size);
  const ctx = canvas?.getContext();
  if (!ctx || !canvas) return '__MISSING';
  const c = size / 2;
  const grd = ctx.createRadialGradient(c, c, 0, c, c, c);
  // 三次贝塞尔式衰减：中心强、中段柔、边缘严格 0
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.72)');
  grd.addColorStop(0.55, 'rgba(255,255,255,0.28)');
  grd.addColorStop(0.8, 'rgba(255,255,255,0.06)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, size, size);
  canvas.refresh();
  return key;
}