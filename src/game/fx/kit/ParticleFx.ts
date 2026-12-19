/**
 * 粒子配方组件（ParticleFx）。
 *
 * `FxPool` 是**引擎**（槽位复用、逐粒子积分、GPU 批量绘制），本组件是**调色板**：
 * 把「命中迸屑 / 电子增减 / 伤害分档 / 死亡破碎」这些已经调好的参数组合
 * 从 GameScene 的私有方法里搬出来，变成一个可复用、可单测（注入假 FxPool）的接口。
 *
 * 为什么不做成事件路由：粒子是**瞬发**的，一发就没，没有生命周期需要门控；
 * 每个调用点都知道自己要什么形状。事件总线只会多一层间接。
 *
 * 数值必须与迁移前逐字一致 —— 这些参数是长期手感调校的结果，
 * 组件化的目的是收敛，不是顺手改手感。
 */

import { FX_TEX, type FxPool } from '../../utils/Fx';
import { P } from '../../../config/params';

/** 破碎扩散的尺寸倍率：把「散布半径」与「单粒尺寸」分开调。 */
export const SHATTER_SPREAD_SCALE = P.fx.shatterSpreadScale;
/** 破碎单粒尺寸：0.9 → 1.27（面积翻倍，见 GameScene 顶部注释）。 */
export const SHATTER_PARTICLE_SCALE = 0.9 * Math.SQRT2;

export interface ShatterOptions {
  size?: number;
  speed?: number;
  life?: number;
  up?: number;
}

/** 表现层随机源（与战斗 `rng` 分离）。 */
export interface FxRandom {
  between(min: number, max: number): number;
}

export class ParticleFx {
  public constructor(
    private readonly fx: FxPool,
    private readonly rng: FxRandom
  ) {}

  /**
   * 飘字替代物：在 (x, y) 迸出一簇粒子。
   * strength=1 常规（约 4 粒，寿命 ≤0.26s）；strength≥2 强事件（约 9 粒 + 白色棱屑）。
   */
  public pop(x: number, y: number, color: number, strength = 1): void {
    const strong = strength >= 2;
    this.fx.burst(x, y, strong ? 34 : 22, strong ? 9 : 4, color, {
      tex: FX_TEX.spark,
      size: strong ? 0.8 : 0.5,
      speed: strong ? 3.0 : 2.2,
      up: strong ? 24 : 12,
      life: strong ? 0.34 : 0.26,
      g: 400
    });
    if (strong) {
      // 强事件再叠一圈白色棱屑，读作「事件爆开」而不是普通数值跳动
      this.fx.burst(x, y, 20, 3, 0xffffff, { tex: FX_TEX.shard, size: 0.4, speed: 1.8, life: 0.2, g: 300 });
    }
  }

  /**
   * 电子增减反馈：正向上迸、负向下沉，靠方向与颜色区分，不写文字。
   * `|delta| >= 4` 视为强事件。
   */
  public electron(x: number, y: number, delta: number, color: number): void {
    if (delta === 0) return;
    const strong = Math.abs(delta) >= 4;
    // 相邻反馈横向错开，避免同点堆叠成一根竖柱
    this.fx.burst(x + this.rng.between(-10, 10), y, strong ? 26 : 18, strong ? 7 : 4, color, {
      tex: strong ? FX_TEX.shard : FX_TEX.spark,
      size: strong ? 0.65 : 0.45,
      speed: strong ? 2.8 : 2.0,
      up: delta > 0 ? 18 : -14,
      life: strong ? 0.32 : 0.24,
      g: delta > 0 ? 300 : 700
    });
  }

  /**
   * 命中反馈（替代伤害飘字）。按**本次实际移除的电子颗数**分档：
   * >=3 大额（破层/重击/暴击），2 中额，1 小额。
   */
  public impact(x: number, y: number, amount: number, tint: number): void {
    const tier = amount >= 3 ? 3 : amount >= 2 ? 2 : 1;
    this.fx.burst(x, y, tier === 3 ? 46 : tier === 2 ? 34 : 24, tier === 3 ? 10 : tier === 2 ? 7 : 4, tint, {
      tex: FX_TEX.shard,
      size: tier === 3 ? 0.7 : tier === 2 ? 0.55 : 0.42,
      speed: 2.6,
      up: 0.5,
      g: 900,
      life: tier === 3 ? 0.4 : 0.28,
      a0: 1,
      a1: 0
    });
    if (tier >= 2) {
      // 中/大额命中额外给一撮白色火花，和「疼」的量级对上
      this.fx.burst(x, y, 20, tier === 3 ? 5 : 3, 0xffffff, {
        tex: FX_TEX.spark, size: 0.5, speed: 2.4, up: 0.4, g: 500, life: 0.2, a0: 1, a1: 0
      });
    }
  }

  /** 通用破碎：一片向外抛的棱屑（死亡、撞墙、道具损坏共用）。 */
  public shatter(x: number, y: number, tint: number, n = 14, options: ShatterOptions = {}): void {
    this.fx.burst(x, y, (options.size ?? 84) * SHATTER_SPREAD_SCALE, n, tint, {
      tex: FX_TEX.shard,
      speed: options.speed ?? 2.6,
      up: options.up ?? 0.45,
      g: 900,
      life: options.life ?? 0.5,
      size: SHATTER_PARTICLE_SCALE,
      a0: 1,
      a1: 0
    });
  }

  /**
   * 定向碎片锥：沿 `angle` 扇出一束长条状棱屑（空爆/破片的方向感）。
   *
   * 与 `shatter` 的分工：`shatter` 回答「这里碎了」，本方法回答「是被什么东西
   * 从哪个方向掀开的」—— 全向碎片只能读出位置，定向锥才能读出**受力方向**。
   */
  public debrisCone(
    x: number,
    y: number,
    angle: number,
    spread: number,
    count: number,
    tint: number,
    options: ShatterOptions = {}
  ): void {
    this.fx.sparkCone(x, y, angle, spread, count, tint, {
      tex: FX_TEX.shard,
      size: options.size ?? 96,
      speed: options.speed ?? 3.4,
      g: 900,
      life: options.life ?? 0.42
    });
  }

  /**
   * 尘埃团：慢、轻、寿命长。爆发类特效缺的从来不是更多亮度，而是**体积** ——
   * 火花负责「快」，尘埃负责「重」。因此这里单独走 `particle()`（而不是 `burst()`）：
   * `burst()` 固定 a0=1 且写死 drag，尘埃需要一个很低的起始不透明度。
   */
  public dust(x: number, y: number, count: number, tint: number, options: ShatterOptions = {}): void {
    const base = options.size ?? 120;
    const speed = options.speed ?? 0.6;
    const life = options.life ?? 1.0;
    const q = Math.max(1, Math.round(count));
    for (let i = 0; i < q; i += 1) {
      const a = this.rng.between(0, Math.PI * 2);
      const v = base * speed * this.rng.between(0.4, 1.1);
      this.fx.particle(
        FX_TEX.glow,
        x + this.rng.between(-base * 0.15, base * 0.15),
        y + this.rng.between(-base * 0.12, base * 0.12),
        {
          tint,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v * 0.6 - base * 0.12,
          // 轻微负重力 + 强阻力：被掀起后悬停回落，不是匀速直线飞走
          g: -18,
          drag: 2.2,
          life: life * this.rng.between(0.7, 1.3),
          s0: (base / 64) * 0.5,
          s1: (base / 64) * 0.95,
          a0: 0.26,
          a1: 0,
          spin: this.rng.between(-1, 1)
        }
      );
    }
  }

  /**
   * 击杀破碎：主碎屑 + 少量亮色晶体闪一下（避免整批发闷）。
   * 精英怪由调用方传入更多片数（26 vs 16）与更多亮晶（6 vs 4）
   * —— 数量而不是体积表达「更强」。
   */
  public deathBurst(
    x: number,
    y: number,
    tint: number,
    shards: number,
    sparkles: number,
    options: ShatterOptions = {}
  ): void {
    this.shatter(x, y, tint, shards, options);
    this.fx.burst(x, y, 64 * SHATTER_SPREAD_SCALE, sparkles, 0xd8f4ff, {
      tex: FX_TEX.shard,
      speed: 3.1,
      up: 0.8,
      g: 700,
      life: 0.32,
      size: 0.6 * Math.SQRT2,
      a0: 0.95,
      a1: 0
    });
  }
}
