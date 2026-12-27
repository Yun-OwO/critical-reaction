/**
 * 武器命中打击反馈组件（WeaponHitFx）。
 *
 * 只负责「命中那一瞬画面上多出什么」，**不触碰**伤害、击退、顿帧、屏震与音效：
 * 那些继续由 `registerHit` / `hitBoss` / `confirmStrike` / `applyFeedback` 各自负责。
 *
 * 为什么强化命中特效全部走共享 `FxPool`（而不是每次新建 Graphics + tween）：
 *  - 双时钟下 `FxPool.update` 在命中定格早退**之前**推进 —— 顿帧锁住敌人身体的
 *    同一帧里，火花/冲击环/白热核仍在绽放，正是「命中帧」最出效果的时刻；
 *  - 粒子槽位池化复用 + 复用 `fx.opts()` 共享选项对象，运行期零分配、无 tween 残留，
 *    寿命全部 ≤0.26s，换房/清场天然不会留下孤儿对象；
 *  - 低配档按 `fx.rich` 把光丝颗数砍半，`FxPool` 自身还会叠加尺寸缩放与预算上限。
 *
 * 形状分层（最小可读组合，不靠堆亮度）：
 *  1. 白热核 + 十字亮线：告诉玩家「打在这一点」，中心最亮、瞬时淡出不拖尾；
 *  2. 定向光丝火花扇：用 `FX_TEX.spark` 12px 光丝贴图，长轴严格沿速度方向飞出，
 *     直接把 px/s 速度、缩放起止值与阻力交给参数（不走 `sparkCone` 的 `size×speed`
 *     复合倍率与 0.08 尾缩——后者实测在 60ms 时只剩中心小圆点，看不出喷射）；
 *  3. 冲击环（`ring`）：一圈快速扩张的细环把爆发边界推出去，拉出体积；
 *  4. 近战额外保留原「切割亮线」（垂直挥砍方向的白芯 + 模式色光晕），
 *     重击再加两笔交叉斜刃，让旋斩命中一眼区别于普攻。
 *
 * 方向约定（与 `FxPool` 内 `rot + π/2` 屏幕朝向一致）：
 *  - 局部 +Y 是光丝长轴，故让光丝顺着速度角 `a` 飞时写 `rot = a - π/2`，
 *    此时屏幕朝向 `rot + π/2 = a`，速度与视觉长轴精确重合；
 *  - 写 `rot = angle` 则得到垂直于 `angle` 的切线（平行刀刃）。
 */

import { FX_TEX, type FxPool } from '../../utils/Fx';
import { beamHitSpec, bulletHitSpec, slashHitSpec, type SparkFanSpec } from './specs';

/** 纯表现随机源（由 `FxKit` 注入种子化的 `FxRng`，回放可复现，不进 `Math.random`）。 */
export interface WeaponHitRandom {
  real(min: number, max: number): number;
  chance(p: number): boolean;
}

export class WeaponHitFx {
  public constructor(
    private readonly fx: FxPool,
    private readonly rng: WeaponHitRandom
  ) {}

  /** 沿 `angle ± spread` 扇区发射长轴对齐速度的光丝火花（共享 `fx.opts()`，零分配）。 */
  private sparkFan(x: number, y: number, angle: number, color: number, s: SparkFanSpec): void {
    const count = this.fx.rich ? s.count : Math.ceil(s.count / 2);
    for (let i = 0; i < count; i += 1) {
      const a = angle + this.rng.real(-s.spread, s.spread);
      const v = this.rng.real(s.speedMin, s.speedMax);
      const size = this.rng.real(s.sizeMin, s.sizeMax);
      const life = this.rng.real(s.lifeMin, s.lifeMax);
      const o = this.fx.opts();
      o.tint = this.rng.chance(s.whiteChance) ? 0xffffff : color;
      o.rot = a - Math.PI / 2;
      o.vx = Math.cos(a) * v;
      o.vy = Math.sin(a) * v;
      o.g = s.gravity;
      o.drag = s.drag;
      o.life = life;
      o.s0 = size;
      o.s1 = size * s.taper;
      o.sx = s.squashX;
      o.a0 = 0.95;
      o.a1 = 0;
      this.fx.particle(FX_TEX.spark, x, y, o);
    }
  }

  /**
   * 近战劈砍命中（普攻与旋斩共用入口，`heavy` 区分轻重表现）。
   * `angle` 为挥砍朝向，`color` 为当前模式主色（氧化橙 / 还原黄）。
   */
  public slash(x: number, y: number, angle: number, color: number, heavy = false): void {
    const spec = slashHitSpec(heavy);

    // 1) 既有切割亮线原样保留（白芯 + 彩色光晕）
    const lineCore = this.fx.opts();
    lineCore.tint = 0xffffff;
    lineCore.rot = angle;
    lineCore.sx = spec.coreLineSx;
    lineCore.s0 = spec.coreLineS0;
    lineCore.s1 = spec.coreLineS1;
    lineCore.a0 = 1;
    lineCore.a1 = 0;
    lineCore.life = spec.lineLife;
    this.fx.particle(FX_TEX.glow, x, y, lineCore);

    const lineHalo = this.fx.opts();
    lineHalo.tint = color;
    lineHalo.rot = angle;
    lineHalo.sx = spec.haloLineSx;
    lineHalo.s0 = spec.haloLineS0;
    lineHalo.s1 = spec.haloLineS1;
    lineHalo.a0 = 0.7;
    lineHalo.a1 = 0;
    lineHalo.life = spec.lineLife;
    this.fx.particle(FX_TEX.glow, x, y, lineHalo);

    // 2) 十字亮线：垂直于切线那一轴（顺着受力方向），让单根切线读成「星芒命中」
    const cross = this.fx.opts();
    cross.tint = 0xffffff;
    cross.rot = angle - Math.PI / 2;
    cross.sx = spec.crossSx;
    cross.s0 = spec.crossS0;
    cross.s1 = spec.crossS1;
    cross.a0 = 0.95;
    cross.a1 = 0;
    cross.life = spec.crossLife;
    this.fx.particle(FX_TEX.glow, x, y, cross);

    // 3) 重击交叉斜刃：±偏角两笔模式色亮痕，多目标旋斩时形成明确的方向星爆
    for (const offset of spec.flareOffsets) {
      const flare = this.fx.opts();
      flare.tint = color;
      flare.rot = angle + offset;
      flare.sx = spec.crossSx;
      flare.s0 = spec.flareS0;
      flare.s1 = spec.flareS0 * 1.25;
      flare.a0 = 0.85;
      flare.a1 = 0;
      flare.life = spec.crossLife;
      this.fx.particle(FX_TEX.glow, x, y, flare);
    }

    // 4) 白热命中核（瞬时微扩 + 快速淡出）
    const core = this.fx.opts();
    core.tint = 0xffffff;
    core.s0 = spec.coreS0;
    core.s1 = spec.coreS0 * 1.35;
    core.a0 = 0.9;
    core.a1 = 0;
    core.life = spec.coreLife;
    this.fx.particle(FX_TEX.glow, x, y, core);

    // 5) 前向定向光丝火花扇
    this.sparkFan(x, y, angle, color, spec.spark);

    // 6) 冲击环（像素半径参数，池内单颗粒子完成）
    this.fx.ring(x, y, spec.ringFrom, spec.ringTo, color, spec.ringLife, 0.85);
  }

  /**
   * 弹体命中反馈：主弹 `intensity` 传 `P.fx.weaponHit.bullet.primaryIntensity`，
   * 多重祝福副弹传 `secondaryIntensity`，避免弹幕密集时画面过曝。
   * `angle` 为弹体飞行方向（`Math.atan2(vy, vx)`），`x/y` 取弹体接触坐标。
   */
  public bullet(x: number, y: number, angle: number, color: number, intensity?: number): void {
    const spec = bulletHitSpec(intensity);

    // 白热核 + 沿弹道/垂直弹道的十字星芒
    const core = this.fx.opts();
    core.tint = 0xffffff;
    core.s0 = spec.coreS0;
    core.s1 = spec.coreS0 * 1.4;
    core.a0 = 0.95;
    core.a1 = 0;
    core.life = spec.coreLife;
    this.fx.particle(FX_TEX.glow, x, y, core);

    const along = this.fx.opts();
    along.tint = 0xffffff;
    along.rot = angle - Math.PI / 2;
    along.sx = spec.alongSx;
    along.s0 = spec.alongS0;
    along.s1 = spec.alongS0 * 1.3;
    along.a0 = 1;
    along.a1 = 0;
    along.life = spec.crossLife;
    this.fx.particle(FX_TEX.glow, x, y, along);

    const cross = this.fx.opts();
    cross.tint = color;
    cross.rot = angle;
    cross.sx = spec.crossSx;
    cross.s0 = spec.crossS0;
    cross.s1 = spec.crossS0 * 1.25;
    cross.a0 = 0.85;
    cross.a1 = 0;
    cross.life = spec.crossLife;
    this.fx.particle(FX_TEX.glow, x, y, cross);

    // 跳弹光丝扇：顺着子弹打进来的方向继续飞溅
    this.sparkFan(x, y, angle, color, spec.spark);
    this.fx.ring(x, y, spec.ringFrom, spec.ringTo, color, spec.ringLife, 0.85);
  }

  /**
   * 激光灼伤接触点反馈：调用方传 `beamContactPoint` 算出的光束表面坐标，
   * 只在伤害 tick 触发（低频），火花沿光束前向喷溅。
   */
  public beam(x: number, y: number, angle: number, color: number): void {
    const spec = beamHitSpec();
    const core = this.fx.opts();
    core.tint = 0xffffff;
    core.s0 = spec.coreS0;
    core.s1 = spec.coreS0 * 1.25;
    core.a0 = 0.85;
    core.a1 = 0;
    core.life = spec.coreLife;
    this.fx.particle(FX_TEX.glow, x, y, core);

    this.sparkFan(x, y, angle, color, spec.spark);
    this.fx.ring(x, y, spec.ringFrom, spec.ringTo, color, spec.ringLife, 0.7);
  }
}
