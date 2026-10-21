import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import {
  DeathResidue,
  RESIDUE_MAX_ACTIVE,
  ResidueBuffer,
  darkenTint,
  planResidue,
  type ResidueLifetime
} from '../src/game/fx/DeathResidue';
import {
  CORE_PULSE_INTERVAL_MAX_MS,
  CORE_PULSE_INTERVAL_MIN_MS,
  CORE_PULSE_MS,
  CorePulse,
  createCorePulseState,
  planIdleSway,
  stepCorePulse
} from '../src/game/fx/presentation';
import { applyRateJitter, buildSfxRequest } from '../src/game/audio/AudioDirector';

/**
 * 第一批美术改进（W1–W4）的行为测试。
 *
 * 这些测试**执行实现本身**：残渣池跑真实的 spawn/update/clear 路径，
 * 音效速率/脉冲/摆动直接调被测纯函数——不在测试里重算公式，
 * 否则源码回归一条都抓不到（本项目 vaporKernel 的旧教训）。
 *
 * 渲染用最小假场景桩：DeathResidue/CorePulse 只调 `scene.add.circle()`，
 * 桩记录创建/销毁与深度，因此「上限/回收/深度」都能被真实断言。
 */

/** 确定性 LCG，模拟 FxRng 的 float() 接口。 */
function seeded(seed: number): { float(): number } {
  let s = seed >>> 0;
  return {
    float(): number {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    }
  };
}

interface FakeArc {
  x: number;
  y: number;
  alpha: number;
  scale: number;
  depth: number;
  fillColor: number;
  destroyed: boolean;
  setDepth(d: number): FakeArc;
  setAlpha(a: number): FakeArc;
  setScale(s: number): FakeArc;
  setBlendMode(): FakeArc;
  setPosition(x: number, y: number): FakeArc;
  setFillStyle(color: number): FakeArc;
  destroy(): void;
}

function makeFakeScene(): { scene: Phaser.Scene; created: FakeArc[]; destructions: FakeArc[] } {
  const created: FakeArc[] = [];
  /** 销毁顺序（FIFO 回收顺序的可观察投影）。 */
  const destructions: FakeArc[] = [];
  const makeArc = (x: number, y: number, color: number): FakeArc => {
    const arc: FakeArc = {
      x,
      y,
      alpha: 1,
      scale: 1,
      depth: 0,
      fillColor: color,
      destroyed: false,
      setDepth(d: number) {
        arc.depth = d;
        return arc;
      },
      setAlpha(a: number) {
        arc.alpha = a;
        return arc;
      },
      setScale(s: number) {
        arc.scale = s;
        return arc;
      },
      setBlendMode() {
        return arc;
      },
      setPosition(px: number, py: number) {
        arc.x = px;
        arc.y = py;
        return arc;
      },
      setFillStyle(c: number) {
        arc.fillColor = c;
        return arc;
      },
      destroy() {
        arc.destroyed = true;
        destructions.push(arc);
      }
    };
    created.push(arc);
    return arc;
  };
  const scene = {
    add: {
      circle: (x: number, y: number, _r: number, color: number, _alpha?: number) => makeArc(x, y, color)
    }
  } as unknown as Phaser.Scene;
  return { scene, created, destructions };
}

describe('W1 planResidue（纯函数）', () => {
  it('碎屑 3–5 颗、焦痕 3–5 s、碎屑颜色被压暗', () => {
    const rng = seeded(1234);
    const tint = 0xff5c7a;
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const plan = planResidue(rng, tint, 1);
      expect(plan.debrisCount).toBeGreaterThanOrEqual(3);
      expect(plan.debrisCount).toBeLessThanOrEqual(5);
      expect(plan.ttlMs).toBeGreaterThanOrEqual(3000);
      expect(plan.ttlMs).toBeLessThanOrEqual(5000);
      expect(plan.scorchRadius).toBeGreaterThanOrEqual(9);
      expect(plan.scorchRadius).toBeLessThanOrEqual(14);
      // 压暗：三个通道都严格低于原色，且不是纯黑（保留色相）
      const tr = (tint >> 16) & 0xff;
      const tg = (tint >> 8) & 0xff;
      const tb = tint & 0xff;
      const pr = (plan.debrisTint >> 16) & 0xff;
      const pg = (plan.debrisTint >> 8) & 0xff;
      const pb = plan.debrisTint & 0xff;
      expect(pr).toBeLessThan(tr);
      expect(pg).toBeLessThan(tg);
      expect(pb).toBeLessThan(tb);
      expect(pr + pg + pb).toBeGreaterThan(0);
      seen.add(plan.debrisCount);
    }
    // 随机确实覆盖到 3/4/5 三种数量，不是常量
    expect(seen.size).toBe(3);
  });

  it('scale 缩放焦痕半径，且非法值退回 1', () => {
    const big = planResidue(seeded(7), 0x88aaff, 1.5);
    const small = planResidue(seeded(7), 0x88aaff, 1);
    expect(big.scorchRadius).toBeGreaterThan(small.scorchRadius);
    const fallback = planResidue(seeded(7), 0x88aaff, 0);
    expect(fallback.scorchRadius).toBe(small.scorchRadius);
  });

  it('碎屑色 = 原色乘 0.30–0.48（乘积语义：每个通道都更暗）', () => {
    const rng = seeded(4321);
    for (const tint of [0xffcc00, 0xff5c7a, 0x88aaff, 0xffffff]) {
      const plan = planResidue(rng, tint);
      expect(plan.debrisTint).toBeLessThan(tint);
      for (const shift of [16, 8, 0]) {
        const src = (tint >> shift) & 0xff;
        const out = (plan.debrisTint >> shift) & 0xff;
        if (src === 0) {
          // 该通道原色为 0，乘积语义下仍是 0（不可再暗）
          expect(out).toBe(0);
          continue;
        }
        expect(out).toBeLessThan(src);
        // darkenTint 是逐通道乘积（系数 0.30 + roll*0.18），只允许取整误差
        expect(out).toBeGreaterThanOrEqual(Math.floor(src * 0.3) - 1);
        expect(out).toBeLessThanOrEqual(Math.ceil(src * 0.48) + 1);
      }
    }
  });

  it('darkenTint 保留色相排序且夹紧系数', () => {
    expect(darkenTint(0xffffff, 0.4)).toBe(0x666666);
    expect(darkenTint(0xff0000, 1)).toBe(0xff0000);
    expect(darkenTint(0xff0000, 5)).toBe(0xff0000);
    expect(darkenTint(0xff0000, -1)).toBe(0x000000);
  });
});

describe('W1 残渣池（真实执行 spawn/update/clear）', () => {
  it('一次击杀 = 3–5 颗碎屑 + 1 块焦痕，深度全部落在地面层', () => {
    const { scene, created } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(11), 12);
    pool.spawn(100, 100, 0xff5c7a, 1);
    expect(created.length).toBeGreaterThanOrEqual(4);
    expect(created.length).toBeLessThanOrEqual(6);
    expect(pool.activeCount).toBe(created.length);
    for (const arc of created) expect(arc.depth).toBeLessThanOrEqual(13);
    // 焦痕是 depth 最小（贴最底）的那一块
    expect(Math.min(...created.map((a) => a.depth))).toBe(11);
    pool.clear();
  });

  it('深度即使传入越界值也不会越过贴花层（<=13）', () => {
    const { scene, created } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(3), 999);
    pool.spawn(0, 0, 0x88aaff, 1);
    for (const arc of created) expect(arc.depth).toBeLessThanOrEqual(13);
    pool.clear();
  });

  it('碎屑落地后淡出，焦痕在 3–5 s 后到期消失', () => {
    const { scene, created } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(21), 12);
    pool.spawn(50, 50, 0x5cffb1, 1);
    const debris = created.filter((a) => a.depth === 12);
    const startX = debris.map((a) => a.x);
    pool.update(16);
    // 有初速：至少一颗碎屑在两帧之间移动了
    expect(debris.some((a, i) => a.x !== startX[i])).toBe(true);
    pool.update(1500); // 碎屑寿命 <= 1400ms，全部过期；焦痕仍在
    expect(pool.activeCount).toBe(1);
    pool.update(5000);
    expect(pool.activeCount).toBe(0);
    expect(created.every((a) => a.destroyed)).toBe(true);
  });

  it('连杀 200 次 activeCount 不超过硬上限，且最旧的先被回收（FIFO）', () => {
    const { scene, created } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(99), 12);
    const first = [] as FakeArc[];
    for (let i = 0; i < 200; i++) pool.spawn(i, i, 0xff8a4c, 1);
    expect(pool.activeCount).toBe(RESIDUE_MAX_ACTIVE);
    expect(created.length).toBeGreaterThan(RESIDUE_MAX_ACTIVE);
    // 第一刀撒下的节点必然已被挤出并销毁
    first.push(created[0]);
    expect(first[0].destroyed).toBe(true);
    const alive = created.filter((a) => !a.destroyed).length;
    expect(alive).toBe(RESIDUE_MAX_ACTIVE);
    pool.clear();
    expect(pool.activeCount).toBe(0);
    expect(created.every((a) => a.destroyed)).toBe(true);
  });

  it('超上限时焦痕比同批碎屑更晚被回收（焦痕最后入池 → FIFO 后出）', () => {
    const { scene, created, destructions } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(77), 12);
    const batches: FakeArc[][] = [];
    for (let i = 0; i < 200; i++) {
      const start = created.length;
      pool.spawn(i, i, 0xff8a4c, 1);
      batches.push(created.slice(start));
    }
    expect(pool.activeCount).toBe(RESIDUE_MAX_ACTIVE);
    // 焦痕 = 同批里贴得更底的那一块（spawn 里 depth - 1 = 11，碎屑 = 12）
    const scorchOf = (batch: FakeArc[]): FakeArc => {
      const found = batch.filter((a) => a.depth === 11);
      expect(found.length).toBe(1);
      return found[0];
    };
    const destroyedAt = new Map(destructions.map((arc, i) => [arc, i]));
    // 被上限整批回收的批次足够多，断言才有统计意义
    const fullyEvicted = batches.filter((b) => b.every((a) => a.destroyed));
    expect(fullyEvicted.length).toBeGreaterThan(10);
    for (const batch of fullyEvicted) {
      const scorch = scorchOf(batch);
      const scorchAt = destroyedAt.get(scorch);
      expect(scorchAt).toBeDefined();
      // 焦痕必须排在同批碎屑**之后**才被销毁（旧实现是焦痕先走）
      for (const arc of batch) {
        if (arc === scorch) continue;
        expect(destroyedAt.get(arc)).toBeLessThan(scorchAt as number);
      }
    }
    // 被截断的那一批：焦痕若还在池里，同批碎屑允许已被回收（新的前缀式回收）
    const lastAlive = batches[batches.length - 1];
    expect(scorchOf(lastAlive).destroyed).toBe(false);
    pool.clear();
  });

  it('clear() 清空并销毁全部显示对象（换房/重开路径）', () => {
    const { scene, created } = makeFakeScene();
    const pool = new DeathResidue(scene, seeded(5), 12);
    pool.spawn(1, 1, 0x67e8f9, 1);
    pool.spawn(2, 2, 0x67e8f9, 1);
    expect(pool.activeCount).toBeGreaterThan(0);
    pool.clear();
    expect(pool.activeCount).toBe(0);
    expect(created.every((a) => a.destroyed)).toBe(true);
  });
});

describe('W1 ResidueBuffer（槽位/FIFO/TTL 核心）', () => {
  const node = (ttlMs: number): ResidueLifetime => ({ ttlMs, remainingMs: ttlMs });

  it('超过上限按插入顺序挤出最旧项', () => {
    const buf = new ResidueBuffer<ResidueLifetime>(3);
    const a = node(100);
    const b = node(100);
    const c = node(100);
    const d = node(100);
    expect(buf.push(a)).toEqual([]);
    buf.push(b);
    buf.push(c);
    expect(buf.push(d)).toEqual([a]);
    expect(buf.count).toBe(3);
    expect(buf.snapshot()).toEqual([b, c, d]);
  });

  it('tick 递减寿命并返回到期项（不重复返回）', () => {
    const buf = new ResidueBuffer<ResidueLifetime>(10);
    const short = node(100);
    const long = node(1000);
    buf.push(short);
    buf.push(long);
    expect(buf.tick(50)).toEqual([]);
    const expired = buf.tick(60);
    expect(expired).toEqual([short]);
    expect(buf.count).toBe(1);
    expect(expired).not.toContain(long);
    expect(buf.tick(0)).toEqual([]);
  });

  it('tick(0) 与 tick(负数) 不改状态也不返回节点', () => {
    const buf = new ResidueBuffer<ResidueLifetime>(10);
    const a = node(1000);
    buf.push(a);
    expect(buf.tick(0)).toEqual([]);
    expect(buf.tick(-5)).toEqual([]);
    expect(a.remainingMs).toBe(1000);
    expect(buf.count).toBe(1);
  });
});

describe('W2 音高抖动（AudioDirector 清单 rateJitter）', () => {
  it('不传 rate 时请求里没有 rate 字段；传了则原样写入', () => {
    const plain = buildSfxRequest('hit-light', 1);
    // 字段必须**不存在**：写入任何值都会让 AudioDirector 跳过清单抖动
    expect('rate' in plain).toBe(false);
    expect(plain).toEqual({ event: 'hit-light', volume: 1 });
    expect(buildSfxRequest('hit-light', 0.5, 0.83)).toEqual({
      event: 'hit-light',
      volume: 0.5,
      rate: 0.83
    });
    // 非有限 rate 与缺省同义（退回清单抖动，而不是把 NaN 送进播放器）
    expect('rate' in buildSfxRequest('hit-light', 1, Number.NaN)).toBe(false);
  });

  it('抖动幅度来自清单 rateJitter（hit-light ±16%，不再是统一 ±6%）', () => {
    const seq = [0, 0.25, 0.5, 0.75, 1];
    const rates = seq.map((u) => applyRateJitter(0.16, { float: () => u }));
    expect(rates[0]).toBeCloseTo(1 - 0.16, 10);
    expect(rates[4]).toBeCloseTo(1 + 0.16, 10);
    for (const r of rates) {
      expect(r).toBeGreaterThanOrEqual(1 - 0.16);
      expect(r).toBeLessThanOrEqual(1 + 0.16);
    }
    // 逐事件幅度差异被保留：0.16 的取值比 0.08 更远离 1
    expect(applyRateJitter(0.16, { float: () => 0 })).toBeLessThan(
      applyRateJitter(0.08, { float: () => 0 })
    );
  });

  it('取值随注入 rng 序列变化；rateJitter<=0 时不抖', () => {
    const seq = [0.1, 0.9, 0.3, 0.7];
    let i = 0;
    const rng = {
      float: () => seq[i++ % seq.length]
    };
    const rates = seq.map(() => applyRateJitter(0.1, rng));
    expect(new Set(rates).size).toBe(seq.length);
    expect(applyRateJitter(0, { float: () => 0.1 })).toBe(1);
    expect(applyRateJitter(0, { float: () => 0.9 })).toBe(1);
  });
});

describe('W3 氢核脉冲', () => {
  it('2–6 s 才触发一次，脉冲在 0.2 s 内起落', () => {
    const rng = seeded(9);
    const state = createCorePulseState(rng);
    expect(state.nextInMs).toBeGreaterThanOrEqual(CORE_PULSE_INTERVAL_MIN_MS);
    expect(state.nextInMs).toBeLessThanOrEqual(CORE_PULSE_INTERVAL_MAX_MS);
    expect(stepCorePulse(state, 16, rng)).toBe(0);
    // 推到第一次脉冲：触发瞬间强度≈0，半个脉冲窗口后到达峰值
    stepCorePulse(state, state.nextInMs, rng);
    const mid = stepCorePulse(state, CORE_PULSE_MS / 2, rng);
    expect(mid).toBeGreaterThan(0.9);
    const after = stepCorePulse(state, CORE_PULSE_MS / 2 + 16, rng);
    expect(after).toBe(0);
    // 下一次间隔仍落在不规则窗口内
    expect(state.nextInMs).toBeGreaterThan(CORE_PULSE_INTERVAL_MIN_MS - 1);
    expect(state.nextInMs).toBeLessThanOrEqual(CORE_PULSE_INTERVAL_MAX_MS);
  });

  it('任意大 delta 都不会让状态变负或 NaN', () => {
    const rng = seeded(123);
    const state = createCorePulseState(rng);
    for (const delta of [1, 240, 1e6, 1e9, Number.MAX_SAFE_INTEGER, Number.POSITIVE_INFINITY]) {
      stepCorePulse(state, delta, rng);
      expect(Number.isNaN(state.pulseMs)).toBe(false);
      expect(Number.isNaN(state.nextInMs)).toBe(false);
      expect(state.pulseMs).toBeGreaterThanOrEqual(0);
      expect(state.pulseMs).toBeLessThanOrEqual(CORE_PULSE_MS);
      expect(state.nextInMs).toBeGreaterThan(0);
    }
  });

  it('多次脉冲间隔互不相同（不是固定节拍）', () => {
    const rng = seeded(31);
    const state = createCorePulseState(rng);
    const intervals: number[] = [Math.round(state.nextInMs)];
    for (let i = 0; i < 5; i++) {
      stepCorePulse(state, state.nextInMs, rng);
      stepCorePulse(state, CORE_PULSE_MS + 1, rng);
      intervals.push(Math.round(state.nextInMs));
    }
    expect(new Set(intervals).size).toBeGreaterThan(3);
  });

  it('核心脉冲是独立对象：只改自己的 alpha/scale，不动玩家', () => {
    const { scene, created } = makeFakeScene();
    // 固定 float=0.5 → 首次间隔恒为 4000ms，脉冲可精确踩点
    const pulse = new CorePulse(scene, { float: () => 0.5 }, { depth: 99 });
    expect(created.length).toBe(1);
    const view = created[0];
    expect(view.depth).toBeLessThanOrEqual(100);
    const baseAlpha = view.alpha;
    const baseScale = view.scale;
    pulse.update(3999);
    expect(view.alpha).toBeCloseTo(baseAlpha, 6);
    // 跨过 4000ms 阈值并走入脉冲窗口 51ms：alpha/scale 都抬升
    pulse.update(150);
    expect(view.alpha).toBeGreaterThan(baseAlpha);
    expect(view.scale).toBeGreaterThan(baseScale);
    pulse.setPosition(10, 20);
    expect(view.x).toBe(10);
    expect(view.y).toBe(20);
    pulse.destroy();
    expect(view.destroyed).toBe(true);
  });
});

describe('W4 敌人闲置摆动去同步', () => {
  it('同帧 5 个敌人的相位/周期/幅度互不相同', () => {
    const rng = seeded(4242);
    const plans = Array.from({ length: 5 }, () => planIdleSway(rng, 1));
    for (const p of plans) {
      expect(p.durationMs).toBeGreaterThanOrEqual(820);
      expect(p.durationMs).toBeLessThanOrEqual(1380);
      expect(p.delayMs).toBeGreaterThanOrEqual(0);
      expect(p.delayMs).toBeLessThanOrEqual(899);
      expect(p.angleTo).toBeGreaterThan(0);
      expect(p.angleFrom).toBeLessThan(0);
      expect(p.scaleFrom).toBeLessThan(p.scaleTo);
    }
    expect(new Set(plans.map((p) => p.durationMs)).size).toBe(5);
    expect(new Set(plans.map((p) => p.delayMs)).size).toBe(5);
    expect(new Set(plans.map((p) => p.angleTo)).size).toBe(5);
  });

  it('精英缩放仍是 1.16×（摆动振幅围绕 eliteScale 对称）', () => {
    const rng = seeded(8);
    for (let i = 0; i < 20; i++) {
      const p = planIdleSway(rng, 1.16);
      expect((p.scaleFrom + p.scaleTo) / 2).toBeCloseTo(1.16, 6);
      expect(p.scaleFrom).toBeLessThan(1.16);
      expect(p.scaleTo).toBeGreaterThan(1.16);
    }
  });
});
