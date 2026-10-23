import Phaser from 'phaser';
import { getSettings, subscribeSettingsChanged } from '../state/SettingsState';

/**
 * 场景拥有的后处理。大厅 / 战斗共用；菜单意图即时生效，包括世界暂停时。
 *
 * ## 只剩暗角（vignette），全屏 Bloom 链已按用户指令移除
 *
 * 用户 m03170：「只做预烘焙」。真机（Adreno 650 / 1920×864 / 120Hz）实测
 * 全屏 Bloom 链是全场景**最大单项成本**，而且是周期性长帧的主因：
 *
 *   | 配置                | 帧率   | p90    |
 *   |---------------------|--------|--------|
 *   | high（blurSteps 5） | 36–41  | 49.6ms |
 *   | 关 Bloom + vignette | 52.5   | 16.6ms |
 *
 * 也就是说一条 bloom 换掉 2.5ms 以上、并把每 5 帧左右打出一个 33–50ms 的长帧。
 * 作为动作游戏要到 120fps（用户 m03072 明确目标），8.33ms 的预算里放不下它。
 *
 * 于是所有「发光」改由**烘焙贴图**承担：`fx-glow` / `fog-cluster-*` 本身带
 * 亮度衰减与形状，`ADD` 混合叠出来的就是预烘焙的辉光，不需要运行时做
 * threshold → 多次全屏模糊 → 加色合成。
 *
 * 暗角保留：它是**一次**全屏着色器 pass（不是多 pass 模糊链），成本约 0.5ms，
 * 而且它承担「镜头边缘」的空间暗示，去掉会让画面读作平铺贴图。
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

  /**
   * 兼容旧接线点：Bloom 已移除，负载档没有可退让的东西。
   *
   * 保留这个空实现是为了让 `GameScene` 的每帧调用点不必分叉 —— 若日后
   * 重新引入任何可分级退让的后处理，这里就是唯一的插入点。
   */
  public setLoadLevel(_level: number): void {
    void _level;
  }

  public sync(): void {
    if (this.destroyed) return;
    const settings = getSettings();
    const camera = this.scene.cameras.main;
    const webgl = this.scene.game.renderer.type === Phaser.WEBGL;
    if (webgl && !this.vignette) {
      // 中心保持清楚；UI / 触控在 UIScene 和 DOM，均不经过世界滤镜。
      // 参数：(x, y, radius, strength, color)。
      // radius 0.72 的暗角内圈太小，画面里一大半面积都被压暗 ——
      // 用户反馈「整体很暗」有它的一份。0.92 只压最外缘，
      // strength 0.08 → 0.10 保住「镜头边缘」的暗示但不吃掉亮度。
      this.vignette = camera.filters.external.addVignette(0.5, 0.5, 0.92, 0.10, 0x000000);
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
