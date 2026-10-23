import Phaser from 'phaser';
import { getSettings, subscribeSettingsChanged } from '../state/SettingsState';
import { getEffectiveVisualQuality, getVisualProfile } from './quality';
import { resolveBloomConfig, shouldApplyCameraBloom } from './BloomComposer';

/**
 * 场景拥有的后处理。大厅 / 战斗共用；菜单意图即时生效，包括世界暂停时。
 * 一条原生 Bloom 链 + 边缘暗角，不冒称双尺度合成。
 */
export class WorldPostFx {
  private bloom: Phaser.Types.Actions.AddEffectBloomReturn | null = null;
  private vignette: Phaser.Filters.Vignette | null = null;
  private readonly unsubscribe: () => void;
  private destroyed = false;
  private diagnosticEnabled = true;
  /** 运行时负载档 0-3（来自 LoadMonitor）。只影响 Bloom 模糊步数，不碰阈值/半径/混合量。 */
  private loadLevel = 0;
  private appliedSteps = -1;

  public constructor(private readonly scene: Phaser.Scene, private readonly onChange: () => void) {
    this.unsubscribe = subscribeSettingsChanged(() => this.sync());
    this.sync();
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /**
   * 运行时负载档 → Bloom 步数退让。
   *
   * 起因：真机（Adreno 650 / 1920×864）实测同一场景同一镜头，
   * blurSteps 5 → 37fps、3 → 47fps、1 → 57fps，p90 从 49.6ms 降到 16.6ms。
   * 也就是说**光影质量档的「最高」在移动端 GPU 上换不回 60fps**，
   * 而「最高」是玩家明确选中的档位，不该被偷偷改掉。
   *
   * 于是把退让交给既有的 `LoadMonitor`：它已经在按实测帧率升降
   * `fx` 的粒子上限（升档要连续 2s 低于 40fps，降档要连续 10s 高于 55fps），
   * 这里复用同一套滞回，只退让**最贵且最不显眼**的模糊步数。
   * 阈值 / 半径 / 混合量全程不动 —— 辉光形态保持玩家选定的样子，
   * 只有扩散半径随帧率收放。
   */
  public setLoadLevel(level: number): void {
    const next = Math.max(0, Math.min(3, Math.floor(level) || 0));
    if (next === this.loadLevel) return;
    this.loadLevel = next;
    this.sync();
  }

  /** 负载档对模糊步数的扣减：0/2/3/4 —— 最低档永远留 1 步，辉光不会完全消失。 */
  private stepsPenalty(): number {
    return [0, 2, 3, 4][this.loadLevel] ?? 0;
  }

  public sync(): void {
    if (this.destroyed) return;
    const settings = getSettings();
    const tier = getEffectiveVisualQuality();
    const camera = this.scene.cameras.main;
    const webgl = this.scene.game.renderer.type === Phaser.WEBGL;
    const enabled = this.diagnosticEnabled && shouldApplyCameraBloom(tier, getVisualProfile(), settings.bloomEnabled, webgl);
    if (enabled && !this.bloom) {
      const config = resolveBloomConfig(tier, true)!;
      this.bloom = Phaser.Actions.AddEffectBloom(camera, config)[0];
      // 初始关闭后再开启时，仍须先 Bloom 后 vignette，不让启用顺序改变画面。
      if (this.vignette) {
        const filters = camera.filters.external.list;
        const index = filters.indexOf(this.bloom.parallelFilters);
        filters.splice(index, 1);
        filters.splice(filters.indexOf(this.vignette), 0, this.bloom.parallelFilters);
      }
    }
    if (this.bloom) {
      this.bloom.parallelFilters.active = enabled;
      const config = resolveBloomConfig(tier, true)!;
      const steps = Math.max(1, config.blurSteps - this.stepsPenalty());
      this.bloom.threshold.setEdge(config.threshold, 1);
      this.bloom.blur.x = config.blurRadius;
      this.bloom.blur.y = config.blurRadius;
      // 只在真的变时才写：过滤器的 steps 会重算采样循环，每帧重写没有意义。
      if (steps !== this.appliedSteps) {
        this.bloom.blur.steps = steps;
        this.appliedSteps = steps;
      }
      this.bloom.blur.quality = config.blurQuality;
      this.bloom.parallelFilters.blend.amount = config.blendAmount;
    }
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
    if (this.bloom) {
      this.bloom.parallelFilters.top.clear();
      this.bloom.parallelFilters.bottom.clear();
      this.bloom.parallelFilters.blend.destroy();
      list?.remove(this.bloom.parallelFilters);
      this.bloom = null;
    }
    if (this.vignette) {
      list?.remove(this.vignette);
      this.vignette = null;
    }
  }
}
