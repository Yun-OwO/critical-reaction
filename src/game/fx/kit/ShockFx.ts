/**
 * 空爆/冲击波组件（ShockFx）。
 *
 * 需求原文（用户 m01892）：「第二段冲刺时触发一个有力的"空爆"效果，注意要做出力量感
 * 而不是简单的空爆气环。」
 *
 * 为什么不能只画一圈气环：一圈细描边环读起来是「空气在动」，没有质量。真实的冲击感来自
 * **时相 + 层次**，本组件按这四层叠：
 *
 *   1. **预压**（内收 + 变暗）：爆开之前先把空气「吸」进来 —— 没有蓄势就没有爆发；
 *   2. **爆开**：白热核心（快、短、Expo.out 硬出） + 有厚度的压力面（填充盘，不是细线）
 *      + 走在压力面前面一点的亮边环；
 *   3. **余波**：延迟 60ms 的第二圈更细更慢（能量已经泄掉）；
 *   4. **碎屑与尘埃**：定向碎片锥（沿冲刺方向甩出去）+ 全向碎屑 + 慢速上升的尘埃。
 *      火花负责「快」，尘埃负责「重」—— 只有火花会读成一团光雾。
 *
 * 其余「力量感」由调用方补齐（屏幕震动 / 推近 / 极短世界慢放 / 玩家形变），
 * 那些属于镜头与玩法节奏，不属于形状库：
 *   - `cinematic.shake()` / `cinematic.punchZoom()`
 *   - `timeWarp.burst({ includePlayer: false })` —— 世界让路，但玩家不减速
 *   - `playPlayerSquash()`
 */

import type Phaser from 'phaser';
import type { VisualTier } from '../../visual/visualEvent';
import type { GlintFx } from './GlintFx';
import type { ParticleFx } from './ParticleFx';


export interface BlastOptions {
  /** 冲击半径（px）—— 压力面与外环的扩张目标。默认 190。 */
  radius?: number;
  /** 冲击主色（压力面 / 环 / 尘埃）。默认 0x67e8f9（电子青）。 */
  color?: number;
  /** 碎片色（与主色拉开对比，避免整团同色糊在一起）。默认 0xfde047。 */
  debrisColor?: number;
  /** 白热核心色。默认 0xffffff。 */
  coreColor?: number;
  /** 0..1 事件强度（影响尺寸与碎屑数量）。 */
  intensity?: number;
  /** 演出档位，默认 G2（中大型事件）。 */
  tier?: VisualTier;
  /** 深度基准（环/核心会在此基础上 +1）。默认 7。 */
  depth?: number;
  /** 爆风主方向（碎片锥朝向）。省略时朝上。 */
  direction?: { x: number; y: number };
  /** 碎片基数，默认 22。 */
  debris?: number;
  /** 尘埃基数，默认 10。 */
  dust?: number;
  /** 预压时长（ms），默认 55。 */
  delayMs?: number;
}

export class ShockFx {
  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly glint: GlintFx,
    private readonly particles: ParticleFx
  ) {}

  /**
   * 在 (x, y) 引爆一次空爆。同步完成预压，爆开的部分延后 `delayMs` 播放。
   */
  public blast(x: number, y: number, options: BlastOptions = {}): void {
    const tier = options.tier ?? 'G2';
    const radius = options.radius ?? 190;
    const color = options.color ?? 0x67e8f9;
    const debrisColor = options.debrisColor ?? 0xfde047;
    const coreColor = options.coreColor ?? 0xffffff;
    const depth = options.depth ?? 7;
    const dir = options.direction ?? { x: 0, y: -1 };
    const angle = Math.atan2(dir.y, dir.x);
    const intensity = options.intensity ?? 1;
    // 数量缩放以 intensity=1 为基准（×1）：低强度减少碎屑，强事件不悄悄翻倍 ——
    // 参数表里的「基数」必须就是常态下真实发出的数量，否则调参全是猜。
    const strength = 0.7 + 0.3 * Math.max(0, Math.min(1, intensity));
    const debris = Math.max(4, Math.round((options.debris ?? 22) * strength));
    const dust = Math.max(3, Math.round((options.dust ?? 10) * strength));
    const delayMs = Math.max(0, options.delayMs ?? 55);

    // 1) 预压：向内收、同时变暗 —— 「吸一口气」的蓄势
    this.glint.pop(x, y, color, radius * 0.6, tier, {
      alpha: 0.26,
      durationMs: delayMs,
      scaleTo: 0.34,
      ease: 'Cubic.in',
      depth: depth - 1,
      ttlMs: delayMs + 220
    });

    // 2) 爆开（延后到预压结束）
    this.scene.time.delayedCall(delayMs, () => {
      // 白热核心：最快的出，最亮的瞬间
      this.glint.pop(x, y, coreColor, radius * 0.5, tier, {
        alpha: 0.95,
        durationMs: 70,
        scaleTo: 1.9,
        ease: 'Expo.out',
        depth: depth + 1
      });
      // 压力面：有厚度的填充盘（这是与「气环」最大的区别）
      this.glint.pop(x, y, color, radius * 0.34, tier, {
        alpha: 0.5,
        durationMs: 190,
        scaleTo: 3.9,
        ease: 'Expo.out',
        depth
      });
      // 亮边：厚一档的描边环，走在压力面前面一点
      this.glint.ring(x, y, radius * 0.28, radius * 1.22, color, {
        durationMs: 165,
        alpha: 0.9,
        lineWidth: 4,
        depth: depth + 1
      });
      // 3) 余波：更细、更慢、更淡
      this.scene.time.delayedCall(60, () => {
        this.glint.ring(x, y, radius * 0.5, radius * 1.7, color, {
          durationMs: 220,
          alpha: 0.38,
          lineWidth: 2,
          depth
        });
      });
      // 4) 碎屑：先沿冲刺方向甩一锥（方向感），再补一圈全向（体积感）
      this.particles.debrisCone(x, y, angle, 0.5, debris, debrisColor, {
        size: Math.round(radius * 0.38),
        speed: 3.4,
        life: 0.42
      });
      this.particles.shatter(x, y, color, Math.round(debris * 0.6), {
        size: radius * 0.7,
        speed: 3.2,
        life: 0.4
      });
      // 尘埃：慢、轻、寿命长 —— 反过来给爆发「重量」
      this.particles.dust(x, y, dust, color, {
        size: radius * 0.8
      });
    });
  }
}
