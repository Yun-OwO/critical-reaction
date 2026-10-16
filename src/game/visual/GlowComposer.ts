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
 * ## 结构：抓帧在主场景，合成在独立场景
 *
 * 1. 主场景（GameScene / LobbyScene）末尾放一个 `CaptureFrame`，抓一帧得到
 *    **唯一共享源** `glow-src:<场景>`。相机需 `setForceComposite(true)`，
 *    否则引擎直接拒绝从主画布抓帧（只打一条 warning）。
 * 2. 辉光四边形放在**独立的 GlowScene**（相机在主场景之上、UIScene 之下），
 *    各自读同一张 `glow-src` → threshold → Blur → ADD 合成。
 *
 * ## 为什么必须分到两个场景（实测踩到的坑）
 *
 * 先把四边形和 CaptureFrame 放在同一个相机里、靠 depth 排序，结果是
 * **抓帧之后的所有绘制都会丢失或被压暗**：在 (1920×864) 世界正中放一个
 * 纯白 200×90 的测试方块——CaptureFrame 启用时该像素是 (120,122,128)，
 * 把抓帧物件隐藏后是 (198,199,202)，销毁后才是 (255,255,255)。
 * 也就是说 CaptureFrame 的 `drawingContext.use()/release()` 打断了同一
 * 相机后续绘制的 framebuffer 绑定（Phaser 4.2.1 行为）。
 *
 * 而四边形必须排在 CaptureFrame **之后**才有意义（要先有源才能采样），
 * 两者无法在同一相机里共存。放到独立场景后：主相机只多一次抓帧，
 * 合成由另一个相机的 pass 完成，互不干扰；而 UIScene 仍在其之上，
 * 满足「文字与激光芯保持清晰」。
 *
 * ## 缓冲尺寸
 *
 * `internal` 滤镜跑在物件自身的包围盒上，所以「缓冲多大」由物件尺寸决定：
 * near 的模糊在 1/2 分辨率进行、far 在 1/4，像素填充量分别是全屏的 1/4 与 1/16。
 *
 * ## 与 INIT 配方不同的地方（据实记录，不冒充）
 *
 * INIT 写的是「双滤波下采样中心＋四角 5 taps、上采样四邻 4 taps」。
 * 本实现用引擎自带 `Blur` 的**可分离高斯**（每 step 两次 pass：水平+垂直），
 * 没有自写 5/4 taps 的金字塔。差别：双滤波更省采样、更宽，高斯在同等步数下
 * 半径更集中。实际 pass 数见 `describePasses()`。
 */

/** 抓帧纹理键前缀；实际键带场景名（见 CAPTURE_KEY_PREFIX 说明）。 */
const CAPTURE_KEY_PREFIX = 'glow-src:';
/** 合成场景键：必须在主场景之上、UIScene 之下。 */
export const GLOW_SCENE_KEY = 'GlowScene';
/** 共享源就绪（抓帧纹理键） */
export const GLOW_SOURCE_READY = 'glow-source-ready';
/** 辉光启停状态变化（用户开关 / 画质档） */
export const GLOW_ENABLED_CHANGED = 'glow-enabled-changed';

export type GlowScalePlan = BloomScalePlan;

/**
 * 当前共享源的登记处（模块级）。
 *
 * 合成场景（GlowScene）一定比抓帧端晚启动，直接靠事件会漏掉 attach() 那一次，
 * 所以状态放在模块里：新场景 create() 时直接读，之后靠事件保持同步。
 */
interface GlowSourceState {
  key: string;
  enabled: boolean;
}
let activeSource: GlowSourceState | null = null;

/** 单个尺度的四边形。 */
class GlowQuad {
  public readonly image: Phaser.GameObjects.Image;
  private threshold!: Phaser.Filters.Threshold;
  private blur!: Phaser.Filters.Blur;
  private readonly divisor: 2 | 4;
  private readonly id: 'near' | 'far';

  public constructor(scene: Phaser.Scene, plan: GlowScalePlan, captureKey: string) {
    this.divisor = plan.divisor;
    this.id = plan.id;
    this.image = scene.add.image(0, 0, captureKey)
      .setOrigin(0, 0)
      .setBlendMode(Phaser.BlendModes.ADD)
      .enableFilters();
    const filters = this.image.filters;
    if (!filters?.internal) throw new Error('GlowComposer: enableFilters() 后仍无 internal 滤镜列表');
    this.threshold = filters.internal.addThreshold(plan.threshold, 1);
    this.blur = filters.internal.addBlur(plan.blurQuality, plan.blurRadius, plan.blurRadius, 1, 0xffffff, plan.blurSteps);
    this.apply(plan);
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

  public describe(): string {
    const w = Math.round(this.image.displayWidth);
    const h = Math.round(this.image.displayHeight);
    return `${this.id}:${w}x${h}(1/${this.divisor}) threshold=${this.threshold.edge1} blur=${this.blur.x}px x${this.blur.steps}step(q${this.blur.quality}) passes=${this.passes} weight=${this.image.alpha}`;
  }

  public destroy(): void {
    this.image.destroy();
  }
}

/**
 * 抓帧端：挂在主场景，负责共享源。
 *
 * 与 `GlowScene` 通过 EventBus 通信——合成端不能读主场景的对象，
 * 场景之间最省事的通道就是现有的 EventBus。
 */
export class GlowComposer {
  private capture: Phaser.GameObjects.CaptureFrame | null = null;
  private captureKey = '';
  private readonly unsubscribe: () => void;
  private destroyed = false;

  public constructor(private readonly scene: Phaser.Scene) {
    this.unsubscribe = subscribeSettingsChanged(() => this.sync());
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /** 场景创建完成后调用（相机与显示列表就绪）。 */
  public attach(): void {
    if (this.destroyed || this.capture) return;
    // CaptureFrame 需要相机先渲染到 framebuffer 再合成
    this.scene.cameras.main.setForceComposite(true);
    // 键必须每场景唯一：TextureManager.addGLTexture 在键已存在时**返回 null**
    // （只打一条 "Texture key already in use"），合成端就会去采样上一场景的僵死纹理。
    this.captureKey = `${CAPTURE_KEY_PREFIX}${this.scene.scene.key}`;
    this.capture = this.scene.add.captureFrame(this.captureKey).setDepth(Number.MAX_SAFE_INTEGER);
    if (!this.capture.captureTexture) {
      console.warn('[glow] CaptureFrame 纹理注册失败，共享辉光不可用：', this.captureKey);
      this.releaseCapture();
      return;
    }
    activeSource = { key: this.captureKey, enabled: this.shouldRun() };
    this.scene.game.events.emit(GLOW_SOURCE_READY, this.captureKey);
    this.sync();
  }

  /** 用户开关/画质档变化时同步启停。 */
  public sync(): void {
    if (this.destroyed || !this.capture) return;
    const enabled = this.shouldRun();
    this.capture.setVisible(enabled);
    if (activeSource) activeSource.enabled = enabled;
    this.scene.game.events.emit(GLOW_ENABLED_CHANGED, enabled);
  }

  private shouldRun(): boolean {
    const isWebGL = this.scene.game.renderer.type === Phaser.WEBGL;
    return shouldApplyCameraBloom(getEffectiveVisualQuality(), getVisualProfile(), getSettings().bloomEnabled, isWebGL);
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribe();
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    activeSource = null;
    this.scene.game.events.emit(GLOW_ENABLED_CHANGED, false);
    this.releaseCapture();
  }

  private releaseCapture(): void {
    if (this.capture) {
      this.capture.destroy();
      this.capture = null;
    }
    // CaptureFrame 自己不会把 GL 纹理摘出管理器：不 remove 的话下一个场景
    // 用同一个键注册会失败（拿到 null 纹理）。
    if (this.captureKey && this.scene.sys.textures.exists(this.captureKey)) {
      this.scene.sys.textures.remove(this.captureKey);
    }
    this.captureKey = '';
  }
}

/**
 * 合成端：独立场景，在主场景之上、UIScene 之下做 ADD 合成。
 */
export class GlowScene extends Phaser.Scene {
  private quads = new Map<'near' | 'far', GlowQuad>();
  private captureKey = '';
  private enabled = false;
  private unlisten: Array<() => void> = [];

  public constructor() {
    super({ key: GLOW_SCENE_KEY, active: false });
  }

  public create(): void {
    const cam = this.cameras.main;
    // 不清屏：这一层只做加法合成
    cam.transparent = true;
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);

    this.unlisten.push(this.game.events.on(GLOW_SOURCE_READY, this.onSourceReady, this) as unknown as () => void);
    this.unlisten.push(this.game.events.on(GLOW_ENABLED_CHANGED, this.onEnabledChanged, this) as unknown as () => void);
    // 本场景比抓帧端晚启动，attach() 那一次事件已经发过：从模块状态补一次
    if (activeSource) {
      this.enabled = activeSource.enabled;
      this.rebuild(activeSource.key);
    }
  }

  private onSourceReady(key: string): void {
    this.rebuild(key);
  }

  private onEnabledChanged(enabled: boolean): void {
    this.enabled = enabled;
    this.quads.forEach((q) => q.setVisible(enabled));
  }

  /** 按画质档重建四边形（blur quality 与步数是构造期参数）。 */
  private rebuild(captureKey: string): void {
    this.quads.forEach((q) => q.destroy());
    this.quads.clear();
    this.captureKey = captureKey;
    for (const plan of resolveBloomScales(getEffectiveVisualQuality(), true)) {
      this.quads.set(plan.id, new GlowQuad(this, plan, captureKey));
    }
    this.onResize(this.scale.width, this.scale.height);
    this.quads.forEach((q) => q.setVisible(this.enabled));
  }

  private onResize(_w: number, _h: number): void {
    this.quads.forEach((q) => q.resize(this.scale.width, this.scale.height));
  }

  /** 供 T05 记录与回归断言：实际缓冲尺寸 / pass 数 / 权重。 */
  public describePasses(): { tier: QualityTier; scales: string[]; enabled: boolean } {
    return {
      tier: getEffectiveVisualQuality(),
      scales: Array.from(this.quads.values()).map((q) => q.describe()),
      enabled: this.enabled && Array.from(this.quads.values()).every((q) => q.image.visible)
    };
  }

  public shutdown(): void {
    this.unlisten.forEach((fn) => fn());
    this.unlisten = [];
    this.quads.forEach((q) => q.destroy());
    this.quads.clear();
    this.captureKey = '';
  }
}

/** 转发：尺度计划的唯一真实来源在 BloomComposer（便于单测与档位调参）。 */
export function resolvePlans(tier: QualityTier): GlowScalePlan[] {
  return resolveBloomScales(tier, true);
}