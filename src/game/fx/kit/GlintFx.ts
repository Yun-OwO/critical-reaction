/**
 * 一次性辉光组件（GlintFx）。
 *
 * 收纳「命中白闪、拾取光点、传送/爆发的一圈亮环」这类**出场即销毁**的加法混合
 * 圆片。改造前这些代码散落在 GameScene 里，每处都重复同一串：
 *
 *   const flash = this.ephemeralFx(this.add.circle(x, y, r, color, a)
 *     .setBlendMode(ADD).setDepth(6), ttl);
 *   this.tweens.add({ targets: flash, alpha: 0, scale: 1.4, duration: 110,
 *     onComplete: () => flash.destroy() });
 *
 * 三个已知坑由组件统一兜住：
 *  1. tween 被打断时 `onComplete` 不触发 → 仍登记到 `EphemeralSweep` 墙钟兜底；
 *  2. 半径不受档位约束 → 统一走 `glintSpec()` 的包围直径预算；
 *  3. 深度/混合模式各写各的 → 默认 ADD + 深度 6，调用点只传例外。
 */

import Phaser from 'phaser';
import type { EphemeralSweep } from '../EphemeralSweep';
import { glintSpec, tierDurationMs, type GlintSpec } from './specs';
import type { VisualTier } from '../../visual/visualEvent';

export interface GlintOptions extends Partial<GlintSpec> {
  /** 0..1 事件强度（影响大小与时长）。 */
  intensity?: number;
  /** 结束缩放；省略时用配方值。 */
  scaleTo?: number;
  /** 结束时的垂直漂移（px，负值向上）。 */
  rise?: number;
  /** 结束时的水平漂移（px）。 */
  driftX?: number;
  /** 缓动曲线，默认 Cubic.out。 */
  ease?: string;
}

export class GlintFx {
  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly sweep: EphemeralSweep,
    private readonly now: () => number
  ) {}

  /**
   * 在 (x, y) 播放一次辉光，返回创建的圆片（已登记兜底销毁）。
   *
   * @param tier 演出档；决定半径上限与时长。
   * @param baseRadius 期望半径（会被档位预算钳制）。
   */
  public pop(
    x: number,
    y: number,
    color: number,
    baseRadius: number,
    tier: VisualTier,
    options: GlintOptions = {}
  ): Phaser.GameObjects.Arc {
    const viewMin = Math.min(this.scene.scale.width, this.scene.scale.height) || 720;
    const spec = glintSpec(tier, baseRadius, viewMin, options.intensity ?? 1);
    const radius = options.radius ?? spec.radius;
    const alpha = options.alpha ?? spec.alpha;
    const depth = options.depth ?? spec.depth;
    const durationMs = options.durationMs ?? spec.durationMs;
    const ttlMs = options.ttlMs ?? Math.max(spec.ttlMs, durationMs + 200);
    const scaleTo = options.scaleTo ?? spec.scaleTo;

    const glint = this.scene.add
      .circle(x, y, radius, color, alpha)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(depth);
    this.sweep.add(glint, ttlMs, this.now());
    this.scene.tweens.add({
      targets: glint,
      alpha: 0,
      scale: scaleTo,
      x: options.driftX === undefined ? glint.x : glint.x + options.driftX,
      y: options.rise === undefined ? glint.y : glint.y + options.rise,
      duration: durationMs,
      ease: options.ease ?? 'Cubic.out',
      onComplete: () => glint.destroy()
    });
    return glint;
  }

  /**
   * 一圈快速扩散的描边环（不填充），用于「事件从这一点爆开」的读点。
   * 与粒子环（`FxPool.ring`）分工：这个只有一圈线，成本更低、边缘更锐。
   */
  public ring(
    x: number,
    y: number,
    fromRadius: number,
    toRadius: number,
    color: number,
    options: { durationMs?: number; alpha?: number; depth?: number; lineWidth?: number } = {}
  ): Phaser.GameObjects.Arc {
    const durationMs = options.durationMs ?? tierDurationMs('G1');
    const alpha = options.alpha ?? 0.75;
    const depth = options.depth ?? 6;
    const ring = this.scene.add
      .circle(x, y, Math.max(2, fromRadius), 0x000000, 0)
      .setStrokeStyle(options.lineWidth ?? 2, color, alpha)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(depth);
    this.sweep.add(ring, durationMs + 200, this.now());
    this.scene.tweens.add({
      targets: ring,
      radius: toRadius,
      alpha: 0,
      duration: durationMs,
      ease: 'Cubic.out',
      onComplete: () => ring.destroy()
    });
    // Arc.radius 是 getter/setter，tween 走属性写入即可；缩放会被 Phaser 当作
    // 对已按 radius 重算的几何再乘一次，所以这里只用 radius，不用 scale。
    return ring;
  }
}
