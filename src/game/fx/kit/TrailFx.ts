/**
 * 移动残影组件（TrailFx）。
 *
 * 收纳玩家高速移动时的单层残影：每 45ms 在当前位置留一张淡色核心贴图，
 * 140ms 内淡出并收缩到 0.7 倍。改造前这段写在 `update()` 的移动分支里，
 * 用 `motionTrailTimer` 手动累加，且对象销毁依赖 tween 的 `onComplete`
 * （被打断就泄漏，靠 `EphemeralSweep` 兜底）。
 *
 * 与 `AfterimageFx` 的分工：
 *  - `AfterimageFx` 是**通用残影**：纹理/帧/尺寸全部取自传入实体，由调用方决定时机
 *    （当前唯一调用点：冲刺，沿路径铺一串本体残影）；
 *  - `TrailFx` 是**玩家常态移动**的单层淡色拖尾（写死核心贴图 + 固定节奏），
 *    冲刺期间让位给 `AfterimageFx`，避免同一条轨迹叠两层。
 *
 * 关闭纪律：是否启用由调用方按画质档决定（低质量档完全关闭），
 * 组件本身不读全局设置 —— 组件不应该知道设置从哪来。
 */

import Phaser from 'phaser';
import type { EphemeralSweep } from '../EphemeralSweep';
import { trailIntervalMs } from './specs';

export interface TrailSource {
  x: number;
  y: number;
  /** 残影绘制深度（通常为 `player.depth - 1`）。 */
  depth: number;
  /** 当前轨道色，残影跟随。 */
  tint: number;
}

export interface TrailFxConfig {
  texture?: string;
  /** 贴图显示边长（px）。 */
  size?: number;
  /** 起始不透明度。 */
  alpha?: number;
  /** 基础生成间隔（ms），会被 `trailIntervalMs` 按速度缩短。 */
  baseIntervalMs?: number;
  /** 低于该速度不产生残影。 */
  minSpeed?: number;
  /** 淡出时长（ms）。 */
  fadeMs?: number;
  /** 结束时缩放倍率。 */
  scaleTo?: number;
  /** 深度偏移（相对 source.depth）。 */
  depthOffset?: number;
  /** 墙钟兜底 TTL 余量（ms）。 */
  ttlPaddingMs?: number;
}

const DEFAULTS: Required<Omit<TrailFxConfig, 'texture'>> & { texture: string } = {
  texture: 'hydrogen-core',
  size: 78,
  alpha: 0.1,
  baseIntervalMs: 45,
  minSpeed: 80,
  fadeMs: 140,
  scaleTo: 0.7,
  depthOffset: -1,
  ttlPaddingMs: 200
};

export class TrailFx {
  private readonly config: Required<TrailFxConfig>;
  private accumulatorMs = 0;

  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly sweep: EphemeralSweep,
    private readonly now: () => number,
    config: TrailFxConfig = {}
  ) {
    this.config = { ...DEFAULTS, ...config };
  }

  /**
   * 每帧调用。`source` 为 null 或速度不足时不会生成，并清空累计计时
   * —— 冲刺结束后残影应立刻停，而不是先补一张。
   *
   * @returns 本帧是否生成了一张残影（测试/调试可断言节奏）。
   */
  public update(deltaMs: number, speed: number, source: TrailSource | null): boolean {
    if (!source) {
      this.accumulatorMs = 0;
      return false;
    }
    const interval = trailIntervalMs(this.config.baseIntervalMs, speed, this.config.minSpeed);
    if (interval <= 0) {
      this.accumulatorMs = 0;
      return false;
    }
    this.accumulatorMs += Math.max(0, deltaMs);
    if (this.accumulatorMs < interval) return false;
    this.accumulatorMs = 0;
    this.spawn(source);
    return true;
  }

  private spawn(source: TrailSource): void {
    const { texture, size, alpha, fadeMs, scaleTo, depthOffset, ttlPaddingMs } = this.config;
    const ghost = this.scene.add
      .image(source.x, source.y, texture)
      .setDisplaySize(size, size)
      .setAlpha(alpha)
      .setTint(source.tint)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(source.depth + depthOffset);
    this.sweep.add(ghost, fadeMs + ttlPaddingMs, this.now());
    this.scene.tweens.add({
      targets: ghost,
      alpha: 0,
      scale: ghost.scale * scaleTo,
      duration: fadeMs,
      onComplete: () => ghost.destroy()
    });
  }

  /** 换房/重开时调用：只清计时，已生成的残影由 sweep 自然回收。 */
  public reset(): void {
    this.accumulatorMs = 0;
  }
}
