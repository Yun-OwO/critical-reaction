import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/game/visual/FramePacer';

/**
 * 分频数学的回归锁。
 *
 * 背景（2026-10-29 真机实测）：90Hz 面板下大厅锁 60 时，旧的
 * `ceil(supply/cap)` = ceil(90/60) = 2 ⇒ 呈现掉到 45fps，正是用户报的
 * 「天玑 9400 大厅 45fps」。整数分频无法命中 60，但「掉到 45」是可避免的
 * ——分频后低于 50 且用户要的上限高于 45 时不分频。
 */
interface RafLike {
  callback: ((time: number) => void) | null;
  start(cb: (time: number) => void): unknown;
}

function harness() {
  const raf: RafLike = { callback: null, start(cb) { this.callback = cb; return 0; } };
  const game = { loop: { raf } } as unknown as Phaser.Game;
  const pacer = new FramePacer();
  pacer.attach(game);
  const steps: number[] = [];
  // 挂上被分频的回调
  raf.start((t) => steps.push(t));

  /** 以 supplyHz 驱动 ms 毫秒的虚拟时间，返回最后 1s 内的步进数。 */
  const drive = (supplyHz: number, ms: number): number => {
    steps.length = 0;
    const step = 1000 / supplyHz;
    let t = 0;
    for (; t <= ms; t += step) raf.callback?.(t);
    const from = t - 1000;
    return steps.filter((s) => s >= from).length;
  };

  const divisor = () => (pacer as unknown as { divisor: number }).divisor;
  return { pacer, drive, divisor };
}

describe('FramePacer 分频', () => {
  it('120Hz 面板锁 60 ⇒ d=2、步进 60', () => {
    const h = harness();
    h.pacer.setCapFps(60);
    const perSec = h.drive(120, 4000);
    expect(h.divisor()).toBe(2);
    expect(perSec).toBeGreaterThanOrEqual(58);
    expect(perSec).toBeLessThanOrEqual(61);
  });

  it('90Hz 面板锁 60 不再掉到 45（回归：用户报的天玑大厅 45fps）', () => {
    const h = harness();
    h.pacer.setCapFps(60);
    const perSec = h.drive(90, 4000);
    expect(h.divisor()).toBe(1);
    expect(perSec).toBeGreaterThanOrEqual(88);
  });

  it('90Hz 面板锁 45 仍允许 d=2（用户明确要 45）', () => {
    const h = harness();
    h.pacer.setCapFps(45);
    h.drive(90, 2500);
    expect(h.divisor()).toBe(2);
  });

  it('120Hz 面板锁 90 落到 60（整数分频命中不了 90，保持既有行为）', () => {
    const h = harness();
    h.pacer.setCapFps(90);
    h.drive(120, 2500);
    expect(h.divisor()).toBe(2);
  });

  it('cap=0 表示不限帧，恒 d=1', () => {
    const h = harness();
    h.pacer.setCapFps(0);
    h.drive(120, 2500);
    expect(h.divisor()).toBe(1);
  });

  it('从 60 档切到无上限（0）必须把分频复位到 1，不能残留 d=2', () => {
    const h = harness();
    h.pacer.setCapFps(60);
    h.drive(120, 2500);
    expect(h.divisor()).toBe(2);
    h.pacer.setCapFps(0);
    expect(h.divisor()).toBe(1);
    // 无上限后每个 rAF 拍都应步进
    const perSec = h.drive(120, 2000);
    expect(perSec).toBeGreaterThan(110);
  });

  it('无上限档在 144Hz 面板上跑满供给（不被分频压到 120 以下）', () => {
    const h = harness();
    h.pacer.setCapFps(0);
    const perSec = h.drive(144, 3000);
    expect(h.divisor()).toBe(1);
    expect(perSec).toBeGreaterThan(130);
  });
});
