import Phaser from 'phaser';
import { getSettings, subscribeSettingsChanged } from '../state/SettingsState';
import { getVisualProfile } from './quality';

/**
 * 场景后处理：边缘暗角。辉光**不在这里**（T05 起由 `GlowComposer` 负责）。
 *
 * ## 为什么把相机 Bloom 拆出去
 *
 * 旧实现在相机滤镜栈上挂一条 `AddEffectBloom`：单尺度、整屏串行，
 * 且与新的共享双尺度辉光**同时存在会双重曝光**（能量叠加、阈值二次触发）。
 * 规格 E1 明确「禁止旧相机 Bloom 与新 Composer 双开造成双曝光」，
 * 因此这里只保留暗角，Bloom 由 `GlowComposer` 唯一持有。
 *
 * UI / 触控在 UIScene 与 DOM，均不经过世界滤镜。
 */
export class WorldPostFx {
  private vignette: Phaser.Filters.Vignette | null = null;
  private readonly unsubscribe: () => void;
  private destroyed = false;
  private diagnosticEnabled = true;

  public constructor(private readonly scene: Phaser.Scene, private readonly onChange: () => void) {
    this.unsubscribe = subscribeSettingsChanged(() => this.sync());
    this.sync();
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  public sync(): void {
    if (this.destroyed) return;
    const settings = getSettings();
    const webgl = this.scene.game.renderer.type === Phaser.WEBGL;
    if (webgl && !this.vignette) {
      // 中心保持清楚；UI / 触控在 UIScene 和 DOM，均不经过世界滤镜。
      this.vignette = this.scene.cameras.main.filters.external.addVignette(0.5, 0.5, 0.72, 0.08, 0x000000);
    }
    if (this.vignette) this.vignette.active = this.diagnosticEnabled && settings.ambientEnabled;
    this.onChange();
  }

  /** 仅用于固定帧 A/B；不写存档，不影响模拟 / 危险层。 */
  public setDiagnosticEnabled(enabled: boolean): void {
    this.diagnosticEnabled = enabled;
    this.sync();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribe();
    this.scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    const list = this.scene.cameras.main?.filters?.external;
    if (this.vignette) {
      list?.remove(this.vignette);
      this.vignette = null;
    }
  }
}

/** 画质档是否仍允许辉光（供 GlowComposer 与调试浮层共用，避免两处判定分叉）。 */
export function profileAllowsGlow(): boolean {
  return getVisualProfile().bloomEnabled;
}