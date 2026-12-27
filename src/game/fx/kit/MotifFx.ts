/**
 * 环境动效组件（MotifFx）。
 *
 * 收纳「常驻物体自己会动」的那一类动画：宝箱呼吸光、祝福光柱脉动、扫描光带、
 * 精英环旋转、微尘上升、出生弹出。它们的共同点是**作用在已有对象上**、
 * 大多 `repeat: -1`，而且必须在换房/重开时能一起停掉。
 *
 * 改造前这些 tween 直接写在 `spawnChest()` / `spawnBoonPickup()` /
 * `spawnMerchant()` 等生成函数里，重复度高、参数散落，且没有统一的停止入口。
 * 这里给每个动效发一个 `MotifHandle`，`stopAll()` 一次收干净。
 *
 * 注意：本组件**不登记 `EphemeralSweep`** —— 它不创建对象，只驱动调用方
 * 已有的对象；这些对象的生命周期由调用方（如 `roomProps`）负责。
 */

import Phaser from 'phaser';
import type { IdleSwayParams } from '../presentation';

/** 作用目标：任何带这些可动画属性的对象（GameObject / 数据成员均可）。 */
export type MotifTarget = object;

/** 配置对象类型别名，避免每处都写全限定名。 */
type TweenConfig = Phaser.Types.Tweens.TweenBuilderConfig;

export interface MotifHandle {
  /** 停止该动效（幂等）。 */
  stop(): void;
}

export interface BreatheOptions {
  alphaFrom?: number;
  alphaTo?: number;
  /** 等比缩放（同时作用于 scaleX/scaleY）；省略则不缩放。 */
  scaleFrom?: number;
  scaleTo?: number;
  /** 只做横向缩放（椭圆光晕常要「只左右张」）。 */
  scaleXFrom?: number;
  scaleXTo?: number;
  /** 只做纵向缩放。 */
  scaleYFrom?: number;
  scaleYTo?: number;
  durationMs?: number;
  delayMs?: number;
  ease?: string;
}

export class MotifFx {
  private readonly handles = new Set<MotifHandle>();

  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly rng: { real(min: number, max: number): number }
  ) {}

  private track(tween: Phaser.Tweens.Tween | Phaser.Tweens.TweenChain): MotifHandle {
    let stopped = false;
    const handle: MotifHandle = {
      stop: () => {
        if (stopped) return;
        stopped = true;
        tween.stop();
        this.handles.delete(handle);
      }
    };
    this.handles.add(handle);
    return handle;
  }

  /**
   * 呼吸：透明度（可选缩放）在两个值之间往复（宝箱光晕、光柱、拾取光团）。
   *
   * 透明度与各轴缩放**只在调用点给了值时才写进配置** —— 传了 `alphaFrom/alphaTo`
   * 才动 alpha，传了 `scaleXFrom/scaleXTo` 才动 scaleX。这样「只缩放不闪」
   * 或「只闪不缩放」都能表达，不必在调用点再写一个裸 tween。
   */
  public breathe(targets: MotifTarget | MotifTarget[], options: BreatheOptions = {}): MotifHandle {
    const config: TweenConfig = {
      targets,
      duration: options.durationMs ?? 1400,
      delay: options.delayMs ?? 0,
      yoyo: true,
      repeat: -1,
      ease: options.ease ?? 'Sine.inOut'
    };
    if (options.alphaFrom !== undefined || options.alphaTo !== undefined) {
      config.alpha = { from: options.alphaFrom ?? 0.1, to: options.alphaTo ?? 0.28 };
    }
    if (options.scaleFrom !== undefined || options.scaleTo !== undefined) {
      config.scale = { from: options.scaleFrom ?? 0.95, to: options.scaleTo ?? 1.12 };
    }
    if (options.scaleXFrom !== undefined || options.scaleXTo !== undefined) {
      config.scaleX = { from: options.scaleXFrom ?? 0.95, to: options.scaleXTo ?? 1.12 };
    }
    if (options.scaleYFrom !== undefined || options.scaleYTo !== undefined) {
      config.scaleY = { from: options.scaleYFrom ?? 0.95, to: options.scaleYTo ?? 1.12 };
    }
    return this.track(this.scene.tweens.add(config));
  }

  /**
   * 闲置摆动：按 `planIdleSway` 的纯参数驱动 scale/angle 往复。
   *
   * 接这个重载而不是让调用点自己拼 tween，理由是把「相位/周期/幅度逐个体打散」
   * 的规则留在 `planIdleSway` 一处 —— 组件只负责把它变成 tween。
   */
  public idleSway(targets: MotifTarget | MotifTarget[], sway: IdleSwayParams): MotifHandle {
    return this.track(
      this.scene.tweens.add({
        targets,
        scale: { from: sway.scaleFrom, to: sway.scaleTo },
        angle: { from: sway.angleFrom, to: sway.angleTo },
        duration: sway.durationMs,
        delay: sway.delayMs,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut'
      })
    );
  }

  /**
   * Phaser 原生属性关键帧插值：按 Catmull-Rom 曲线连续经过给定值，适合
   * 门芯、灯芯、仪器浮标等常驻世界物体。关键帧是变换/透明度，不生成额外位图帧。
   */
  public interpolate(
    target: MotifTarget | MotifTarget[],
    tracks: Readonly<Record<string, readonly number[]>>,
    options: { durationMs?: number; delayMs?: number; ease?: string } = {},
  ): MotifHandle {
    const props: Record<string, number[]> = {};
    for (const [key, values] of Object.entries(tracks)) {
      if (values.length < 3 || values.some((value) => !Number.isFinite(value))) continue;
      props[key] = [...values];
    }
    if (Object.keys(props).length === 0) return { stop: () => undefined };
    const handle = this.track(this.scene.tweens.add({
      targets: target,
      props,
      interpolation: 'catmull',
      duration: options.durationMs ?? 1800,
      delay: options.delayMs ?? 0,
      repeat: -1,
      ease: options.ease ?? 'Sine.easeInOut',
    }));
    for (const item of Array.isArray(target) ? target : [target]) {
      const object = item as Partial<Phaser.GameObjects.GameObject>;
      object.once?.('destroy', () => handle.stop());
    }
    return handle;
  }

  /** 悬浮：沿 Y 轴小幅往复（商人图标、掉落物、指示标记）。 */
  public float(
    target: MotifTarget,
    options: { distance?: number; durationMs?: number; delayMs?: number; ease?: string } = {}
  ): MotifHandle {
    return this.track(
      this.scene.tweens.add({
        targets: target,
        y: `-=${options.distance ?? 8}`,
        duration: options.durationMs ?? 1200,
        delay: options.delayMs ?? 0,
        yoyo: true,
        repeat: -1,
        ease: options.ease ?? 'Sine.inOut'
      })
    );
  }

  /** 匀速旋转（精英标识环）。 */
  public spin(target: MotifTarget, options: { durationMs?: number; from?: number; to?: number } = {}): MotifHandle {
    return this.track(
      this.scene.tweens.add({
        targets: target,
        angle: { from: options.from ?? 45, to: options.to ?? 405 },
        duration: options.durationMs ?? 3600,
        repeat: -1,
        ease: 'Linear'
      })
    );
  }

  /** 扫描：沿 Y 轴向上移动并淡出，循环（宝箱扫描光带）。 */
  public sweepY(
    target: MotifTarget,
    options: { distance?: number; durationMs?: number; delayMs?: number; alphaFrom?: number }
  ): MotifHandle {
    return this.track(
      this.scene.tweens.add({
        targets: target,
        y: `-=${options.distance ?? 46}`,
        alpha: { from: options.alphaFrom ?? 0.5, to: 0 },
        duration: options.durationMs ?? 1300,
        delay: options.delayMs ?? 300,
        repeat: -1,
        ease: 'Sine.inOut'
      })
    );
  }

  /**
   * 上升微尘：由调用方工厂函数逐颗创建对象，组件负责让它们飘上去并循环。
   * 返回一批句柄（`stopAll` 会一起收）。
   */
  public riseDust(
    factory: (index: number, offsetX: number) => MotifTarget,
    options: {
      count?: number;
      spreadX?: number;
      distance?: number;
      durationMs?: number;
      staggerMs?: number;
      baseDelayMs?: number;
    } = {}
  ): MotifHandle[] {
    const count = Math.max(1, Math.floor(options.count ?? 4));
    const spreadX = options.spreadX ?? 80;
    const handles: MotifHandle[] = [];
    for (let i = 0; i < count; i += 1) {
      const target = factory(i, this.rng.real(-spreadX / 2, spreadX / 2));
      handles.push(
        this.track(
          this.scene.tweens.add({
            targets: target,
            y: `-=${options.distance ?? 34}`,
            alpha: 0,
            duration: (options.durationMs ?? 1400) + i * 260,
            delay: (options.baseDelayMs ?? 0) + i * (options.staggerMs ?? 380),
            repeat: -1,
            ease: 'Sine.out'
          })
        )
      );
    }
    return handles;
  }

  /** 出生弹出：从 `fromScale` 放大到 1 并淡入（怪物出生、可交互物出现）。 */
  public popIn(
    targets: MotifTarget | MotifTarget[],
    options: { durationMs?: number; delayMs?: number; fromScale?: number; ease?: string; alphaFrom?: number } = {}
  ): MotifHandle {
    return this.track(
      this.scene.tweens.add({
        targets,
        alpha: { from: options.alphaFrom ?? 0, to: 1 },
        scale: { from: options.fromScale ?? 0.4, to: 1 },
        duration: options.durationMs ?? 400,
        delay: options.delayMs ?? 0,
        ease: options.ease ?? 'Back.out'
      })
    );
  }

  /**
   * 挤压形变：一次性的 scaleX/scaleY 不对称变化 + yoyo
   * （受击/落地/顶撞的「软」反馈）。
   */
  public squash(
    target: MotifTarget,
    options: { backScale?: number; deform?: number; durationMs?: number; ease?: string }
  ): MotifHandle {
    const back = options.backScale ?? 1;
    const deform = options.deform ?? 0.1;
    return this.track(
      this.scene.tweens.add({
        targets: target,
        scaleX: back * (1 + deform),
        scaleY: back * (1 - deform * 0.6),
        duration: options.durationMs ?? 120,
        ease: options.ease ?? 'Cubic.out',
        yoyo: true
      })
    );
  }

  /** 当前在跑的动效数（调试/测试用）。 */
  public get size(): number {
    return this.handles.size;
  }

  /** 停止全部动效（换房/重开时调用）。 */
  public stopAll(): void {
    for (const handle of [...this.handles]) handle.stop();
    this.handles.clear();
  }
}
