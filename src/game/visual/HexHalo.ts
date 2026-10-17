/**
 * 六边形光晕（Hades 光影母题 · 光影方案改版第 1 步）
 *
 * ## 为什么是六边形
 *
 * Hades 的光源周围有一圈**动画六边形光环**，Supergiant 的美术分析明确指出
 * 这是「刻意的人工化母题，读作『这是画出来的，不是渲染出来的』」。
 * 它的作用不是模拟真实光照，而是给光源一个**可识别的、有序的**视觉锚点。
 *
 * 选六边形而不是正圆还有一层原因：它与本项目 R01「封闭几何 / 棱角分明 + 正圆」
 * 同向——正圆用于柔和内核（光晕），棱角用于外圈（结构），
 * 两者叠加正好覆盖规格里「正圆 + 棱角分明」的双重要求。
 *
 * ## 为什么不用真实算法
 *
 * 本文件**不计算任何光照**。它做的是：几何 + 加法混合 + 呼吸动画。
 * 成本是几个 Graphics 对象的顶点，不随分辨率或物体数量增长。
 * 见 `docs/升级实施记录/光影方案改版.md`。
 */
import Phaser from 'phaser';

/** 六边形光晕的分层参数。 */
export interface HaloLayer {
  /** 半径（像素） */
  radius: number;
  /** 线宽（像素），0 表示实心面 */
  stroke: number;
  /** 基础透明度 */
  alpha: number;
  /** 颜色 */
  color: number;
  /** 混合模式 */
  blend: Phaser.BlendModes;
}

/** 光晕外观配置。 */
export interface HexHaloOptions {
  /** 六边形边数（默认 6；保留参数以便做变体） */
  sides?: number;
  /** 从内到外的分层 */
  layers: HaloLayer[];
  /** 呼吸周期（毫秒）；0 表示不呼吸 */
  breatheMs?: number;
  /** 旋转周期（毫秒）；0 表示不旋转 */
  spinMs?: number;
  /** 六边形「平顶」朝向偏移（弧度），让棱角朝向更贴合等距地面 */
  rotationOffset?: number;
}

/** 默认外观：柔和内核 + 棱角外圈（供 Boss 等其他实体用，亮度已含 +50% 配平）。 */
export const DEFAULT_HEX_HALO: HexHaloOptions = {
  sides: 6,
  breatheMs: 2400,
  spinMs: 18000,
  rotationOffset: Math.PI / 6,
  layers: [
    // 内核：正圆，柔和底光（承担 R01 的「正圆」）
    { radius: 34, stroke: 0, alpha: 0.1, color: 0xffffff, blend: Phaser.BlendModes.ADD },
    // 中环：六边形细描边
    { radius: 58, stroke: 2, alpha: 0.22, color: 0x67e8f9, blend: Phaser.BlendModes.ADD },
    // 外环：六边形粗描边，更暗，交代结构
    { radius: 84, stroke: 3, alpha: 0.12, color: 0x0e7490, blend: Phaser.BlendModes.ADD }
  ]
};

/** 玩家专属光晕：基础外观整体 ×0.5（用户指令：玩家发光减弱 50%）。 */
export const DEFAULT_PLAYER_HEX_HALO: HexHaloOptions = {
  ...DEFAULT_HEX_HALO,
  layers: DEFAULT_HEX_HALO.layers.map(l => ({ ...l, alpha: l.alpha * 0.5 }))
};

/**
 * 单个六边形光晕。
 *
 * 用 `Graphics` 每帧重画而不是预生成贴图：
 * 六边形只有 6 个顶点，重画成本可忽略，却避免了呼吸/旋转时的额外素材。
 */
export class HexHalo {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly opts: HexHaloOptions;
  private readonly origin: { x: number; y: number };
  private elapsed = 0;
  private color: number | null = null;

  public constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    opts: HexHaloOptions = DEFAULT_HEX_HALO
  ) {
    this.opts = opts;
    this.origin = { x, y };
    this.gfx = scene.add.graphics().setDepth(95).setBlendMode(Phaser.BlendModes.ADD);
    this.redraw();
  }

  /** 当前中心。 */
  public get position(): { x: number; y: number } {
    return { ...this.origin };
  }

  /** 移动光晕（跟随光源）。 */
  public setPosition(x: number, y: number): void {
    this.origin.x = x;
    this.origin.y = y;
  }

  /** 整体透明度倍率（受游戏内光照开关控制）。 */
  public setAlphaScale(scale: number): void {
    this.alphaScale = Math.max(0, Math.min(1, scale));
  }

  public setColor(color: number): void {
    this.color = color;
  }

  private alphaScale = 1;

  /** 推进动画并重绘。 */
  public update(delta: number): void {
    this.elapsed += delta;
    this.redraw();
  }

  private redraw(): void {
    const g = this.gfx;
    g.clear();

    const sides = this.opts.sides ?? 6;
    const breatheMs = this.opts.breatheMs ?? 0;
    const spinMs = this.opts.spinMs ?? 0;

    // 呼吸：0.88 ~ 1.12 之间的缓动，避免线性呼吸的机械感
    let breathe = 1;
    if (breatheMs > 0) {
      const t = (Math.sin((this.elapsed / breatheMs) * Math.PI * 2) + 1) / 2;
      breathe = 0.88 + t * 0.24;
    }
    // 旋转：极慢，读作「缓慢巡游」而不是「在转」
    let spin = 0;
    if (spinMs > 0) {
      spin = ((this.elapsed / spinMs) * Math.PI * 2) % (Math.PI * 2);
    }
    const baseRot = (this.opts.rotationOffset ?? 0) + spin;

    for (const layer of this.opts.layers) {
      const r = layer.radius * breathe;
      const a = layer.alpha * this.alphaScale;
      if (a <= 0.002) continue;
      const color = layer.color === 0xffffff ? layer.color : (this.color ?? layer.color);
      g.fillStyle(color, a);
      if (layer.stroke <= 0) {
        g.fillCircle(this.origin.x, this.origin.y, r);
      } else {
        this.path(g, this.origin.x, this.origin.y, r, sides, baseRot);
        g.lineStyle(layer.stroke, color, a);
        g.strokePath();
      }
    }
  }

  /** 闭合正多边形路径。 */
  private path(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    sides: number,
    rot: number
  ): void {
    g.beginPath();
    for (let i = 0; i < sides; i += 1) {
      const ang = rot + (i / sides) * Math.PI * 2;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  }

  public destroy(): void {
    this.gfx.destroy();
  }
}
