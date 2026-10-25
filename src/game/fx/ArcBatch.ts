import Phaser from 'phaser';
import { ShapeBatch } from './ShapeBatch';

/**
 * 把 N 个圆（`Phaser.GameObjects.Arc`）合并成批量画布。
 *
 * ## 渲染后端演进
 *
 * - v1（诞生时）：3 个 `Graphics`（back/front/world），每帧 clear + 重描——
 *   真机实测合并描边小圆 +16~32fps，是第一代形状批处理；
 * - v2（渲染重构 B2-1，2026-10-25）：后端换成 `ShapeBatch`（SDF 实例层，
 *   一次 drawArraysInstanced 画完整帧的圆盘/圆环）。公开 API 一字未动，
 *   调用方（updateOrbitSystem/updateOrbitVisual/护盾弧）无感。
 *   收益：Graphics ≈0.28ms/对象的重三角化成本 → GPU 层 ≈0.02ms/draw
 *   （真机 spike 数据见 B2-instanced研究-01 §一）。
 *
 * ## 用法（不变）
 *
 * ```ts
 * this.arcBatch.begin();          // 帧内清空前景/后景
 * this.arcBatch.draw(sat.outerHalo);
 * this.arcBatch.beginWorld();     // update() 顶部清空世界画布（见轨道修复）
 * this.arcBatch.drawWorld(arc);
 * ```
 *
 * 被 `draw` 的 Arc **必须不在显示列表里**（用 `GameScene.dataCircle()` 创建），
 * 它只当数据容器用；位置/颜色/透明度仍由原逻辑逐帧写入。
 *
 * ## 什么该合并、什么不该（真机实测，2026-10，结论仍然成立）
 *
 * 合并**描边小圆**收益巨大（232 个轨道电子圆从 33fps → 65fps）。
 * 合并**填充大圆是负收益**——那是 Shape 对象（Earcut 三角化缓存）对
 * Graphics（每帧重三角化）的对比；ShapeBatch 时代填充圆同样走 SDF quad，
 * 不再受该限制，但发光大圆已迁 WorldLayer 成员位，与此无关。
 */
export class ArcBatch {
  /** 落在玩家/网格之后的圆（原来的 depth < 0）。 */
  private readonly back: ShapeBatch;
  /** 落在玩家之前的圆（原来的 depth 1..49）。 */
  private readonly front: ShapeBatch;
  /** 落在世界实体层之上的圆（敌人/Boss 轨道电子，原 depth ≥ 50）。 */
  private readonly world: ShapeBatch;

  public constructor(scene: Phaser.Scene, backDepth: number, frontDepth: number, worldDepth: number) {
    // 三条画布全是 ADD（与 v1 的 Graphics 混合一致）
    this.back = new ShapeBatch(scene, 128, Phaser.BlendModes.ADD, backDepth);
    this.front = new ShapeBatch(scene, 128, Phaser.BlendModes.ADD, frontDepth);
    this.world = new ShapeBatch(scene, 320, Phaser.BlendModes.ADD, worldDepth);
  }

  /** 开始新一帧：清掉上一帧的几何（前景/后景画布）。 */
  public begin(): void {
    this.back.begin();
    this.front.begin();
  }

  /** 清空「世界层」画布；必须在任何 drawWorld 之前（update() 顶部，见轨道修复）。 */
  public beginWorld(): void {
    this.world.begin();
  }

  /** 世界层的圆（敌人/Boss 轨道电子）。 */
  public drawWorld(arc: Phaser.GameObjects.Arc): void {
    this.paint(this.world, arc);
  }

  /** 按一个 Arc 当前的**数据**把它画出来：`arc.depth` 决定进前景还是后景画布。 */
  public draw(arc: Phaser.GameObjects.Arc): void {
    this.paint(arc.depth >= 50 ? this.world : arc.depth > 0 ? this.front : this.back, arc);
  }

  /** 把一个 Arc 当前的数据转成 SDF 形状（填充圆盘 + 描边圆环各一次成员写）。 */
  private paint(batch: ShapeBatch, arc: Phaser.GameObjects.Arc): void {
    if (!arc.visible) return;
    const alpha = arc.alpha;
    if (alpha <= 0.008) return;
    const r = arc.displayWidth * 0.5;
    if (r <= 0.15) return;
    if (arc.isFilled) {
      batch.disc(arc.x, arc.y, r, arc.fillColor, Math.min(1, arc.fillAlpha * alpha));
    }
    if (arc.isStroked) {
      batch.ring(arc.x, arc.y, r, arc.lineWidth, arc.strokeColor, Math.min(1, arc.strokeAlpha * alpha));
    }
  }

  public destroy(): void {
    this.back.destroy();
    this.front.destroy();
    this.world.destroy();
  }
}
