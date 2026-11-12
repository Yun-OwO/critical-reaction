/**
 * 特效组件库入口（FxKit）。
 *
 * 与 `src/ui/Menu.ts` 对 HTML 面板做的收敛完全同构 —— 那里把「setting / dye /
 * relic / weapon / gear」每一块面板的 DOM、事件、动画、音效收进一个模块，
 * 由调用方只看到一个 `mountMenuUi(game)`；这里把「辉光 / 飞行粒子 / 环境动效 /
 * 残影 / 粒子配方 / 镜头时间反馈」收成一套组件，调用方只看到一个 `new FxKit(...)`
 * 与被分层暴露的 `kit.glint` / `kit.particles` / `kit.cinematic` / ...
 *
 * 分层原则（每一层只依赖下一层，不反向）：
 *
 *   specs.ts / point.ts            纯函数：数值配方与坐标换算（可单测，无 Phaser）
 *        ↓
 *   各 *Fx 组件                    只做「怎么画」：持有 scene，产出/驱动对象
 *        ↓
 *   VisualDirector                只做「何时画」：语义事件 → sink 编排 + 去重
 *        ↓
 *   FxKit                         只做「装配」：把 sink 依赖接好，暴露统一门面
 *        ↓
 *   GameScene                     只做「何时发射 / 何时清场」
 *
 * 生命周期纪律：
 *  - 一次性对象一律登记在共享 `EphemeralSweep`（墙钟兜底），tween 被打断也不会泄漏；
 *  - 常驻动效走 `MotifFx` 句柄，换房/重开时 `clearRoom()` 一次收干净；
 *  - 表现随机只走传入的 `rng`（`FxRng`），与战斗随机分离（规格 §D）。
 */

import type Phaser from 'phaser';
import type { EphemeralSweep } from '../EphemeralSweep';
import type { FxPool } from '../../utils/Fx';
import type { FxRng } from '../../visual/visualEvent';
import { GlintFx } from './GlintFx';
import { FlyFx } from './FlyFx';
import { MotifFx } from './MotifFx';
import { TrailFx, type TrailFxConfig } from './TrailFx';
import { ParticleFx } from './ParticleFx';
import { CinematicFx } from './CinematicFx';
import { VisualDirector } from './VisualDirector';
import { TimeWarp } from './TimeWarp';
import { ScreenBlur, type ScreenBlurOptions } from './ScreenBlur';

export interface FxKitDeps {
  scene: Phaser.Scene;
  /** 共享墙钟兜底销毁器（换房/重开时统一清扫）。 */
  sweep: EphemeralSweep;
  /** 墙钟毫秒（`performance.now()`）。 */
  now: () => number;
  /** 表现专用随机源（与战斗随机分离）。 */
  rng: FxRng;
  /** 共享粒子池（层已建好、预算已设好）。 */
  fxPool: FxPool;
  /** 主相机（延迟取）。 */
  camera: () => Phaser.Cameras.Scene2D.Camera | null;
  /** 当前基准缩放。 */
  baseZoom: () => number;
  /** 屏震开关。 */
  shakeEnabled: () => boolean;
  /** 玩家残影配置（可选）。 */
  trail?: TrailFxConfig;
  /** 全屏帧累积模糊配置（可选）。 */
  screenBlur?: ScreenBlurOptions;
}

export class FxKit {
  public readonly glint: GlintFx;
  public readonly fly: FlyFx;
  public readonly motif: MotifFx;
  public readonly trail: TrailFx;
  public readonly particles: ParticleFx;
  public readonly cinematic: CinematicFx;
  public readonly director: VisualDirector;
  /** 子弹时间：世界速度倍率（默认玩家豁免）。 */
  public readonly timeWarp: TimeWarp;
  /** 全屏帧累积运动模糊（WebGL 才有；否则 `available === false`）。 */
  public readonly screenBlur: ScreenBlur;

  public constructor(deps: FxKitDeps) {
    this.glint = new GlintFx(deps.scene, deps.sweep, deps.now);
    this.fly = new FlyFx(deps.scene, deps.sweep, deps.now, deps.rng);
    this.motif = new MotifFx(deps.scene, deps.rng);
    this.trail = new TrailFx(deps.scene, deps.sweep, deps.now, deps.trail);
    this.particles = new ParticleFx(deps.fxPool, deps.rng);
    this.timeWarp = new TimeWarp();
    this.screenBlur = new ScreenBlur(deps.scene, deps.screenBlur);
    this.cinematic = new CinematicFx(deps.scene, {
      camera: deps.camera,
      baseZoom: deps.baseZoom,
      shakeEnabled: deps.shakeEnabled
    });
    this.director = new VisualDirector({
      glint: this.glint,
      fly: this.fly,
      particles: this.particles,
      camera: this.cinematic
    });
  }

  /** 每帧推进（传入毫秒）。屏震衰减必须早于定格早退调用。 */
  public update(deltaMs: number): void {
    this.cinematic.tick(deltaMs / 1000);
  }

  /** 换房/重开：停掉常驻动效、清空残影计时与事件去重记录。 */
  public clearRoom(): void {
    this.motif.stopAll();
    this.trail.reset();
    this.director.reset();
    this.timeWarp.reset();
    this.screenBlur.reset();
  }

  /** 场景关闭：释放全屏模糊持有的 FBO/纹理。 */
  public destroy(): void {
    this.screenBlur.destroy();
  }
}

export { GlintFx, FlyFx, MotifFx, TrailFx, ParticleFx, CinematicFx, VisualDirector, TimeWarp, ScreenBlur };
export type { GlintOptions } from './GlintFx';
export type { FlyPoint, FlyOptions } from './FlyFx';
export type { MotifTarget, MotifHandle, BreatheOptions } from './MotifFx';
export type { TrailSource, TrailFxConfig } from './TrailFx';
export type { ShatterOptions, FxRandom } from './ParticleFx';
export type { CinematicDeps } from './CinematicFx';
export type { DirectorSinks } from './VisualDirector';
export type { TimeWarpBurstOptions, TimeWarpMode } from './TimeWarp';
export type { ScreenBlurOptions } from './ScreenBlur';
export * from './specs';
export * from './point';
