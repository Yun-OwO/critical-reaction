import Phaser from 'phaser';

/**
 * 把 N 个圆（`Phaser.GameObjects.Arc`）合并成 2 个 `Graphics` 绘制的批量画布。
 *
 * ## 为什么需要它
 *
 * 真机（Adreno 650 / 1920×864 / high 档）逐类移除可见对象测得**每个显示对象
 * 约 0.066 ms** 的固定成本（44 个 Arc ≈ 2.9 ms），而整帧预算只有 16.7 ms：
 *
 * | 移除类别 | 对象数 | 帧间隔变化 |
 * |---|---|---|
 * | base | 102 | 19.70 ms |
 * | −Arc | 44 | 16.80 ms |
 * | −Graphics | 9 | 14.30 ms |
 * | −Image | 18 | 11.90 ms |
 * | −Rectangle/Ellipse | 10 | 11.20 ms |
 * | −Text | 20 | 10.80 ms |
 *
 * 其中 35 个 Arc 全是**玩家电子卫星**：5 个槽位 ×（electron + glow +
 * glowLayers×3 + innerHalo + outerHalo）。它们只是「一个位置 + 一个半径 +
 * 一个颜色」，却各占一个显示对象、各走一遍渲染节点、各断一次批。
 *
 * `Graphics` 是一整批几何：所有圆由**同一个**对象在**同一次**批处理里画完。
 * 对象数 35 → 2（前景/后景各一个，因为原来靠 `setDepth(7 / -4)` 区分前后）。
 *
 * ## 用法
 *
 * ```ts
 * this.arcBatch.begin();
 * this.arcBatch.draw(sat.outerHalo);
 * this.arcBatch.draw(sat.electron);
 * ```
 *
 * 被 `draw` 的 Arc **必须不在显示列表里**（用 `GameScene.dataCircle()` 创建），
 * 它只当数据容器用；位置/颜色/透明度仍由原逻辑逐帧写入，渲染由本类代劳，
 * 所以视觉与「一颗电子一个对象」完全等价。
 *
 * ## 什么该合并、什么不该（真机实测，2026-10）
 *
 * 合并**描边小圆**收益巨大：232 个轨道电子圆 + 42 个卫星圆同时在场时，
 * 「42 个对象 + 232 个对象」= 33.1 fps，「合并成 3 个 Graphics」= 65.4 fps。
 * 原因是 Phaser 的 `StrokePathWebGL` 每个描边对象**每帧**都要新建一份
 * `{x, y, width}` 折线点数组并重算描边几何，232 个对象就是 232 次。
 *
 * 但合并**填充大圆反而是负收益**：敌人/Boss 的 glow + 内外光晕（每只怪 3 个、
 * 半径 64–145 的纯填充圆）在 21 只怪（63 个圆）时，
 * 「63 个 Arc 对象」= 76.4 fps，「合并成 1 个 Graphics」= 70.3 fps。
 * 原因是 `Phaser.GameObjects.Shape` 会把 Earcut 三角化结果缓存在
 * `pathIndexes` 里（`FillPathWebGL` 直接复用），而 `Graphics.fillCircle`
 * 每帧都要重新三角化整圆（约 64 段）并重建顶点缓冲。
 * ⇒ **填充圆留在显示列表，别合并。**
 */
export class ArcBatch {
  /** 落在玩家/网格之后的圆（原来的 depth < 0）。 */
  private readonly back: Phaser.GameObjects.Graphics;
  /** 落在玩家之前的圆（原来的 depth 1..49）。 */
  private readonly front: Phaser.GameObjects.Graphics;
  /** 落在世界实体层之上的圆（原来的 depth ≥ 50，例如敌人轨道电子 120+）。 */
  private readonly world: Phaser.GameObjects.Graphics;

  public constructor(scene: Phaser.Scene, backDepth: number, frontDepth: number, worldDepth: number) {
    this.back = scene.add.graphics().setDepth(backDepth).setBlendMode(Phaser.BlendModes.ADD);
    this.front = scene.add.graphics().setDepth(frontDepth).setBlendMode(Phaser.BlendModes.ADD);
    this.world = scene.add.graphics().setDepth(worldDepth).setBlendMode(Phaser.BlendModes.ADD);
  }

  /** 开始新一帧：清掉上一帧的几何。 */
  public begin(): void {
    this.back.clear();
    this.front.clear();
  }

  /** 清掉「世界层」画布；敌人/Boss 的轨道电子每次位置写完后再往里追加。 */
  public beginWorld(): void {
    this.world.clear();
  }

  /**
   * 世界层的圆（敌人/Boss 轨道电子）。
   *
   * 与 `draw` 分开是因为这两个批次的生命周期不同：卫星在 `updateOrbitSystem`
   * 里一次性算完并画好，而轨道电子散布在敌人循环与 Boss 循环两处、逐帧追加。
   */
  public drawWorld(arc: Phaser.GameObjects.Arc): void {
    this.paint(this.world, arc);
  }

  /**
   * 按一个 Arc 当前的**数据**把它画出来：位置、半径（含缩放）、填充、描边、
   * 可见性、透明度全部照抄。`arc.depth` 决定进前景还是后景画布。
   */
  public draw(arc: Phaser.GameObjects.Arc): void {
    this.paint(arc.depth >= 50 ? this.world : arc.depth > 0 ? this.front : this.back, arc);
  }

  /** 把一个 Arc 当前的数据画到指定画布上。 */
  private paint(g: Phaser.GameObjects.Graphics, arc: Phaser.GameObjects.Arc): void {
    if (!arc.visible) return;
    const alpha = arc.alpha;
    if (alpha <= 0.008) return;
    const r = arc.displayWidth * 0.5;
    if (r <= 0.15) return;
    if (arc.isFilled) {
      g.fillStyle(arc.fillColor, Math.min(1, arc.fillAlpha * alpha));
      g.fillCircle(arc.x, arc.y, r);
    }
    if (arc.isStroked) {
      g.lineStyle(arc.lineWidth, arc.strokeColor, Math.min(1, arc.strokeAlpha * alpha));
      g.strokeCircle(arc.x, arc.y, r);
    }
  }

  public destroy(): void {
    this.back.destroy();
    this.front.destroy();
    this.world.destroy();
  }
}
