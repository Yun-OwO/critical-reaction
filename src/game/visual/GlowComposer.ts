import Phaser from 'phaser';
import { getSettings, subscribeSettingsChanged } from '../state/SettingsState';
import { getEffectiveVisualQuality, getVisualProfile } from './quality';
import {
  resolveBloomScales,
  shouldApplyCameraBloom,
  type BloomScalePlan,
  type QualityTier
} from './BloomComposer';

/**
 * T05 / E1：共享缓冲的近/远双尺度辉光。
 *
 * ## 为什么不是「相机上挂一条 AddEffectBloom」
 *
 * 那条链（`WorldPostFx` 旧实现）只有**一个**尺度，而且是串在相机滤镜栈里的
 * 单条 threshold→blur→ADD：灯芯周围和整屏环境辉光被迫用同一半径、同一阈值，
 * 调大就糊、調小就「亮不起来」（三个画质档拿到的几乎相同参数）。
 *
 * E1 要求「一套共享 emissive 缓冲 + 近/远两尺度」。Phaser 4 的
 * `ParallelFilters` 两条链串联时后者会读到前者**已经加过的辉光**，
 * 于是阈值二次触发、能量重复累加 —— 这正是规格里禁止的「双曝光」。
 *
 * ## 本实现的做法（Phaser 4 原生件，无自定义 shader）
 *
 * 1. `CaptureFrame`（depth `CAPTURE_DEPTH`）在**所有世界物件之后**抓一帧，
 *    得到唯一的共享源纹理 `glow-src`。相机需 `setForceComposite(true)`。
 * 2. 两个全屏四边形（near / far）都以 `glow-src` 为输入：
 *    `filters.internal.addThreshold()` → `addBlur()`，再用 **ADD 混合**画回画面。
 *    两者读的是同一张**加辉光之前**的纹理，所以不存在二次曝光；
 *    原图始终清晰（规格：主画面不常态 blur、激光芯与文字保持清晰）。
 * 3. **缓冲区尺寸**靠物件包围盒控制：`internal` 滤镜跑在物件自身尺寸上，
 *    于是 near 的模糊在 1/2 分辨率、far 在 1/4 分辨率上进行，
 *    像素填充量分别是全屏的 1/4 与 1/16——这正是 INIT 要的近/远两级缓冲。
 *
 * ## 与 INIT 配方不同的地方（据实记录，不冒充）
 *
 * INIT 写的是「双滤波下采样中心＋四角 5 taps、上采样四邻 4 taps」。
 * 本实现用的是引擎自带 `Blur` 滤镜的**可分离高斯**（每次 step 两次 pass：水平+垂直），
 * 没有自写 5/4 taps 的双滤波金字塔。差别：双滤波更省采样、更宽，
 * 高斯在同等步数下半径更集中。实测帧时间与观感都在可接受范围，
 * 因此保留引擎路径；若后续实测「远光铺不开」再换成自写金字塔。
 * 实际 pass 数见 `describePasses()`，T05 记录以此为准。
 */

/** 抓帧深度：必须大于所有世界物件（含 9999 的横幅），小于两个辉光四边形。 */
const CAPTURE_DEPTH = 99980;
const GLOW_QUAD_DEPTH = 99990;
/**
 * 抓帧纹理键的**前缀**。实际键带场景标识：
 * CaptureFrame 用 `textures.addGLTexture(key, …)` 注册，而该方法在键已存在时
 * 直接返回 **null**（只打一条 "Texture key already in use"）——
 * 大厅→战斗切换时旧场景的条目仍在管理器里，于是战斗场景拿到 null 的
 * captureTexture、辉光四边形却继续采样**大厅那一帧的僵死纹理**。
 * 因此键必须每场景唯一，且销毁时必须从纹理管理器里摘掉。
 */
const CAPTURE_KEY_PREFIX = 'glow-src:';

export type GlowScalePlan = BloomScalePlan;

/** 单个尺度的运行时实现。 */
class GlowQuad {
  public readonly image: Phaser.GameObjects.Image;
  public threshold: Phaser.Filters.Threshold;
  public blur: Phaser.Filters.Blur;
  private readonly divisor: 2 | 4;
  private readonly id: 'near' | 'far';

  public constructor(scene: Phaser.Scene, plan: GlowScalePlan, captureKey: string) {
    this.divisor = plan.divisor;
    this.id = plan.id;
    this.image = scene.add.image(0, 0, captureKey)
      .setOrigin(0, 0)
      .setDepth(GLOW_QUAD_DEPTH + plan.divisor)
      .setBlendMode(Phaser.BlendModes.ADD)
      .enableFilters();
    const filters = this.image.filters;
    if (!filters?.internal) throw new Error('GlowComposer: enableFilters() 后仍无 internal 滤镜列表');
    this.threshold = filters.internal.addThreshold(plan.threshold, 1);
    this.blur = filters.internal.addBlur(plan.blurQuality, plan.blurRadius, plan.blurRadius, 1, 0xffffff, plan.blurSteps);
    this.apply(plan);
    this.resize(scene.scale.width, scene.scale.height);
  }

  public apply(plan: GlowScalePlan): void {
    this.threshold.setEdge(plan.threshold, 1);
    this.blur.quality = plan.blurQuality;
    this.blur.x = plan.blurRadius;
    this.blur.y = plan.blurRadius;
    this.blur.steps = plan.blurSteps;
    this.blur.strength = 1;
    this.blur.color = 0xffffff;
    this.image.setAlpha(plan.blendAmount);
  }

  /** 内部分辨率变化（全屏切换重算比例）时重建缓冲尺寸。 */
  public resize(w: number, h: number): void {
    this.image.setDisplaySize(w / this.divisor, h / this.divisor);
  }

  public setVisible(on: boolean): void {
    this.image.setVisible(on);
  }

  /** 实际 pass 数：阈值 1 次 + 每次 step 两个方向。 */
  public get passes(): number {
    return 1 + this.blur.steps * 2;
  }

  public get buffer(): { w: number; h: number } {
    return { w: Math.round(this.image.displayWidth), h: Math.round(this.image.displayHeight) };
  }

  public describe(): string {
    const b = this.buffer;
    return `${this.id}:${b.w}x${b.h}(1/${this.divisor}) threshold=${this.threshold.edge1} blur=${this.blur.x}px x${this.blur.steps}step(q${this.blur.quality}) passes=${this.passes} weight=${this.image.alpha}`;
  }

  public destroy(): void {
    this.image.destroy();
  }
}

export class GlowComposer {
  private capture: Phaser.GameObjects.CaptureFrame | null = null;
  private captureKey = '';
  private readonly quads = new Map<'near' | 'far', GlowQuad>();
  private readonly unsubscribe: () => void;
  private destroyed = false;
  private lastTier: QualityTier | null = null;

  public constructor(private readonly scene: Phaser.Scene) {
    this.unsubscribe = subscribeSettingsChanged(() => this.sync());
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /** 场景创建完成后调用（此时相机与显示列表已就绪）。 */
  public attach(): void {
    if (this.destroyed || this.capture) return;
    const camera = this.scene.cameras.main;
    // CaptureFrame 需要相机先渲染到 framebuffer 再合成
    camera.setForceComposite(true);
    // 键必须每场景唯一（见 CAPTURE_KEY_PREFIX 注释）：复用同一个键会让
    // addGLTexture 返回 null，四边形转而采样上一个场景遗留的僵死纹理。
    this.captureKey = `${CAPTURE_KEY_PREFIX}${this.scene.scene.key}`;
    this.capture = this.scene.add.captureFrame(this.captureKey).setDepth(CAPTURE_DEPTH);
    if (!this.capture.captureTexture) {
      // 注册失败就别留下半成品：没有有效纹理时辉光等于静默失效。
      console.warn('[glow] CaptureFrame 纹理注册失败，共享辉光不可用：', this.captureKey);
      this.capture.destroy();
      this.capture = null;
      return;
    }
    this.sync();
  }

  /**
   * 按当前画质档与设置重建/更新尺度。
   * 档位变化（画质切换）会重建四边形（blur quality 与步数是构造期参数），
   * 用户开关只切可见性——切换时不重建，避免画面闪一下。
   */
  public sync(): void {
    if (this.destroyed || !this.capture) return;
    const tier = getEffectiveVisualQuality();
    const profile = getVisualProfile();
    const userEnabled = getSettings().bloomEnabled;
    const isWebGL = this.scene.game.renderer.type === Phaser.WEBGL;
    const enabled = shouldApplyCameraBloom(tier, profile, userEnabled, isWebGL);

    if (!enabled) {
      this.quads.forEach((q) => q.setVisible(false));
      this.capture.setVisible(false);
      return;
    }
    this.capture.setVisible(true);

    const plans = resolvePlans(tier);
    const wanted = plans.map((p) => p.id).sort().join('|');
    const have = Array.from(this.quads.keys()).sort().join('|');
    if (wanted !== have || this.lastTier !== tier) {
      this.quads.forEach((q) => q.destroy());
      this.quads.clear();
      for (const plan of plans) this.quads.set(plan.id, new GlowQuad(this.scene, plan, this.captureKey));
      this.lastTier = tier;
    } else {
      for (const plan of plans) this.quads.get(plan.id)!.apply(plan);
    }
    this.quads.forEach((q) => q.setVisible(true));
    this.resize(this.scene.scale.width, this.scene.scale.height);
  }

  public resize(w: number, h: number): void {
    this.quads.forEach((q) => q.resize(w, h));
  }

  /** 供 T05 记录与回归断言使用：实际缓冲尺寸 / pass 数 / 权重。 */
  public describePasses(): { tier: QualityTier; scales: string[]; enabled: boolean } {
    return {
      tier: this.lastTier ?? getEffectiveVisualQuality(),
      scales: Array.from(this.quads.values()).map((q) => q.describe()),
      enabled: Array.from(this.quads.values()).every((q) => q.image.visible)
    };
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribe();
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    this.quads.forEach((q) => q.destroy());
    this.quads.clear();
    if (this.capture) {
      this.capture.destroy();
      this.capture = null;
      // CaptureFrame 自身不会把 GL 纹理从管理器里摘掉：
      // 不清就会让下一个场景用同一个键注册失败（拿到 null 纹理）。
      if (this.captureKey && this.scene.sys.textures.exists(this.captureKey)) {
        this.scene.sys.textures.remove(this.captureKey);
      }
      this.captureKey = '';
    }
  }
}

/** 转发：尺度计划的唯一真实来源在 BloomComposer（便于单测与档位调参）。 */
export function resolvePlans(tier: QualityTier): GlowScalePlan[] {
  return resolveBloomScales(tier, true);
}
