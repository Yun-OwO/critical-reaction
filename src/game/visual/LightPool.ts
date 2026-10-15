/** 共享径向纹理 + ADD 的地面补光近似，不是真实光照 / SSR。 */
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
   * 地面层级：网格之上、接地阴影和主体之下。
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
  private scaleMul = 1;

  public constructor(
    scene: Phaser.Scene,
    textureKey: string,
    x: number,
    y: number,
    opts: LightPoolOptions = PLAYER_LIGHT_POOL
  ) {
    this.opts = { ...opts };
    this.img = scene.add.image(x, y, textureKey)
      .setBlendMode(opts.blend ?? Phaser.BlendModes.ADD)
      .setDepth(opts.depth ?? 1)
      .setTint(opts.color)
      .setAlpha(opts.intensity);
    this.applySize();
  }

  private applySize(): void {
    const d = this.opts.radius * 2 * this.scaleMul;
    this.img.setDisplaySize(d, d * 0.52);   // 等距压扁，贴合菱形地面
  }

  public setPosition(x: number, y: number): void {
    this.img.setPosition(x, y);
  }

  public setColor(color: number): void {
    this.img.setTint(color);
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
  // 分段径向衰减：中心强、中段柔、边缘严格 0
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
