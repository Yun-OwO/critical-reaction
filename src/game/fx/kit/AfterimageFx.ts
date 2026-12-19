import Phaser from 'phaser';
import type { EphemeralSweep } from '../EphemeralSweep';
import { P } from '../../../config/params';

/**
 * 冲刺残影（AfterimageFx）—— 用**实体本身的纹理**留下的一串淡出副本。
 *
 * 与 `TrailFx` 的区别：
 *  - `TrailFx` 是「特定玩家的常驻低速拖尾」：写死 `hydrogen-core` 贴图、写死 45ms 节奏，
 *    由速度门槛把关，用来把常态移动的帧间跳跃抹成滑动；
 *  - `AfterimageFx` 是**通用残影**：纹理/帧/尺寸/翻转/旋转全部取自传入的实体，
 *    由调用方决定「什么时候留影」（当前唯一调用点：冲刺），
 *    支持沿运动方向铺开的 `burst()` 与持续留影的 `update()` 两种模式。
 *
 * 铁律：**用实体自己的纹理，不用纯色贴片**。纯色圆形残影读起来是「特效」，
 * 实体本体残影读起来才是「刚才那个我」——这是冲刺重量感的来源。
 *
 * 生命周期：每个副本都登记进共享 `EphemeralSweep`（墙钟兜底），
 * tween 被打断也不会留下孤儿对象；`reset()` 用于换房/重开立即收干净。
 */

/** 留影实体的外观快照。字段全部来自实体本身，组件不做任何猜测。 */
export interface AfterimageSource {
  x: number;
  y: number;
  depth: number;
  /** 实体纹理键（`Image.texture.key`）。 */
  texture: string;
  /** 帧名（图集/序列帧实体用；单帧纹理传 `undefined`）。 */
  frame?: string;
  /** 实体当前显示尺寸（px）。 */
  width: number;
  height: number;
  alpha?: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  originX?: number;
  originY?: number;
  /** 可选染色。缺省 = 不改色，保留实体本色。 */
  tint?: number;
  /** 可选混合模式。缺省 = NORMAL（本体残影不该自带发光）。 */
  blend?: number;
}

export interface AfterimageOptions {
  /** `burst()` 生成的副本数。 */
  count?: number;
  /** `update()` 的留影间隔（毫秒）。 */
  intervalMs?: number;
  /** 残影寿命（毫秒）。 */
  lifetimeMs?: number;
  /** 起始不透明度。 */
  alpha?: number;
  /** 淡出结束时的缩放倍数（1 = 不缩放）。 */
  scaleTo?: number;
  /** 相对实体深度的偏移。 */
  depthOffset?: number;
  /** `burst()` 里副本之间的间距（px）。 */
  spreadPx?: number;
  /** 淡出缓动。 */
  ease?: string;
}

const DEFAULTS = {
  count: 4,
  intervalMs: 28,
  lifetimeMs: 260,
  alpha: 0.42,
  scaleTo: 0.92,
  depthOffset: 0,
  spreadPx: 26,
  ease: 'Cubic.out'
} as const;

/** 停影后仍留一点尾巴，保证 sweep 不会比视觉更早收走。 */
const TTL_PADDING_MS = P.fx.afterimageTtlPaddingMs;

export class AfterimageFx {
  private readonly scene: Phaser.Scene;
  private readonly sweep: EphemeralSweep;
  private readonly now: () => number;
  private readonly live = new Set<Phaser.GameObjects.Image>();
  private interval = 0;

  public constructor(scene: Phaser.Scene, sweep: EphemeralSweep, now: () => number) {
    this.scene = scene;
    this.sweep = sweep;
    this.now = now;
  }

  /** 当前存活的残影数（调试与单测用）。 */
  public get size(): number {
    return this.live.size;
  }

  /** 生成一份残影副本（不做任何节流，调用方自己决定时机）。 */
  public spawn(source: AfterimageSource, options: AfterimageOptions = {}): Phaser.GameObjects.Image {
    const lifetimeMs = options.lifetimeMs ?? DEFAULTS.lifetimeMs;
    const alpha = options.alpha ?? DEFAULTS.alpha;
    const ghost = this.scene.add.image(source.x, source.y, source.texture, source.frame);
    ghost
      .setDisplaySize(source.width, source.height)
      .setDepth(source.depth + (options.depthOffset ?? DEFAULTS.depthOffset))
      .setAlpha(alpha * (source.alpha ?? 1))
      .setBlendMode((source.blend ?? Phaser.BlendModes.NORMAL) as Phaser.BlendModes)
      .setRotation(source.rotation ?? 0);
    ghost.setFlip(source.flipX ?? false, source.flipY ?? false);
    if (source.originX !== undefined || source.originY !== undefined) {
      ghost.setOrigin(source.originX ?? 0.5, source.originY ?? 0.5);
    }
    if (source.tint !== undefined) ghost.setTint(source.tint);
    this.live.add(ghost);
    this.sweep.add(ghost, lifetimeMs + TTL_PADDING_MS, this.now());
    this.scene.tweens.add({
      targets: ghost,
      alpha: 0,
      scaleX: ghost.scaleX * (options.scaleTo ?? DEFAULTS.scaleTo),
      scaleY: ghost.scaleY * (options.scaleTo ?? DEFAULTS.scaleTo),
      duration: lifetimeMs,
      ease: options.ease ?? DEFAULTS.ease,
      onComplete: () => {
        this.live.delete(ghost);
        ghost.destroy();
      }
    });
    return ghost;
  }

  /**
   * 沿 `direction` 的**反方向**铺开一串残影：最前面的一份就是实体当前位置，
   * 越往后的越淡。用于冲刺这种「一次性位移」——不留过程，只留结果。
   */
  public burst(
    source: AfterimageSource,
    options: AfterimageOptions & { direction?: { x: number; y: number } } = {}
  ): number {
    const count = Math.max(0, Math.floor(options.count ?? DEFAULTS.count));
    const spread = options.spreadPx ?? DEFAULTS.spreadPx;
    const dir = options.direction ?? { x: 0, y: 0 };
    const len = Math.hypot(dir.x, dir.y) || 1;
    const ux = dir.x / len;
    const uy = dir.y / len;
    for (let i = 0; i < count; i += 1) {
      this.spawn(
        {
          ...source,
          x: source.x - ux * spread * i,
          y: source.y - uy * spread * i
        },
        {
          ...options,
          // 越靠后越淡：尾部自然消散，避免「一沓实体」糊在一起
          alpha: (options.alpha ?? DEFAULTS.alpha) * (1 - i / (count + 1)),
          lifetimeMs: (options.lifetimeMs ?? DEFAULTS.lifetimeMs) * (1 - i / (count + 1.4))
        }
      );
    }
    return count;
  }

  /**
   * 每帧调用：`source` 非空时按 `intervalMs` 持续留影（冲刺途中），
   * 传 `null` 停影并清零累加器。返回本帧是否生成了残影。
   */
  public update(deltaMs: number, source: AfterimageSource | null, options: AfterimageOptions = {}): boolean {
    if (!source || deltaMs <= 0) {
      this.interval = 0;
      return false;
    }
    const intervalMs = Math.max(8, options.intervalMs ?? DEFAULTS.intervalMs);
    this.interval += deltaMs;
    if (this.interval < intervalMs) return false;
    this.interval = 0;
    this.spawn(source, options);
    return true;
  }

  /** 换房/重开：立刻收掉所有存活残影。 */
  public reset(): void {
    for (const ghost of this.live) ghost.destroy();
    this.live.clear();
    this.interval = 0;
  }
}
