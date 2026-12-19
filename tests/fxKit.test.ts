import { describe, expect, it, vi } from 'vitest';
import {
  flySchedule,
  glintSpec,
  scaleBurstCount,
  tierDurationMs,
  trailIntervalMs
} from '../src/game/fx/kit/specs';
import { VisualDirector } from '../src/game/fx/kit/VisualDirector';
import { FxKit } from '../src/game/fx/kit';
import { EphemeralSweep } from '../src/game/fx/EphemeralSweep';
import { FxRng } from '../src/game/visual/visualEvent';
import { TrailFx } from '../src/game/fx/kit/TrailFx';
import { AfterimageFx } from '../src/game/fx/kit/AfterimageFx';
import { ShockFx } from '../src/game/fx/kit/ShockFx';
import type { VisualEventDraft } from '../src/game/visual/visualEvent';

/**
 * 表现组件化（m00219）的单元测试。
 *
 * 断言纪律（对齐 `开发工作方式.md`）：只断言**可执行的行为与数值**，
 * 不做「源码里出现过某常量」这类正则断言 —— 那类测试抓不到回归。
 */

describe('表现配方 specs', () => {
  it('辉光半径被档位包围直径预算钳制', () => {
    // G0 允许的包围直径 = 0.2 × 视口短边；720 → 144px 上限
    expect(glintSpec('G0', 500, 720).radius).toBeCloseTo(144, 6);
    expect(glintSpec('G0', 500, 400).radius).toBeCloseTo(80, 6);
    // G3 上限 = 1.4 × 720 = 1008，常规半径不受影响
    expect(glintSpec('G3', 56, 720).radius).toBe(56);
    // 下限兜底：不接受 0/负半径
    expect(glintSpec('G0', 0, 720).radius).toBe(8);
  });

  it('辉光时长由档位峰值时长推导，且不低于 90ms', () => {
    // G1 峰值 0.08s → 80ms × (1.6 + 0.8×1) = 192ms
    expect(glintSpec('G1', 40, 720, 1).durationMs).toBe(192);
    // 强度越高收尾越长
    expect(glintSpec('G1', 40, 720, 0.25).durationMs).toBeLessThan(
      glintSpec('G1', 40, 720, 1).durationMs
    );
    // 极低强度也不会短到看不见
    expect(glintSpec('G0', 40, 720, 0).durationMs).toBeGreaterThanOrEqual(90);
  });

  it('粒子数按档位预算钳制，预算收紧时宁少不超', () => {
    expect(scaleBurstCount(100, 'G0')).toBe(24);
    expect(scaleBurstCount(100, 'G3')).toBe(100);
    // 强度缩放在 0.25 处封底（避免一次强事件把粒子砍到看不见）
    expect(scaleBurstCount(100, 'G3', 0)).toBe(25);
  });

  it('飞行队列的延迟逐颗递增、时长一致、总数正确', () => {
    const schedule = flySchedule(5, 260, 45);
    expect(schedule).toHaveLength(5);
    expect(schedule[0]).toEqual({ delayMs: 0, durationMs: 260 });
    expect(schedule[4]).toEqual({ delayMs: 180, durationMs: 260 });
    expect(schedule.every((s) => s.durationMs === 260)).toBe(true);
    expect(flySchedule(0, 260, 45)).toHaveLength(0);
  });

  it('拖尾间隔只做速度门槛与下限，不做「越快越密」', () => {
    // 未超过阈值 ⇒ 不生成
    expect(trailIntervalMs(45, 80, 80)).toBe(0);
    expect(trailIntervalMs(45, 81, 80)).toBe(45);
    // 高速下节奏保持不变（改造前就是固定 45ms，组件化不偷偷改手感）
    expect(trailIntervalMs(45, 600, 80)).toBe(45);
    // 但过小的基础间隔会被 24ms 下限顶住
    expect(trailIntervalMs(5, 300, 80)).toBe(24);
  });

  it('档位时长随档位递增', () => {
    expect(tierDurationMs('G0')).toBeLessThan(tierDurationMs('G3'));
  });
});

describe('表现总监 VisualDirector', () => {
  interface Recorded {
    death: unknown[][];
    stream: unknown[][];
    pop: unknown[][];
    ring: unknown[][];
    blast: unknown[][];
  }

  function makeDirector() {
    const rec: Recorded = { death: [], stream: [], pop: [], ring: [], blast: [] };
    const sinks = {
      glint: {
        pop: (...args: unknown[]) => {
          rec.pop.push(args);
          return null;
        },
        ring: (...args: unknown[]) => {
          rec.ring.push(args);
          return null;
        }
      },
      fly: { stream: (...args: unknown[]) => rec.stream.push(args) },
      particles: { deathBurst: (...args: unknown[]) => rec.death.push(args) },
      shock: { blast: (...args: unknown[]) => rec.blast.push(args) },
      camera: {}
    };
    // 只用到部分 sink，构造签名要求齐全 —— 用 unknown 断言避免为测试扩张类型
    const director = new VisualDirector(sinks as never);
    return { director, rec };
  }

  function draft(over: Partial<VisualEventDraft> & Pick<VisualEventDraft, 'kind'>): VisualEventDraft {
    return {
      eventId: `e-${Math.random()}`,
      entityId: 'world',
      runId: 'run-1',
      roomId: 'room-1',
      phase: 'hit',
      world: { x: 100, z: 200, height: 0 },
      direction: 0,
      mode: 'oxidized',
      intensity: 1,
      startTime: 0,
      duration: 0.4,
      ...over
    };
  }

  it('同 eventId 重复投递只生效一次（去重闸门）', () => {
    const { director, rec } = makeDirector();
    const e = draft({ kind: 'world.enemy.death', eventId: 'dup-1' });
    expect(director.emit(e)).toBe(true);
    expect(director.emit(e)).toBe(false);
    expect(rec.death).toHaveLength(1);
  });

  it('击杀事件把世界坐标与精英档位映射到破碎粒子参数', () => {
    const { director, rec } = makeDirector();
    director.emit(draft({ kind: 'world.enemy.death', data: { tint: 0xff8800, elite: true } }));
    const args = rec.death[0];
    // x 取自 world.x，y 取自 world.z（gameplay y 是平面深度轴）
    expect(args[0]).toBe(100);
    expect(args[1]).toBe(200);
    expect(args[2]).toBe(0xff8800);
    expect(args[3]).toBe(26);
    expect(args[4]).toBe(6);
    expect(args[5]).toEqual({ size: 96, life: 0.55, up: 0.5 });
  });

  it('击杀事件缺省取色为灰蓝，普通怪用低档数量', () => {
    const { director, rec } = makeDirector();
    director.emit(draft({ kind: 'world.enemy.death' }));
    expect(rec.death[0][2]).toBe(0x8a94a6);
    expect(rec.death[0][3]).toBe(16);
    expect(rec.death[0][4]).toBe(4);
  });

  it('电子转移事件从 data 读目标点，缺目标点则静默跳过', () => {
    const { director, rec } = makeDirector();
    const base = { kind: 'world.electron.transfer' as const };
    director.emit(draft({ ...base, data: { toX: 10, toY: 20, count: 3, color: 0x123456 } }));
    expect(rec.stream).toHaveLength(1);
    const [from, to, options] = rec.stream[0] as [unknown, { x: number; y: number }, Record<string, unknown>];
    expect(from).toEqual({ x: 100, y: 200, height: 0 });
    expect(to).toEqual({ x: 10, y: 20 });
    expect(options.count).toBe(3);
    expect(options.color).toBe(0x123456);
    // 电子流必须保持原样：不淡入、不缩小（改造前 alpha=1 且无缩放）
    expect(options.alpha).toBe(1);
    expect(options.endScale).toBe(1);

    director.emit(draft({ ...base, eventId: 'no-target' }));
    expect(rec.stream).toHaveLength(1);
  });

  it('玩家受击使用固定白闪参数，与改造前手调值一致', () => {
    const { director, rec } = makeDirector();
    director.emit(draft({ kind: 'player.hurt' }));
    const [, , color, radius, , options] = rec.pop[0] as [
      number,
      number,
      number,
      number,
      string,
      Record<string, unknown>
    ];
    expect(color).toBe(0xffffff);
    expect(radius).toBe(56);
    expect(options.alpha).toBe(0.4);
    expect(options.durationMs).toBe(120);
    expect(options.scaleTo).toBe(1.3);
    expect(options.depth).toBe(5);
  });

  it('未接线的 kind 静默忽略（表现缺失不应中断战斗）', () => {
    const { director, rec } = makeDirector();
    expect(director.emit(draft({ kind: 'boss.phase' }))).toBe(true);
    expect(rec.pop).toHaveLength(0);
    expect(rec.death).toHaveLength(0);
  });

  it('一段冲刺只放小气环，二段冲刺改放空爆（并把方向带进冲击波）', () => {
    const { director, rec } = makeDirector();
    director.emit(draft({ kind: 'player.dash', data: { second: 0, tint: 0x67e8f9, dirX: 1, dirY: 0 } }));
    expect(rec.ring).toHaveLength(1);
    expect(rec.blast).toHaveLength(0);
    // 一段环：12 → 46px、220ms、半透明
    const [, , from, to, , ringOptions] = rec.ring[0] as [number, number, number, number, number, Record<string, unknown>];
    expect([from, to]).toEqual([12, 46]);
    expect(ringOptions.durationMs).toBe(220);

    director.emit(draft({
      kind: 'player.dash', eventId: 'dash-2', data: { second: 1, tint: 0x67e8f9, dirX: 0, dirY: -1 }
    }));
    expect(rec.blast).toHaveLength(1);
    expect(rec.ring).toHaveLength(1);
    const [bx, by, blastOptions] = rec.blast[0] as [number, number, Record<string, unknown>];
    expect([bx, by]).toEqual([100, 200]);
    expect(blastOptions.direction).toEqual({ x: 0, y: -1 });
    expect(blastOptions.color).toBe(0x67e8f9);
    expect(blastOptions.intensity).toBe(1);
  });

  it('reset 后同一 eventId 可以再次生效（换局重来）', () => {
    const { director, rec } = makeDirector();
    const e = draft({ kind: 'world.enemy.death', eventId: 'again' });
    director.emit(e);
    director.emit(e);
    director.reset();
    expect(director.emit(e)).toBe(true);
    expect(rec.death).toHaveLength(2);
  });
});

describe('移动残影 TrailFx', () => {
  function makeHarness() {
    const spawned: Array<{ x: number; y: number; depth: number; destroyed: boolean }> = [];
    const sweepEntries: number[] = [];
    const image = (x: number, y: number) => {
      const ghost = {
        x,
        y,
        scale: 1,
        destroyed: false,
        setDisplaySize() {
          return ghost;
        },
        setAlpha() {
          return ghost;
        },
        setTint() {
          return ghost;
        },
        setBlendMode() {
          return ghost;
        },
        setDepth(d: number) {
          ghost.depth = d;
          return ghost;
        },
        destroy() {
          ghost.destroyed = true;
        },
        depth: 0
      };
      spawned.push(ghost);
      return ghost;
    };
    const scene = {
      add: { image },
      tweens: { add: vi.fn() }
    };
    const sweep = { add: (_o: unknown, _ttl: number, _now: number) => sweepEntries.push(_ttl) };
    const trail = new TrailFx(scene as never, sweep as never, () => 0);
    return { trail, spawned, sweepEntries };
  }

  it('低于速度阈值时既不生成也清空累计计时', () => {
    const { trail, spawned } = makeHarness();
    const source = { x: 1, y: 2, depth: 5, tint: 0xffffff };
    expect(trail.update(45, 80, source)).toBe(false);
    // 先在阈值以上攒一段时间，再掉到阈值下：累计必须清零
    expect(trail.update(40, 200, source)).toBe(false);
    expect(trail.update(45, 80, source)).toBe(false);
    // 若未清零，这里会立刻生成一张
    expect(trail.update(5, 200, source)).toBe(false);
    expect(spawned).toHaveLength(0);
  });

  it('按固定间隔产出残影，间隔不随速度变化', () => {
    const { trail, spawned } = makeHarness();
    const source = { x: 1, y: 2, depth: 5, tint: 0xffffff };
    expect(trail.update(44, 200, source)).toBe(false);
    expect(trail.update(2, 200, source)).toBe(true);
    expect(spawned).toHaveLength(1);
    // 高速下仍是 45ms 节奏
    expect(trail.update(44, 900, source)).toBe(false);
    expect(trail.update(2, 900, source)).toBe(true);
    expect(spawned).toHaveLength(2);
  });

  it('残影深度取来源深度 + 偏移，并按 fadeMs+余量登记兜底回收', () => {
    const { trail, spawned, sweepEntries } = makeHarness();
    trail.update(50, 300, { x: 7, y: 8, depth: 12, tint: 0xff0000 });
    expect(spawned[0].depth).toBe(11);
    expect(sweepEntries[0]).toBe(140 + 200);
  });

  it('source 为 null 时清空计时（冲刺结束后残影立即停）', () => {
    const { trail, spawned } = makeHarness();
    expect(trail.update(40, 300, { x: 0, y: 0, depth: 1, tint: 0xffffff })).toBe(false);
    expect(trail.update(40, 300, null)).toBe(false);
    expect(trail.update(40, 300, { x: 0, y: 0, depth: 1, tint: 0xffffff })).toBe(false);
    expect(spawned).toHaveLength(0);
  });
});

describe('冲刺残影 AfterimageFx', () => {
  interface FakeGhost {
    x: number;
    y: number;
    texture: string;
    frame?: string;
    alpha: number;
    depth: number;
    rotation: number;
    displayW: number;
    displayH: number;
    tint?: number;
    origin?: [number, number];
    flip: [boolean, boolean];
    blend?: number;
    scaleX: number;
    destroyed: boolean;
  }

  function makeHarness() {
    const spawned: FakeGhost[] = [];
    const sweepEntries: number[] = [];
    const tweens: Array<Record<string, unknown>> = [];
    const image = (x: number, y: number, texture: string, frame?: string): FakeGhost => {
      const ghost: FakeGhost & Record<string, unknown> = {
        x,
        y,
        texture,
        frame,
        alpha: 1,
        depth: 0,
        rotation: 0,
        displayW: 0,
        displayH: 0,
        flip: [false, false],
        scaleX: 1,
        scaleY: 1,
        destroyed: false
      };
      const setters = {
        setDisplaySize(w: number, h: number) {
          ghost.displayW = w;
          ghost.displayH = h;
          return ghost;
        },
        setDepth(d: number) {
          ghost.depth = d;
          return ghost;
        },
        setAlpha(a: number) {
          ghost.alpha = a;
          return ghost;
        },
        setBlendMode(m: number) {
          ghost.blend = m;
          return ghost;
        },
        setRotation(r: number) {
          ghost.rotation = r;
          return ghost;
        },
        setFlip(fx: boolean, fy: boolean) {
          ghost.flip = [fx, fy];
          return ghost;
        },
        setOrigin(ox: number, oy: number) {
          ghost.origin = [ox, oy];
          return ghost;
        },
        setTint(t: number) {
          ghost.tint = t;
          return ghost;
        },
        destroy() {
          ghost.destroyed = true;
        }
      };
      Object.assign(ghost, setters);
      spawned.push(ghost);
      return ghost;
    };
    const scene = {
      add: { image },
      tweens: { add: (cfg: Record<string, unknown>) => tweens.push(cfg) }
    };
    const sweep = { add: (_o: unknown, ttl: number) => sweepEntries.push(ttl) };
    const fx = new AfterimageFx(scene as never, sweep as never, () => 0);
    return { fx, spawned, sweepEntries, tweens };
  }

  const SOURCE = {
    x: 100,
    y: 50,
    depth: 7,
    texture: 'hydrogen-core',
    frame: '__BASE',
    width: 92,
    height: 92,
    alpha: 1,
    rotation: 0.5,
    flipX: true,
    flipY: false,
    originX: 0.5,
    originY: 0.5
  };

  it('残影用实体自己的纹理与外观，不是纯色贴片', () => {
    const { fx, spawned, sweepEntries, tweens } = makeHarness();
    fx.spawn(SOURCE, { lifetimeMs: 300, alpha: 0.4, scaleTo: 0.9 });
    expect(spawned).toHaveLength(1);
    const ghost = spawned[0];
    expect(ghost.texture).toBe('hydrogen-core');
    expect(ghost.frame).toBe('__BASE');
    expect(ghost.displayW).toBe(92);
    expect(ghost.displayH).toBe(92);
    expect(ghost.depth).toBe(7);
    expect(ghost.alpha).toBeCloseTo(0.4, 6);
    expect(ghost.rotation).toBe(0.5);
    expect(ghost.flip).toEqual([true, false]);
    expect(ghost.origin).toEqual([0.5, 0.5]);
    // 未指定染色 ⇒ 不改色（保留实体本色）
    expect(ghost.tint).toBeUndefined();
    // 兜底回收 = 寿命 + 余量
    expect(sweepEntries[0]).toBe(400); // 300 寿命 + 100 余量（params.fx.afterimageTtlPaddingMs）
    // 淡出到 0，并按 scaleTo 收缩
    expect(tweens[0].alpha).toBe(0);
    expect(tweens[0].scaleX).toBeCloseTo(0.9, 6);
    expect(tweens[0].duration).toBe(300);
  });

  it('只有显式传入 tint 时才染色', () => {
    const { fx, spawned } = makeHarness();
    fx.spawn({ ...SOURCE, tint: 0x66ccff });
    expect(spawned[0].tint).toBe(0x66ccff);
  });

  it('burst 沿运动反方向铺开，越靠后越淡、寿命越短', () => {
    const { fx, spawned, sweepEntries } = makeHarness();
    const n = fx.burst(SOURCE, { count: 4, spreadPx: 20, direction: { x: 1, y: 0 } });
    expect(n).toBe(4);
    expect(spawned.map((g) => g.x)).toEqual([100, 80, 60, 40]);
    // 位移方向是 +x，残影一律排在身后
    expect(spawned.every((g) => g.y === 50)).toBe(true);
    expect(spawned[0].alpha).toBeGreaterThan(spawned[3].alpha);
    expect(sweepEntries[0]).toBeGreaterThan(sweepEntries[3]);
  });

  it('update 按间隔留影，source 为 null / dt<=0 时清零累加器', () => {
    const { fx, spawned } = makeHarness();
    expect(fx.update(20, SOURCE, { intervalMs: 22 })).toBe(false);
    expect(fx.update(3, SOURCE, { intervalMs: 22 })).toBe(true);
    expect(spawned).toHaveLength(1);
    expect(fx.update(21, SOURCE, { intervalMs: 22 })).toBe(false);
    expect(fx.update(2, SOURCE, { intervalMs: 22 })).toBe(true);
    expect(spawned).toHaveLength(2);
    // 冲刺结束：清零，重新计时后才会再留影
    expect(fx.update(50, null)).toBe(false);
    expect(fx.update(21, SOURCE, { intervalMs: 22 })).toBe(false);
    expect(fx.update(2, SOURCE, { intervalMs: 22 })).toBe(true);
    expect(spawned).toHaveLength(3);
    expect(fx.update(100, SOURCE, { intervalMs: 22 })).toBe(true);
    expect(fx.update(0, SOURCE, { intervalMs: 22 })).toBe(false);
  });

  it('reset 立即回收全部存活残影并清零计时', () => {
    const { fx, spawned } = makeHarness();
    fx.spawn(SOURCE);
    fx.spawn(SOURCE);
    expect(fx.size).toBe(2);
    fx.reset();
    expect(fx.size).toBe(0);
    expect(spawned.every((g) => g.destroyed)).toBe(true);
    expect(fx.update(21, SOURCE, { intervalMs: 22 })).toBe(false);
  });
});

describe('空爆 ShockFx', () => {
  interface BlastRecord {
    pops: unknown[][];
    rings: unknown[][];
    cones: unknown[][];
    shatters: unknown[][];
    dust: unknown[][];
    delays: number[];
  }

  /** 假 scene 的 delayedCall 立即执行 —— 断言的是「有没有按顺序发这些形状」。 */
  function makeBlast() {
    const rec: BlastRecord = { pops: [], rings: [], cones: [], shatters: [], dust: [], delays: [] };
    const scene = {
      time: {
        delayedCall: (ms: number, fn: () => void) => {
          rec.delays.push(ms);
          fn();
        }
      }
    };
    const glint = {
      pop: (...args: unknown[]) => {
        rec.pops.push(args);
        return null;
      },
      ring: (...args: unknown[]) => {
        rec.rings.push(args);
        return null;
      }
    };
    const particles = {
      debrisCone: (...args: unknown[]) => rec.cones.push(args),
      shatter: (...args: unknown[]) => rec.shatters.push(args),
      dust: (...args: unknown[]) => rec.dust.push(args)
    };
    const shock = new ShockFx(scene as never, glint as never, particles as never);
    return { shock, rec };
  }

  it('预压先行、爆开延后：蓄势与爆开不是同一瞬间', () => {
    const { shock, rec } = makeBlast();
    shock.blast(10, 20, { radius: 200, delayMs: 55 });
    // 同步先只有预压那一次 pop：向内收（scaleTo < 1）、低不透明度、Cubic.in；
    // 爆开的核心/压力面在 delayMs 之后（假 scene 立即执行回调，所以总数是 3）
    expect(rec.pops).toHaveLength(3);
    const [, , , preRadius, , preOptions] = rec.pops[0] as [number, number, number, number, string, Record<string, unknown>];
    expect(preRadius).toBeCloseTo(200 * 0.6, 6);
    expect(preOptions.scaleTo as number).toBeLessThan(1);
    expect(preOptions.ease).toBe('Cubic.in');
    expect(preOptions.durationMs).toBe(55);
    // 第一个延迟就是预压时长
    expect(rec.delays[0]).toBe(55);
  });

  it('爆开由「有厚度的压力面 + 厚亮环 + 余波环」组成，不是一圈细气环', () => {
    const { shock, rec } = makeBlast();
    shock.blast(0, 0, { radius: 200 });
    // 顺序 = 核心先行（最快的读数），随后才是压力面
    const core = rec.pops[1] as [number, number, number, number, string, Record<string, unknown>];
    expect(core[2]).toBe(0xffffff);
    // 压力面：填充盘，radius 小但 scaleTo 撑到 ~3.9（≈半径 0.34×3.9 ≈ 1.33 倍冲击半径）
    const disc = rec.pops[2] as [number, number, number, number, string, Record<string, unknown>];
    expect(disc[5].scaleTo as number).toBeCloseTo(3.9, 6);
    expect(core[5].durationMs as number).toBeLessThan(disc[5].durationMs as number);
    // 亮边环：线宽 4（>1 才算「有厚度」）
    expect(rec.rings).toHaveLength(2);
    expect(rec.rings[0][5] as Record<string, unknown>).toMatchObject({ lineWidth: 4 });
    // 余波：更细（lineWidth 2）、更淡、延迟 60ms
    expect(rec.rings[1][5] as Record<string, unknown>).toMatchObject({ lineWidth: 2 });
    expect(rec.delays).toContain(60);
    const echoAlpha = (rec.rings[1][5] as Record<string, unknown>).alpha as number;
    const leadAlpha = (rec.rings[0][5] as Record<string, unknown>).alpha as number;
    expect(echoAlpha).toBeLessThan(leadAlpha);
  });

  it('碎片沿冲刺方向甩出，并补全向碎屑与尘埃（体积感）', () => {
    const { shock, rec } = makeBlast();
    shock.blast(0, 0, { radius: 200, direction: { x: 1, y: 0 }, debris: 20, dust: 8, intensity: 1 });
    expect(rec.cones).toHaveLength(1);
    expect(rec.cones[0][2]).toBeCloseTo(0, 6); // angle = atan2(0, 1)
    expect(rec.cones[0][4]).toBe(20); // 碎片锥数量（intensity=1 时就是基数）
    expect(rec.shatters).toHaveLength(1);
    expect(rec.shatters[0][3]).toBe(12); // 60% 全向
    expect(rec.dust).toHaveLength(1);
    expect(rec.dust[0][2]).toBe(8);
    // 没给方向时默认朝上（-90°）
    const up = makeBlast();
    up.shock.blast(0, 0);
    expect(up.rec.cones[0][2]).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('强度缩放碎屑与尘埃数量，且有下限（不出现 0 片）', () => {
    const weak = makeBlast();
    weak.shock.blast(0, 0, { debris: 40, dust: 20, intensity: 0 });
    const strong = makeBlast();
    strong.shock.blast(0, 0, { debris: 40, dust: 20, intensity: 1 });
    expect(weak.rec.cones[0][4] as number).toBeLessThan(strong.rec.cones[0][4] as number);
    expect(weak.rec.dust[0][2] as number).toBeLessThan(strong.rec.dust[0][2] as number);
    expect(weak.rec.cones[0][4] as number).toBeGreaterThan(0);
  });
});

describe('FxKit 时间域接线', () => {
  it('登记走注入的假时钟，并与共享 EphemeralSweep 同域到期清理', () => {
    let clock = 0;
    const destroyed: string[] = [];
    const scene = {
      scale: { width: 720, height: 720 },
      add: {
        circle: () => {
          const obj = {
            x: 0,
            y: 0,
            active: true,
            setBlendMode() {
              return obj;
            },
            setDepth() {
              return obj;
            },
            destroy() {
              obj.active = false;
              destroyed.push('glint');
            }
          };
          return obj;
        }
      },
      tweens: { add: () => ({}) }
    };
    const sweep = new EphemeralSweep();
    const kit = new FxKit({
      scene: scene as never,
      sweep,
      now: () => clock,
      rng: new FxRng(1),
      fxPool: {} as never,
      camera: () => null,
      baseZoom: () => 1,
      shakeEnabled: () => false
    });

    kit.glint.pop(10, 20, 0xffffff, 30, 'G1');
    expect(sweep.size).toBe(1);
    // 假时钟没动（暂停/慢动作）：清扫不能误杀
    expect(sweep.sweep(clock)).toBe(0);
    expect(destroyed).toHaveLength(0);

    // 同一时钟域跳到一个 TTL 之后：恰好销毁一次
    clock = 10_000;
    expect(sweep.sweep(clock)).toBe(1);
    expect(destroyed).toEqual(['glint']);
    expect(sweep.size).toBe(0);
  });
});
