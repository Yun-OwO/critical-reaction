import { describe, expect, it, vi } from 'vitest';
import {
  flySchedule,
  glintSpec,
  scaleBurstCount,
  tierDurationMs,
  trailIntervalMs
} from '../src/game/fx/kit/specs';
import { VisualDirector } from '../src/game/fx/kit/VisualDirector';
import { TrailFx } from '../src/game/fx/kit/TrailFx';
import { AfterimageFx } from '../src/game/fx/kit/AfterimageFx';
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
  }

  function makeDirector() {
    const rec: Recorded = { death: [], stream: [], pop: [], ring: [] };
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
    expect(sweepEntries[0]).toBe(420);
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
