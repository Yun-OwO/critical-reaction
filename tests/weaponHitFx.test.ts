import { describe, expect, it, vi, beforeAll } from 'vitest';
import { P } from '../src/config/params';
import { FX_TEX, FxPool, type FxOpts } from '../src/game/utils/Fx';
import { WeaponHitFx } from '../src/game/fx/kit/WeaponHitFx';
import { FxKit } from '../src/game/fx/kit';
import { EphemeralSweep } from '../src/game/fx/EphemeralSweep';
import { FxRng } from '../src/game/visual/visualEvent';
import { beamContactPoint, beamHitSpec, bulletHitSpec, slashHitSpec, type SparkFanSpec } from '../src/game/fx/kit/specs';

/**
 * 武器命中打击反馈增强（纯视觉层）的专项测试。
 *
 * 断言纪律（docs/开发工作方式.md）：
 *  - 直接断言配方数值、粒子参数、接触点几何与场景方法的实际调用行为；
 *  - 另起一层用**真实 FxPool**（只桩掉 GPU layer 容器）跑完整个生命周期，
 *    证明命中粒子真的会进池、到期全部回收，且不泄漏槽位。
 */

interface ParticleCall { tex: string; x: number; y: number; o: FxOpts }
interface RingCall { x: number; y: number; r0: number; r1: number; tint: number; dur: number; a0: number }

function recordingPool(rich = true) {
  const particles: ParticleCall[] = [];
  const rings: RingCall[] = [];
  const po: FxOpts = {} as FxOpts;
  const fx = {
    rich,
    opts: () => ({ ...po }),
    particle: (tex: string, x: number, y: number, o: FxOpts) => {
      particles.push({ tex, x, y, o: { ...o } });
    },
    ring: (x: number, y: number, r0: number, r1: number, tint: number, dur = 0.23, a0 = 0.95) => {
      rings.push({ x, y, r0, r1, tint, dur, a0 });
    }
  };
  return { fx: fx as unknown as FxPool, particles, rings };
}

/** 有向角差（rad），把 `a - b` 归一化到 [-π, π)。 */
function angleDelta(a: number, b: number): number {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/** 断言火花扇中每根光丝的速度方向落在扇区内、大小在配置区间、且光丝长轴与速度重合。 */
function expectSparkFan(particles: ParticleCall[], count: number, angle: number, spec: SparkFanSpec): void {
  const sparks = particles.filter((p) => p.tex === FX_TEX.spark);
  expect(sparks).toHaveLength(count);
  for (const s of sparks) {
    const vx = s.o.vx ?? 0;
    const vy = s.o.vy ?? 0;
    const speed = Math.hypot(vx, vy);
    const va = Math.atan2(vy, vx);
    expect(Math.abs(angleDelta(va, angle))).toBeLessThanOrEqual(spec.spread + 1e-9);
    expect(speed).toBeGreaterThanOrEqual(spec.speedMin - 1e-6);
    expect(speed).toBeLessThanOrEqual(spec.speedMax + 1e-6);
    // 长轴沿局部 +Y（屏幕朝向 = rot + π/2）必须与速度方向重合
    expect(angleDelta((s.o.rot ?? 0) + Math.PI / 2, va)).toBeCloseTo(0, 6);
    expect(s.o.a1).toBe(0);
    expect(s.o.life ?? 0).toBeLessThanOrEqual(spec.lifeMax);
    expect(s.o.sx).toBeLessThan(0.5);
  }
}

describe('武器命中配方与接触点几何（纯函数）', () => {
  it('beamContactPoint 把目标投影到光束轴上，并钳在射线段两端内', () => {
    const mid = beamContactPoint(100, 200, 1, 0, 500, 320, 260);
    expect(mid.t).toBeCloseTo(220, 6);
    expect(mid.x).toBeCloseTo(320, 6);
    expect(mid.y).toBeCloseTo(200, 6);

    const behind = beamContactPoint(100, 200, 1, 0, 500, 40, 250);
    expect(behind).toMatchObject({ x: 100, y: 200, t: 0 });

    const beyond = beamContactPoint(100, 200, 1, 0, 500, 900, 200);
    expect(beyond.t).toBeCloseTo(500, 6);
    expect(beyond.x).toBeCloseTo(600, 6);

    // 非单位方向向量同样按长度归一化；退化方向安全回退
    const diag = beamContactPoint(0, 0, 0, 10, 100, 30, 40);
    expect(diag.t).toBeCloseTo(40, 6);
    expect(diag.y).toBeCloseTo(40, 6);
    const degenerate = beamContactPoint(5, 5, 0, 0, 100, 25, 5);
    expect(degenerate.t).toBeCloseTo(20, 6);
  });

  it('近战重击配方比普通劈砍更大、带交叉斜刃，且寿命保持短促', () => {
    const light = slashHitSpec(false);
    const heavy = slashHitSpec(true);
    expect(heavy.ringTo).toBeGreaterThan(light.ringTo);
    expect(heavy.coreS0).toBeGreaterThan(light.coreS0);
    expect(heavy.spark.count).toBeGreaterThan(light.spark.count);
    expect(heavy.spark.speedMin).toBeGreaterThan(light.spark.speedMin);
    expect(light.flareOffsets).toHaveLength(0);
    expect(heavy.flareOffsets).toHaveLength(2);
    expect(heavy.flareOffsets[0]).toBeCloseTo(-heavy.flareOffsets[1], 6);
    // 原切割亮线参数原样保留（挥砍方向线索不被削弱）
    expect(light.coreLineSx).toBeCloseTo(0.125, 6);
    expect(light.haloLineSx).toBeCloseTo(0.24, 6);
    for (const s of [light, heavy]) {
      expect(s.coreLife).toBeLessThan(0.2);
      expect(s.crossLife).toBeLessThan(0.2);
      expect(s.ringLife).toBeLessThan(0.25);
    }
  });

  it('弹体配方按强度缩放并把 NaN/Infinity/负值安全钳在配置区间内', () => {
    const b = P.fx.weaponHit.bullet;
    const primary = bulletHitSpec(b.primaryIntensity);
    const secondary = bulletHitSpec(b.secondaryIntensity);
    expect(primary.ringTo).toBeGreaterThan(secondary.ringTo);
    expect(primary.spark.count).toBeGreaterThanOrEqual(secondary.spark.count);
    expect(primary.alongS0).toBeGreaterThan(secondary.alongS0);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -5, 999]) {
      const spec = bulletHitSpec(bad);
      expect(Number.isFinite(spec.scale)).toBe(true);
      expect(spec.scale).toBeGreaterThanOrEqual(b.minIntensity);
      expect(spec.scale).toBeLessThanOrEqual(b.maxIntensity);
      expect(spec.ringTo).toBeGreaterThan(spec.ringFrom);
    }
  });
});

describe('WeaponHitFx 粒子编排行为', () => {
  it('slash 保留白芯/彩晕切线并叠加十字亮线、白热核、定向光丝扇与冲击环，寿命全部短促', () => {
    const rec = recordingPool();
    const fx = new WeaponHitFx(rec.fx, new FxRng(11));
    const angle = 0.7;
    const color = 0xff8a4c;
    fx.slash(120, 240, angle, color);

    const glows = rec.particles.filter((p) => p.tex === FX_TEX.glow);
    expect(glows.length).toBe(4);
    // 前两笔是原切割亮线：rot = angle 时局部 +Y（长轴）落在 angle + π/2（垂直挥砍方向）
    expect(glows[0]).toMatchObject({ tex: FX_TEX.glow, x: 120, y: 240 });
    expect(glows[0].o.rot).toBeCloseTo(angle, 6);
    expect(glows[0].o.tint).toBe(0xffffff);
    expect(glows[1].o.tint).toBe(color);
    for (const p of rec.particles) {
      expect(p.o.a1).toBe(0);
      expect(p.o.life).toBeLessThan(0.28);
    }
    expectSparkFan(rec.particles, P.fx.weaponHit.slash.sparkCount, angle, slashHitSpec(false).spark);
    expect(rec.rings).toHaveLength(1);
    expect(rec.rings[0].r1).toBeGreaterThan(rec.rings[0].r0);
  });

  it('slash(heavy=true) 多两笔交叉斜刃且冲击环更大、火花更多更猛', () => {
    const light = recordingPool();
    const heavy = recordingPool();
    new WeaponHitFx(light.fx, new FxRng(3)).slash(0, 0, 0, 0xfde047, false);
    new WeaponHitFx(heavy.fx, new FxRng(3)).slash(0, 0, 0, 0xfde047, true);
    expect(heavy.particles.length - light.particles.length).toBeGreaterThan(2);
    expect(heavy.rings[0].r1).toBeGreaterThan(light.rings[0].r1);
  });

  it('bullet 在弹着点按弹道方向喷跳弹火花，副弹强度低于主弹且 sparks 颗数随强度缩减', () => {
    const main = recordingPool();
    const sub = recordingPool();
    const angle = Math.PI * 0.75;
    new WeaponHitFx(main.fx, new FxRng(5)).bullet(50, 60, angle, 0x67e8f9, P.fx.weaponHit.bullet.primaryIntensity);
    new WeaponHitFx(sub.fx, new FxRng(5)).bullet(50, 60, angle, 0xa78bfa, P.fx.weaponHit.bullet.secondaryIntensity);

    const mainSpec = bulletHitSpec(P.fx.weaponHit.bullet.primaryIntensity);
    expectSparkFan(main.particles, mainSpec.spark.count, angle, mainSpec.spark);
    const mainSparks = main.particles.filter((p) => p.tex === FX_TEX.spark);
    const subSparks = sub.particles.filter((p) => p.tex === FX_TEX.spark);
    expect(mainSparks.length).toBeGreaterThan(subSparks.length);
    expect(subSparks.some((s) => s.o.tint === 0xffffff || s.o.tint === 0xa78bfa)).toBe(true);
    expect(main.rings[0].r1).toBeGreaterThan(sub.rings[0].r1);
    for (const r of [...main.rings, ...sub.rings]) {
      expect(r.dur).toBeLessThan(0.2);
    }
  });

  it('beam 只在接触点做小束低寿命反馈（颗数少于劈砍）', () => {
    const rec = recordingPool();
    new WeaponHitFx(rec.fx, new FxRng(9)).beam(300, 100, 1.2, 0xfde047);
    expectSparkFan(rec.particles, P.fx.weaponHit.beam.sparkCount, 1.2, beamHitSpec().spark);
    expect(P.fx.weaponHit.beam.sparkCount).toBeLessThan(P.fx.weaponHit.slash.sparkCount);
    expect(rec.rings[0].dur).toBeLessThan(0.2);
  });

  it('低配/高负载档（rich=false）火花颗数减半，同种子输出完全可复现且不读 Math.random', () => {
    const a = recordingPool(false);
    const b = recordingPool(false);
    const spy = vi.spyOn(Math, 'random');
    try {
      new WeaponHitFx(a.fx, new FxRng(42)).slash(0, 0, 0.2, 0xfde047);
      new WeaponHitFx(b.fx, new FxRng(42)).slash(0, 0, 0.2, 0xfde047);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(a.particles).toEqual(b.particles);
    const sparks = a.particles.filter((p) => p.tex === FX_TEX.spark);
    expect(sparks).toHaveLength(Math.ceil(P.fx.weaponHit.slash.sparkCount / 2));
  });

  it('装配进 FxKit 后用真实 FxPool 跑完生命周期：粒子入池且全部自然回收、无残留', () => {
    const members: Array<{ alpha?: number; scaleX?: number }> = [];
    const layer = {
      setDepth() { return this; },
      setBlendMode() { return this; },
      addMember: (m: { alpha?: number }) => { members.push({ ...m }); },
      editMember: (i: number, m: { alpha: number; scaleX: number }) => { members[i] = { alpha: m.alpha, scaleX: m.scaleX }; }
    };
    const scene = { add: { spriteGPULayer: () => layer, circle: () => { throw new Error('WeaponHitFx 不应新建圆片显示对象'); } } };
    const pool = new FxPool(scene as never);
    pool.setBudget(800, 1);
    const kit = new FxKit({
      scene: scene as never,
      sweep: new EphemeralSweep(),
      now: () => 0,
      rng: new FxRng(7),
      fxPool: pool,
      camera: () => null,
      baseZoom: () => 1,
      shakeEnabled: () => false
    });
    expect(kit.weaponHit).toBeInstanceOf(WeaponHitFx);

    kit.weaponHit.slash(200, 100, 0.3, 0xff8a4c, true);
    kit.weaponHit.bullet(220, 100, 0.3, 0xff8a4c, 1);
    kit.weaponHit.beam(230, 100, 0.3, 0xff8a4c);
    const spawned = pool.activeCount;
    expect(spawned).toBeGreaterThan(40);

    // 推进 1s（模拟多次 update 步进）：所有粒子寿命 ≤0.26s，必须全部出列且缓冲清零
    for (let i = 0; i < 20; i += 1) pool.update(50);
    expect(pool.activeCount).toBe(0);
    expect(members.every((m) => m.alpha === 0 || m.scaleX === 0)).toBe(true);
    pool.clear();
  });
});

describe('GameScene 命中点接线（行为验证，不改玩法结算）', () => {
  let Scene: new () => unknown;
  beforeAll(async () => {
    Scene = (await import('../src/game/scenes/GameScene')).GameScene;
  }, 60_000);

  it('impactHitAt 委派给 weaponHit.slash 并透传轻重档', () => {
    const slash = vi.fn();
    const scene = Object.assign(new Scene() as object, {
      fxKit: { weaponHit: { slash } },
      fx: { opts: () => { throw new Error('不应再绕过 FxKit 直接改 FxPool 选项'); } }
    }) as unknown as { impactHitAt(x: number, y: number, a: number, c: number, h?: boolean): void };
    scene.impactHitAt(10, 20, 0.5, 0xfde047);
    scene.impactHitAt(30, 40, 1.2, 0xff8a4c, true);
    expect(slash).toHaveBeenNthCalledWith(1, 10, 20, 0.5, 0xfde047, false);
    expect(slash).toHaveBeenNthCalledWith(2, 30, 40, 1.2, 0xff8a4c, true);
  });

  it('updateProjectiles 命中普通敌人与 Boss 时在接触点触发 bullet 特效，且不改 registerHit/hitBoss/confirmStrike 次数', () => {
    const bullet = vi.fn();
    const registerHit = vi.fn();
    const hitBoss = vi.fn();
    const confirmStrike = vi.fn();
    const enemy = { view: { x: 200, y: 100, visible: true, displayWidth: 40 }, orbit: false, enteredCombat: true };
    const projectile = { x: 200, y: 100, vx: 720, vy: 0, target: enemy, bossTarget: false, color: 0xfde047, r: 5, primary: true };
    const scene = Object.assign(new Scene() as object, {
      fxKit: { weaponHit: { bullet } },
      projectiles: [projectile],
      enemies: [enemy],
      boss: { view: { x: 200, y: 100, visible: true } },
      boonAoeMult: 1,
      worldWidth: 1000,
      worldHeight: 1000,
      registerHit,
      hitBoss,
      confirmStrike,
      oxidizeInteraction: vi.fn(),
      reduceInteraction: vi.fn()
    }) as unknown as { updateProjectiles(dt: number): void; projectiles: unknown[]; enemies: unknown[] };

    scene.updateProjectiles(0.016);
    expect(registerHit).toHaveBeenCalledTimes(1);
    expect(confirmStrike).toHaveBeenCalledTimes(1);
    expect(confirmStrike).toHaveBeenCalledWith('light');
    expect(bullet).toHaveBeenCalledTimes(1);
    expect(bullet.mock.calls[0][0]).toBe(200);
    expect(bullet.mock.calls[0][1]).toBe(100);
    expect(bullet.mock.calls[0][2]).toBeCloseTo(0, 6);
    expect(bullet.mock.calls[0][4]).toBe(P.fx.weaponHit.bullet.primaryIntensity);
    expect(scene.projectiles).toHaveLength(0);

    // Boss 命中分支（无敌人时）同样给命中反馈，hitBoss 仍只结算一次
    scene.enemies.length = 0;
    scene.projectiles.push({ ...projectile, target: null, bossTarget: true });
    scene.updateProjectiles(0.016);
    expect(hitBoss).toHaveBeenCalledTimes(1);
    expect(bullet).toHaveBeenCalledTimes(2);
    expect(bullet.mock.calls[1][4]).toBe(P.fx.weaponHit.bullet.primaryIntensity);

    // 多重副弹（无 primary）传 secondaryIntensity，且不给 confirmStrike
    scene.projectiles.push({ ...projectile, primary: false, bossTarget: true });
    scene.updateProjectiles(0.016);
    expect(bullet.mock.calls[2][4]).toBe(P.fx.weaponHit.bullet.secondaryIntensity);
    expect(confirmStrike).toHaveBeenCalledTimes(2);
  });
});
