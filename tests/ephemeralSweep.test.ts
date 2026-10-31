import { describe, expect, it } from 'vitest';
import { EphemeralSweep } from '../src/game/fx/EphemeralSweep';

interface FakeObj {
  active: boolean;
  destroyed: number;
  destroy(): void;
}

function fake(): FakeObj {
  const o: FakeObj = {
    active: true,
    destroyed: 0,
    destroy() {
      o.active = false;
      o.destroyed += 1;
    }
  };
  return o;
}

describe('EphemeralSweep：一次性特效的墙钟兜底', () => {
  it('到期前不销毁，到点才销毁（按传入的墙钟，不看帧数）', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 200, 1000);

    sweep.sweep(1100);
    expect(o.destroyed).toBe(0);
    expect(sweep.size).toBe(1);

    sweep.sweep(1200);
    expect(o.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('已由正常路径销毁的对象直接出列，不会被二次销毁', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 200, 0);
    o.destroy(); // 模拟 tween onComplete 正常跑完

    sweep.sweep(10_000);
    expect(o.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('节流后一次性跳过很久：所有过期对象在同一帧被清掉（这正是 Clock 兜底失效的场景）', () => {
    const sweep = new EphemeralSweep();
    const list = [fake(), fake(), fake()];
    for (const o of list) sweep.add(o, 200, 0);

    // 模拟“卡了 5 秒才有下一帧”：中间没有任何 sweep 调用
    const destroyed = sweep.sweep(5000);
    expect(destroyed).toBe(3);
    for (const o of list) expect(o.destroyed).toBe(1);
  });

  it('还有长寿对象时不清空看守表，只清到期的那部分', () => {
    const sweep = new EphemeralSweep();
    const shortLived = fake();
    const longLived = fake();
    sweep.add(shortLived, 100, 0);
    sweep.add(longLived, 5000, 0);

    sweep.sweep(200);
    expect(shortLived.destroyed).toBe(1);
    expect(longLived.destroyed).toBe(0);
    expect(sweep.size).toBe(1);

    sweep.sweep(5100);
    expect(longLived.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('ttl 有下限（<80ms 按 80ms 计），避免 0 或负数当场销毁', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 0, 0);

    sweep.sweep(50);
    expect(o.destroyed).toBe(0);
    sweep.sweep(80);
    expect(o.destroyed).toBe(1);
  });

  it('clear() 只清登记、不销毁对象（场景 shutdown 时对象由场景回收）', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 100, 0);

    sweep.clear();
    expect(sweep.size).toBe(0);
    expect(o.destroyed).toBe(0);
    expect(o.active).toBe(true);
  });
});
