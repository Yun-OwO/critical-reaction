import { describe, expect, it } from 'vitest';
import { BoonSpawnScheduler } from '../src/game/utils/BoonSpawnScheduler';

describe('BoonSpawnScheduler：清房祝福延时', () => {
  it('到点恰好触发一次，之后不再触发', () => {
    const s = new BoonSpawnScheduler();
    s.schedule(1000, 400);
    expect(s.tick(1399)).toBe(false);
    expect(s.tick(1400)).toBe(true);
    expect(s.tick(1400)).toBe(false);
    expect(s.tick(99_999)).toBe(false);
  });

  it('未到点 / 未排程都不触发（暂停期间时钟冻结即等价于不 tick 到点）', () => {
    const s = new BoonSpawnScheduler();
    expect(s.tick(0)).toBe(false);
    s.schedule(0, 400);
    expect(s.tick(399)).toBe(false);
  });

  it('invalidate 后即使时间走远也不再触发（换房 / 场景关闭 / 房间重置）', () => {
    const s = new BoonSpawnScheduler();
    s.schedule(0, 400);
    expect(s.tick(100)).toBe(false);
    s.invalidate();
    expect(s.tick(10_000)).toBe(false);
  });

  it('重复排程覆盖旧到期时刻，不会叠加成两次触发', () => {
    const s = new BoonSpawnScheduler();
    s.schedule(0, 400);
    s.schedule(100, 400);
    expect(s.tick(450)).toBe(false);
    expect(s.tick(500)).toBe(true);
    expect(s.tick(500)).toBe(false);
  });

  it('负延时按 0 处理，当帧即可触发', () => {
    const s = new BoonSpawnScheduler();
    s.schedule(123, -50);
    expect(s.tick(123)).toBe(true);
  });
});
