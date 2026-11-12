/**
 * 镜头/时间反馈组件（CinematicFx）。
 *
 * 收纳「整块画面怎么抖、怎么顿、怎么推」的三件事：
 *   1. 命中定格（hitstop）：只冻结 sim 计时，物理暂停/恢复仍由 GameScene 负责
 *      —— 暂停 `physics.world` 是场景级副作用，不属于表现组件；
 *   2. 屏震：分级 + `ShakeGovernor` 治理（强震不被小命中洗掉）；
 *   3. 缩放冲击（punch zoom）：一次性推近再回弹。
 *
 * 改造前这三段分散在 `cameraShake()` / `applyHitStop()` / `applyFeedback()` /
 * `punchZoom()` 里，且 `hitStopTimer` 与定格早退逻辑耦合在 8700 行的 GameScene 里。
 * 现在组件只负责**数值与相机**，GameScene 保留「定格期间如何处理输入缓冲」
 * 这类玩法语义。
 *
 * 开关纪律：`shakeEnabled` 关闭时屏震与缩放冲击都不发生（与旧行为一致），
 * 但定格仍生效 —— 定格属于战斗节奏，不属于光效。
 */

import Phaser from 'phaser';
import { FEEDBACK, ShakeGovernor, type FeedbackTier } from '../../visual/feedback';

export interface CinematicDeps {
  /** 主相机（延迟取，避免 create() 早期拿不到）。 */
  camera: () => Phaser.Cameras.Scene2D.Camera | null;
  /** 当前基准缩放（窗口变化时会变，punch zoom 的回弹目标）。 */
  baseZoom: () => number;
  /** 玩家设置里的屏震开关。 */
  shakeEnabled: () => boolean;
}

export class CinematicFx {
  private readonly governor = new ShakeGovernor();
  private stopRemaining = 0;

  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly deps: CinematicDeps
  ) {}

  /** 定格剩余秒数（0 = 未定格）。 */
  public get hitStopRemaining(): number {
    return this.stopRemaining;
  }

  public get hitStopActive(): boolean {
    return this.stopRemaining > 0;
  }

  /** 施加命中定格：时长与「至少 2 个实际帧」取较大者（防低帧率下单帧吞掉定格）。 */
  public hitStop(seconds: number): void {
    if (seconds <= 0) return;
    const fps = this.scene.game.loop.actualFps;
    this.stopRemaining = Math.max(this.stopRemaining, seconds, fps > 10 ? 2 / fps : seconds);
  }

  /**
   * 每帧推进。`shakeGovernor.tick` 必须早于定格早退调用，
   * 否则定格期间屏震不会衰减（旧实现即如此，见 update 注释）。
   */
  public tick(dt: number): void {
    this.tickShake(dt);
    this.tickHitStop(dt);
  }

  /** 只推进屏震衰减（定格早退之前调用）。 */
  public tickShake(dt: number): void {
    this.governor.tick(dt);
  }

  /**
   * 只推进定格计时。单独拆出来的原因：旧实现在「读到定时器 >0 之后」才递减，
   * 若提前到帧首递减，恰好等于一帧的定格会少冻结一帧 —— 手感标定值不该被
   * 组件化顺手改掉，因此保留原来的递减位置与顺序。
   */
  public tickHitStop(dt: number): void {
    if (this.stopRemaining > 0) this.stopRemaining = Math.max(0, this.stopRemaining - dt);
  }

  /**
   * 屏震请求。强度与时长分级来自 feedback.ts，并交由 ShakeGovernor 治理：
   * 更强的冲击覆盖，更弱的冲击不打断正在进行的强震。
   */
  public shake(durationMs: number, intensity: number): void {
    if (!this.deps.shakeEnabled() || durationMs <= 0 || intensity <= 0) return;
    const camera = this.deps.camera();
    if (!camera) return;
    // 硬上限：屏幕晃动时长不得超过 150ms，幅度不得超过 15px（相对视口宽度换算）。
    const capMs = 150;
    const maxIntensity = 15 / Math.max(1, camera.width);
    const applied = this.governor.request(
      Math.max(1, Math.min(durationMs, capMs)),
      Math.min(intensity * 3.2, maxIntensity)
    );
    if (!applied) return;
    camera.shake(applied.duration, applied.magnitude, true);
  }

  /** 缩放冲击：推近后回弹到当前基准缩放（受屏震开关控制）。 */
  public punchZoom(factor = 1.02, durationMs = 130): void {
    if (!this.deps.shakeEnabled()) return;
    const camera = this.deps.camera();
    if (!camera) return;
    const base = this.deps.baseZoom();
    this.scene.tweens.killTweensOf(camera);
    this.scene.tweens.add({
      targets: camera,
      zoom: base * factor,
      duration: Math.round(durationMs * 0.4),
      yoyo: true,
      ease: 'Sine.out',
      onComplete: () => camera.setZoom(base)
    });
  }

  /**
   * 按反馈等级施加屏震 + 缩放冲击。
   *
   * 注意：**不**在这里施加定格 —— 定格只由「攻击命中」的少数调用点显式给出
   * （普攻 LIGHT_HIT_STOP / 特殊攻击 HEAVY_HIT_STOP），击杀、受击、DoT、
   * 腐蚀池等一律不产生定格（m16968）。把定格塞进分级表会让普攻每次击杀都长停顿。
   */
  public apply(tier: FeedbackTier): void {
    const spec = FEEDBACK[tier];
    if (spec.shakeIntensity > 0) this.shake(spec.shakeDuration, spec.shakeIntensity);
    if (spec.zoomFactor > 1) this.punchZoom(spec.zoomFactor, spec.zoomDuration);
  }

  /** 换房/重开时清零（不触碰相机 zoom，由场景自行复位）。 */
  public reset(): void {
    this.stopRemaining = 0;
    this.governor.tick(Number.POSITIVE_INFINITY);
  }
}
