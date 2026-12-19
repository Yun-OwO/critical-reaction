import { describe, expect, it, vi, beforeEach } from 'vitest';
import { batch, computed, flushSignals, pendingSignalCount, setSignalScheduler, signal } from '../src/ui/signal';

/**
 * signal 是三件事的最小实现：合并冲刷、惰性派生、可替换调度。
 *
 * 用显式调度器（而不是 rAF）跑测试：断言「什么时候冲刷」本身就是契约的一部分——
 * 如果哪天有人把它改成同步通知，这里会立刻红，因为那会让一帧内多次修改各 patch 一次。
 */
let pending: (() => void) | null = null;

beforeEach(() => {
  pending = null;
  setSignalScheduler((flush) => {
    pending = flush;
  });
  flushSignals();
});

describe('signal', () => {
  it('get/set 基本语义，同值不通知', () => {
    const s = signal(1);
    const spy = vi.fn();
    s.sub(spy);
    expect(s.get()).toBe(1);
    s.set(1);
    expect(pendingSignalCount()).toBe(0);
    s.set(2);
    expect(s.get()).toBe(2);
    expect(pendingSignalCount()).toBe(1);
    pending?.();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('同一帧多次 set 只冲刷一次（合并的关键）', () => {
    const s = signal(0);
    const spy = vi.fn();
    s.sub(spy);
    s.set(1);
    s.set(2);
    s.set(3);
    expect(pendingSignalCount()).toBe(1);
    pending?.();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(s.get()).toBe(3);
  });

  it('batch 期间不冲刷，结束后各订阅者只收到一次', () => {
    const a = signal(0);
    const b = signal(0);
    const spyA = vi.fn();
    const spyB = vi.fn();
    a.sub(spyA);
    b.sub(spyB);
    batch(() => {
      a.set(1);
      b.set(1);
      a.set(2);
      expect(pending).toBeNull(); // 还没排 flush
    });
    expect(pending).not.toBeNull();
    pending?.();
    expect(spyA).toHaveBeenCalledTimes(1);
    expect(spyB).toHaveBeenCalledTimes(1);
  });

  it('update 基于当前值，退订后不再收到通知', () => {
    const s = signal(10);
    const spy = vi.fn();
    const off = s.sub(spy);
    s.update((v) => v + 5);
    expect(s.get()).toBe(15);
    pending?.(); // 冲刷掉 update 那次通知，之后再验证退订
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    off();
    s.set(99);
    expect(pendingSignalCount()).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('flushSignals 是同步且可重入安全的', () => {
    const s = signal(0);
    const seen: number[] = [];
    s.sub(() => seen.push(s.get()));
    s.set(1);
    flushSignals();
    expect(seen).toEqual([1]);
    flushSignals(); // 已经清空，不应重复通知
    expect(seen).toEqual([1]);
  });
});

describe('computed', () => {
  it('惰性求值：不读就不算', () => {
    const a = signal(2);
    const fn = vi.fn(() => a.get() * 10);
    const doubled = computed([a], fn);
    expect(fn).not.toHaveBeenCalled();
    expect(doubled.get()).toBe(20);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(doubled.get()).toBe(20); // 缓存命中
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('依赖变化后只重算一次，并把通知转发给订阅者', () => {
    const a = signal(1);
    const fn = vi.fn(() => a.get() + 1);
    const derived = computed([a], fn);
    const spy = vi.fn();
    derived.sub(spy);
    expect(fn).toHaveBeenCalledTimes(1); // 首次订阅先算一次
    a.set(2);
    a.set(3);
    expect(pendingSignalCount()).toBe(1); // 合并成一次
    pending?.();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(derived.get()).toBe(4);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('dispose 后依赖变化不再转发', () => {
    const a = signal(1);
    const derived = computed([a], () => a.get());
    const spy = vi.fn();
    derived.sub(spy);
    derived.get();
    derived.dispose();
    a.set(5);
    pending?.();
    expect(spy).not.toHaveBeenCalled();
  });
});
