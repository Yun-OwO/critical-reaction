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
 *  - 一次性对象一律登记在共享 `EphemeralSweep`（同一表现时钟兜底），tween 被打断也不会泄漏；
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
import { WeaponHitFx } from './WeaponHitFx';
import { ShockFx } from './ShockFx';
import { CinematicFx } from './CinematicFx';
import { VisualDirector } from './VisualDirector';
import { TimeWarp } from './TimeWarp';
import { AfterimageFx } from './AfterimageFx';

export interface FxKitDeps {
  scene: Phaser.Scene;
  /** 共享一次性特效兜底销毁器（换房/重开时统一清扫）。 */
  sweep: EphemeralSweep;
  /** 表现时钟毫秒：必须与 `sweep` 同一域（GameScene 传 `fxClock()`）。 */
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
}

export class FxKit {
  public readonly glint: GlintFx;
  public readonly fly: FlyFx;
  public readonly motif: MotifFx;
  public readonly trail: TrailFx;
  /** 冲刺残影：用实体本身纹理留影（通用，调用方决定时机）。 */
  public readonly afterimage: AfterimageFx;
  public readonly particles: ParticleFx;
  /** 武器命中打击反馈：近战劈砍 / 弹体命中 / 激光灼伤的纯视觉粒子层（走 FxPool，不改玩法）。 */
  public readonly weaponHit: WeaponHitFx;
  /** 空爆/冲击波：预压 → 爆开 → 余波 → 碎屑尘（有质量感的爆发形状）。 */
  public readonly shock: ShockFx;
  public readonly cinematic: CinematicFx;
  public readonly director: VisualDirector;
  /** 子弹时间：世界速度倍率（默认玩家豁免）。 */
  public readonly timeWarp: TimeWarp;

  public constructor(deps: FxKitDeps) {
    this.glint = new GlintFx(deps.scene, deps.sweep, deps.now);
    this.fly = new FlyFx(deps.scene, deps.sweep, deps.now, deps.rng);
    this.motif = new MotifFx(deps.scene, deps.rng);
    this.trail = new TrailFx(deps.scene, deps.sweep, deps.now, deps.trail);
    this.afterimage = new AfterimageFx(deps.scene, deps.sweep, deps.now);
    this.particles = new ParticleFx(deps.fxPool, deps.rng);
    this.weaponHit = new WeaponHitFx(deps.fxPool, deps.rng);
    this.shock = new ShockFx(deps.scene, this.glint, this.particles);
    this.timeWarp = new TimeWarp();
    this.cinematic = new CinematicFx(deps.scene, {
      camera: deps.camera,
      baseZoom: deps.baseZoom,
      shakeEnabled: deps.shakeEnabled
    });
    this.director = new VisualDirector({
      glint: this.glint,
      fly: this.fly,
      particles: this.particles,
      shock: this.shock,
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
    this.afterimage.reset();
    this.director.reset();
    this.timeWarp.reset();
  }
}

export {
  GlintFx, FlyFx, MotifFx, TrailFx, AfterimageFx, ParticleFx, WeaponHitFx, ShockFx, CinematicFx, VisualDirector, TimeWarp
};
export type { GlintOptions } from './GlintFx';
export type { FlyPoint, FlyOptions } from './FlyFx';
export type { MotifTarget, MotifHandle, BreatheOptions } from './MotifFx';
export type { TrailSource, TrailFxConfig } from './TrailFx';
export type { AfterimageSource, AfterimageOptions } from './AfterimageFx';
export type { ShatterOptions, FxRandom } from './ParticleFx';
export type { SlashHitSpec, BulletHitSpec } from './specs';
export type { BlastOptions } from './ShockFx';
export type { CinematicDeps } from './CinematicFx';
export type { DirectorSinks } from './VisualDirector';
export type { TimeWarpBurstOptions, TimeWarpMode } from './TimeWarp';
export * from './specs';
export * from './point';
