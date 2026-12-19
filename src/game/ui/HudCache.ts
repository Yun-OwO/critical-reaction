import Phaser from 'phaser';

/**
 * HUD 缓存纹理（渲染重构方案-01 M2 / A3）。
 *
 * ## 为什么需要它
 *
 * 真机（Adreno 650）实测每个可见显示对象约 0.09–0.10 ms，UIScene 常驻 33 个
 * 对象 ≈ 3 ms——而 HUD 的血条/温度计/读数全部是**事件驱动**的（数值变化才需要
 * 重画），却被每帧提交。本类把静态 HUD 部件收进一张 `DynamicTexture`：
 * 内容仅在**脏**时重画，显示层只保留 **1 个 Image**（33 → ~10 对象）。
 *
 * ## 与 WorldLayer 的分工
 *
 * WorldLayer 管**世界实体**（敌人/掉落物，逐帧动）；本类管 **HUD 面板**
 * （事件驱动）。两者共用同一套「成员不进主渲染通道、由单对象呈现」的思想，
 * 但实现不同：HUD 部件是真 GameObject（Text/BitmapText/Rectangle），只是被
 * 移出显示列表、`dt.draw` 盖章进纹理。
 *
 * ## 脏标记：签名比对，而不是在每个写点手动 markDirty
 *
 * HUD 的全部内容由 `gameState` 驱动（refresh() 每帧读它写部件）。与其在
 * 15+ 个写点各插一行 markDirty（漏一处 = 画面停留旧值），不如每帧拼一个
 * **签名**（把驱动值全部序列化，连续值按显示粒度量化）——签名变了才重画。
 * 温度按 0.5° 量化（= tempFill.scaleY 的实际更新粒度）、冲刺冷却按 0.1s
 * （= 文本显示粒度），其余是离散值。典型帧：签名不变，零重画。
 *
 * ## 必须留在缓存外的（加进缓存会坏）
 *
 *  - **逐帧动画件**：温度状态标签（≥80° 逐帧 alpha 脉冲）、事件横幅 /
 *    电子增量 / 武器提示（tween 动画，出现率低且短暂）；
 *  - **逐帧重画件**：屏幕外指示器 Graphics；
 *  - **交互件**：触控按钮（需要 hit area）；
 *  - **独立呈现件**：渐晕（自身是预烘焙贴图 + 逐帧 alpha）、电子核心
 *    （轨道逐帧自转）、开发者叠层。
 *
 * ## 引擎事实（勘定过，不能违反）
 *
 *  - `dt.draw(obj)` 直调 `renderWebGLStep`，**不检查 visible**——隐藏语义由
 *    本类重画时自己跳过（Container 子项除外：容器渲染走 `willRender`）；
 *  - 对象按自身 x/y/origin/rotation/scale 落进纹理，UIScene 相机在原点，
 *    与屏幕坐标 1:1；
 *  - 移出显示列表的对象**不会**随场景重启自动销毁——SHUTDOWN 里手动销毁。
 */

/** 缓存成员的最小形状：任何有 visible 标志的显示对象。 */
type Cacheable = Phaser.GameObjects.GameObject & { visible: boolean };

/** 签名的输入：全部来自 gameState 与 Boss 现场（见 buildHudSignature）。 */
export interface HudSignatureInput {
  charge: number;
  chargeCapacity: number;
  shieldCharge: number;
  valence: number;
  maxValence: number;
  freeElectrons: number;
  maxFreeElectrons: number;
  mode: string;
  coupons: number;
  temperature: number;
  samples: number;
  bagCapacity: number;
  carriedGearCount: number;
  reactionLayers: number;
  /** 当前楼层/房间读数（与顶部定位芯片一致）。 */
  location: string;
  /** 波次读数（'' = 非波次房间）；与定位芯片同一行。 */
  wave: string;
  /** 祝福芯片键（id:level 连接串；空串 = 无芯片）。 */
  boonChipKey: string;
  /** Boss 现场签名（无 Boss 传空串）。 */
  bossSig: string;
}

/**
 * 把驱动 HUD 的值序列化成一个签名串。**纯函数**（node 可测）：
 * 量化粒度与显示粒度一致——签名变 ⇔ 画面内容必变；签名不变 ⇔ 画面必相同。
 */
export function buildHudSignature(s: HudSignatureInput): string {
  return [
    // 电荷/护盾按 0.1 粒度量化（= HUD 一位小数显示粒度）
    Math.max(0, Math.round(s.charge * 10)),
    s.chargeCapacity,
    Math.max(0, Math.round(s.shieldCharge * 10)),
    s.valence,
    s.maxValence,
    s.freeElectrons,
    s.maxFreeElectrons,
    s.mode,
    s.coupons,
    // 温度 0.5° 粒度 = tempFill.scaleY 的实际更新粒度（roundedRatio 1/200）
    Math.round(s.temperature * 2),
    s.samples,
    s.bagCapacity,
    s.carriedGearCount,
    s.reactionLayers,
    // 定位/波次是低频变化的离散读数，直接进签名
    s.location,
    s.wave,
    s.boonChipKey,
    s.bossSig
  ].join('|');
}

export class HudCache {
  private readonly scene: Phaser.Scene;
  private readonly texture: Phaser.Textures.DynamicTexture;
  /** 缓存的唯一呈现对象：一张整屏 Image。 */
  private readonly image: Phaser.GameObjects.Image;
  private readonly members: Cacheable[] = [];
  private dirty = true;
  private destroyed = false;
  private readonly onFlush = (): void => this.flush();
  private readonly onDestroy = (): void => this.destroy();

  public constructor(scene: Phaser.Scene, key: string, width: number, height: number, depth: number) {
    this.scene = scene;
    // 场景重启会重跑 create：清掉上一轮的同名纹理（SHUTDOWN 正常情况下已销毁，
    // 这里兜底 restart 竞态，避免 addDynamicTexture 抛 key 冲突）
    if (scene.textures.exists(key)) scene.textures.remove(key);
    // addDynamicTexture 只在 key 冲突时返回 null——上面刚 remove 过，理论不可达；
    // 仍留非空断言，让「纹理没建出来」在构造期就炸而不是静默黑屏
    this.texture = scene.textures.addDynamicTexture(key, Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)))!;
    this.image = scene.add.image(0, 0, key).setOrigin(0, 0).setDepth(depth);
    scene.events.on(Phaser.Scenes.Events.PRE_RENDER, this.onFlush);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onDestroy);
  }

  /**
   * 登记一个部件进缓存：移出显示列表（主渲染通道不再遍历它），
   * 之后只由本缓存的单张 Image 呈现。返回原对象方便链式调用。
   */
  public add<T extends Cacheable>(obj: T): T {
    this.members.push(obj);
    this.scene.children.remove(obj);
    this.dirty = true;
    return obj;
  }

  public markDirty(): void {
    this.dirty = true;
  }

  /** PRE_RENDER 挂钩：脏了才重画（clear + 逐成员盖章，跳过隐藏成员）。 */
  public flush(): void {
    if (!this.dirty || this.destroyed) return;
    this.dirty = false;
    this.texture.clear();
    for (const m of this.members) {
      // dt.draw 不检查 visible：隐藏语义（如 Boss 未出场）在这里显式跳过
      if (m.visible) this.texture.draw(m);
    }
    // **必须显式 render()**：Phaser 4 的 dt.draw 只是排队命令（commandBuffer），
    // 文档明说「You must do this in order to see anything drawn to it」。
    // 漏掉它 = 命令无限堆积（真机实测单局 1.5 万条），纹理内容停留在
    // 渲染器偶发部分执行的结果上——表现为 HUD 大面积消失/内容陈旧
    //（2026-10-25 用户上报，commandBuffer 永不排空是铁证）。
    this.texture.render();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.scene.events.off(Phaser.Scenes.Events.PRE_RENDER, this.onFlush);
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.onDestroy);
    this.texture.destroy();
    this.image.destroy();
    // 移出显示列表的成员不会随场景销毁——必须手动销毁
    for (const m of this.members) m.destroy();
    this.members.length = 0;
  }
}
