/**
 * 飞行粒子组件（FlyFx）。
 *
 * 负责「从 A 点飞向 B 点」的一次性光点：电子转移、吸收、注入、掉落物吸附。
 * 改造前是 `spawnElectronFlow()` 里的一段循环——每个粒子建一个 circle、
 * 各自 `tweens.add({ delay, duration, onComplete: destroy })`，且 TTL 要靠
 * 手算 `260 + index * 45 + 200`。
 *
 * 组件把三件事固定下来：
 *  - 时间表由 `flySchedule()` 纯函数生成（延迟/时长可断言）；
 *  - 每个粒子的兜底 TTL = 延迟 + 时长 + 余量，不再漏算；
 *  - 轨迹用二次贝塞尔（可选弯曲量），直线飞行读起来太"机械"。
 */

import Phaser from 'phaser';
import type { EphemeralSweep } from '../EphemeralSweep';
import { flySchedule } from './specs';

export interface FlyPoint {
  x: number;
  y: number;
}

export interface FlyOptions {
  /** 粒子数，默认 6。 */
  count?: number;
  /** 颜色，默认青色（电子）。 */
  color?: number;
  /** 单颗半径，默认 4。 */
  radius?: number;
  /** 单颗起始不透明度，默认 0.95。 */
  alpha?: number;
  /** 到达终点时的缩放，默认 0.4（读作「被吸收」）；1 = 不收缩。 */
  endScale?: number;
  /** 单颗飞行时长（ms），默认 260。 */
  durationMs?: number;
  /** 相邻粒子的发射间隔（ms），默认 45。 */
  staggerMs?: number;
  /** 轨迹弯曲量（px，正负决定弯向）；0 = 直线。 */
  curve?: number;
  /** 起点散布半径（px），默认 14。 */
  spread?: number;
  /** 渲染深度，默认 6。 */
  depth?: number;
  /** 是否在到达点补一个小闪光。 */
  flashAtEnd?: boolean;
  /** 缓动，默认 Cubic.in（先慢后快，像被吸过去）。 */
  ease?: string;
}

export class FlyFx {
  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly sweep: EphemeralSweep,
    private readonly now: () => number,
    private readonly rng: { between(min: number, max: number): number }
  ) {}

  /** 从 `from` 向 `to` 发射一簇光点。 */
  public stream(from: FlyPoint, to: FlyPoint, options: FlyOptions = {}): void {
    const count = Math.max(0, Math.floor(options.count ?? 6));
    if (count === 0) return;
    const schedule = flySchedule(count, options.durationMs ?? 260, options.staggerMs ?? 45);
    const spread = options.spread ?? 14;
    const radius = options.radius ?? 4;
    const color = options.color ?? 0x67e8f9;
    const alpha = options.alpha ?? 0.95;
    const endScale = options.endScale ?? 0.4;
    const depth = options.depth ?? 6;
    const curve = options.curve ?? 0;
    const ease = options.ease ?? 'Cubic.in';
    for (let index = 0; index < count; index += 1) {
      const step = schedule[index];
      const startX = from.x + this.rng.between(-spread, spread);
      const startY = from.y + this.rng.between(-spread, spread);
      const particle = this.scene.add
        .circle(startX, startY, radius, color, alpha)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(depth);
      this.sweep.add(particle, step.delayMs + step.durationMs + 220, this.now());
      // 二次贝塞尔：控制点取中点法线方向偏移，避开起点/终点重叠时的退化。
      const midX = (startX + to.x) / 2;
      const midY = (startY + to.y) / 2;
      const curvePath = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(startX, startY),
        new Phaser.Math.Vector2(midX + curve, midY - curve),
        new Phaser.Math.Vector2(to.x, to.y)
      );
      const progress = { t: 0 };
      this.scene.tweens.add({
        targets: progress,
        t: 1,
        delay: step.delayMs,
        duration: step.durationMs,
        ease,
        onUpdate: () => {
          const point = curvePath.getPoint(progress.t);
          particle.setPosition(point.x, point.y);
          // 接近终点时收小，读作「被吸收」而不是「撞上去」。
          particle.setScale(1 + (endScale - 1) * progress.t);
        },
        onComplete: () => {
          if (options.flashAtEnd) this.flash(to.x, to.y, color, depth);
          particle.destroy();
        }
      });
    }
  }

  /** 在终点补一个极小的收束闪光（不单独占用档位预算）。 */
  private flash(x: number, y: number, color: number, depth: number): void {
    const dot = this.scene.add
      .circle(x, y, 5, color, 0.85)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(depth + 1);
    this.sweep.add(dot, 180 + 200, this.now());
    this.scene.tweens.add({
      targets: dot,
      alpha: 0,
      scale: 2.1,
      duration: 180,
      ease: 'Cubic.out',
      onComplete: () => dot.destroy()
    });
  }
}
