/**
 * 全屏帧累积运动模糊（ScreenBlur）——替换旧的「残影贴片」方案。
 *
 * 旧方案（`MotionTrail` + `TrailFx`）本质是每 42ms 在实体身后贴一张半透明
 * 副本，间距固定、寿命固定，读起来是「几个重影」而不是「连续的模糊」。
 * 真正的运动模糊是**帧累积**：把上一帧的成片按反馈系数叠回本帧，
 * 即 `out = f·prev + (1-f)·now`，递归下去就是 1/(1-f) 帧的指数拖影。
 *
 * 实现（Phaser 4 乒乓双缓冲）：
 *  - 两个 `CaptureFrame`：渲染时把**当前相机 FBO 的成片**拷进自己的纹理；
 *  - 一个 `Image` 贴在场景最上层，采样「上一帧那个 CaptureFrame」的纹理，
 *    alpha = 反馈系数；
 *  - 每帧只让**一个** CaptureFrame 可见（另一个保留上一帧内容），两者交替。
 *
 * 为什么不用「不清屏 + 叠加」：项目里试过（见 MotionTrail 头注释），ADD 辉光
 * 会累积成白团、MULTIPLY 层会累积成黑方块。乒乓缓冲读的是**确定的上一帧**，
 * 不依赖主画布的脏状态，所以不会出现那种失控累积。
 *
 * 前提与代价：
 *  - 仅 WebGL。`CaptureFrame` 要求 `camera.setForceComposite(true)`（多一次
 *    全屏 blit）；Canvas 渲染直接 `available === false`，调用点保留旧兜底。
 *  - 空闲时（画面几乎不动）自动停采，避免站着不动也付全屏拷贝的钱。
 *  - 深度必须高于所有场景物体、低于 UIScene（UIScene 是另一台相机，天然不受影响）。
 */

import Phaser from 'phaser';

export interface ScreenBlurOptions {
  /** 最大反馈系数（0..0.9）。越大拖影越长；0.4 左右≈2.5 帧的尾巴。 */
  feedback?: number;
  /** 画面静止多久后停止采样（真实毫秒；0 = 从不停采）。 */
  idleTimeoutMs?: number;
  /** 叠加图的深度；两个 CaptureFrame 会放在它上面一层。 */
  depth?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export class ScreenBlur {
  private readonly scene: Phaser.Scene;
  private readonly maxFeedback: number;
  private readonly idleTimeoutMs: number;
  private readonly depth: number;

  private capA?: Phaser.GameObjects.CaptureFrame;
  private capB?: Phaser.GameObjects.CaptureFrame;
  private canvas?: Phaser.GameObjects.Image;

  /** 特性是否可用（WebGL 才有 CaptureFrame）。 */
  readonly available: boolean;

  private enabledFlag = false;
  private activeFlag = false;
  private forcedComposite = false;
  private writeA = true;
  private hasCapture = false;
  private idleMs = Number.POSITIVE_INFINITY;
  private feedback = 0;
  private targetFeedback = 0;

  constructor(scene: Phaser.Scene, options: ScreenBlurOptions = {}) {
    this.scene = scene;
    this.maxFeedback = Math.min(0.9, Math.max(0, options.feedback ?? 0.42));
    this.idleTimeoutMs = Math.max(0, options.idleTimeoutMs ?? 700);
    this.depth = options.depth ?? 9000;
    this.available = scene.game.renderer.type === Phaser.WEBGL;
  }

  get enabled(): boolean {
    return this.enabledFlag;
  }

  /** 是否正在采样（空闲超时后会自己变成 false）。 */
  get active(): boolean {
    return this.activeFlag;
  }

  setEnabled(on: boolean): void {
    const next = on && this.available;
    if (next === this.enabledFlag) return;
    this.enabledFlag = next;
    if (next) {
      this.ensure();
      this.idleMs = 0;
      this.setActive(true);
    } else {
      this.setActive(false);
    }
  }

  /**
   * 每帧调用（在 `update()` 里、渲染之前）。
   * @param camera 主相机
   * @param deltaMs 真实帧间隔
   * @param motion 0..1 的画面运动强度（0 = 静止，1 = 全速）；由调用点按
   *               场上最快实体速度 / 相机滚动折算，驱动拖影强度与空闲停采。
   */
  frame(camera: Phaser.Cameras.Scene2D.Camera, deltaMs: number, motion: number): void {
    if (!this.enabledFlag || !this.capA || !this.capB || !this.canvas) return;
    const dt = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 16.7;
    const motionFactor = clamp01(motion);
    this.targetFeedback = this.maxFeedback * motionFactor;

    if (this.idleTimeoutMs > 0 && this.targetFeedback < 0.02) {
      this.idleMs += dt;
      if (this.idleMs > this.idleTimeoutMs) {
        this.setActive(false);
        return;
      }
    } else {
      this.idleMs = 0;
    }

    if (!this.activeFlag) this.setActive(true);

    // 反馈系数平滑：开关/变速时不会突然「多出一条尾巴」。
    this.feedback += (this.targetFeedback - this.feedback) * Math.min(1, dt / 90);
    if (this.feedback < 0.004) {
      this.canvas.setVisible(false);
    } else {
      this.canvas.setAlpha(this.feedback).setVisible(this.hasCapture);
    }

    // 跟住视口：滚屏、震屏、punchZoom 都会改变 worldView。
    const view = camera.worldView;
    this.canvas.setPosition(view.x, view.y);
    this.canvas.setDisplaySize(view.width, view.height);

    // 乒乓：本帧写一个，另一个（上一帧的成片）负责当拖影源。
    const writing = this.writeA ? this.capA : this.capB;
    const reading = this.writeA ? this.capB : this.capA;
    writing.setVisible(true);
    reading.setVisible(false);
    if (this.hasCapture) this.canvas.setTexture(reading.captureTexture.key);
    this.writeA = !this.writeA;
    this.hasCapture = true;
  }

  /**
   * 换房/重开：丢掉上一间房的成片。
   * 不清的话，新房间第一帧会以 0.4 的透明度糊着旧房间的画面。
   */
  reset(): void {
    this.hasCapture = false;
    this.feedback = 0;
    this.targetFeedback = 0;
    this.writeA = true;
    this.canvas?.setVisible(false);
  }

  destroy(): void {
    this.enabledFlag = false;
    this.setActive(false);
    if (this.canvas) {
      this.canvas.destroy();
      this.canvas = undefined;
    }
    this.disposeCapture(this.capA);
    this.disposeCapture(this.capB);
    this.capA = undefined;
    this.capB = undefined;
    this.hasCapture = false;
  }

  private ensure(): void {
    if (this.capA) return;
    const scene = this.scene;
    const keyA = `mblur-a-${scene.sys.settings.key}`;
    const keyB = `mblur-b-${scene.sys.settings.key}`;
    // 上一局销毁后纹理可能还挂在 TextureManager 上（CaptureFrame 自己不会回收），
    // 同名 key 会让 addGLTexture 直接返回 null，所以先清掉。
    for (const key of [keyA, keyB]) {
      if (scene.textures.exists(key)) scene.textures.remove(key);
    }

    this.capA = scene.add.captureFrame(keyA);
    this.capB = scene.add.captureFrame(keyB);
    this.capA.setDepth(this.depth + 1).setVisible(false);
    this.capB.setDepth(this.depth + 1).setVisible(false);

    this.canvas = scene.add.image(0, 0, this.capA.captureTexture)
      .setOrigin(0, 0)
      .setDepth(this.depth)
      .setVisible(false)
      .setAlpha(0);
  }

  private setActive(on: boolean): void {
    if (on === this.activeFlag) return;
    this.activeFlag = on;
    if (on) {
      this.hasCapture = false;
      this.writeA = true;
      this.idleMs = 0;
      this.capA?.setVisible(false);
      this.capB?.setVisible(false);
      this.canvas?.setVisible(false);
      this.forceComposite(true);
    } else {
      this.feedback = 0;
      this.capA?.setVisible(false);
      this.capB?.setVisible(false);
      this.canvas?.setVisible(false);
      this.forceComposite(false);
    }
  }

  /** 只在开关时切 `forceComposite`（每帧切会让相机反复重建 FBO）。 */
  private forceComposite(on: boolean): void {
    if (this.forcedComposite === on) return;
    this.forcedComposite = on;
    const camera = this.scene.cameras?.main;
    camera?.setForceComposite(on);
  }

  private disposeCapture(cap?: Phaser.GameObjects.CaptureFrame): void {
    if (!cap) return;
    const key = cap.captureTexture?.key;
    // 先释放 FBO/纹理，再从 TextureManager 摘掉 key（下一局才能重建同名纹理）。
    cap.drawingContext?.destroy();
    cap.destroy();
    if (key && this.scene.textures.exists(key)) this.scene.textures.remove(key);
  }
}
