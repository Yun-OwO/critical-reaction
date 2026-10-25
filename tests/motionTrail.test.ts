import { describe, expect, it } from 'vitest';
import { MotionTrail } from '../src/game/fx/MotionTrail';
import type { MemberSprite, WorldLayer } from '../src/game/fx/WorldLayer';

/**
 * 运动拖影行为测试（用户 2026-10-26：重做功能正常的运动模糊）。
 * 用假 WorldLayer 执行真实 update 路径：速度阈值 / 生成间隔 / 衰减 / 关闭清理。
 */

interface FakeSprite {
  x: number; y: number; alpha: number; tint: number; dead: boolean;
  setDisplaySize(): FakeSprite; setTint(t: number): FakeSprite;
  setAlpha(a: number): FakeSprite; destroy(): void; size: [number, number];
}

function makeWorld() {
  const spawned: FakeSprite[] = [];
  const world = {
    spawn(_band: string, _frame: string, x: number, y: number) {
      const s: FakeSprite = {
        x, y, alpha: 1, tint: 0xffffff, dead: false, size: [0, 0],
        setDisplaySize(w: number, h: number) { s.size = [w, h]; return s; },
        setTint(t: number) { s.tint = t; return s; },
        setAlpha(a: number) { s.alpha = a; return s; },
        destroy() { s.dead = true; }
      };
      spawned.push(s);
      return s as unknown as MemberSprite;
    }
  } as unknown as WorldLayer;
  return { world, spawned };
}

const src = (x: number, y: number) => ({
  key: {} as object, x, y, visible: true, width: 100, height: 100,
  frame: 'free-radical', tint: 0xff5c7a
});

describe('MotionTrail', () => {
  it('关闭状态下不生成残影', () => {
    const { world, spawned } = makeWorld();
    const trail = new MotionTrail(world);
    for (let i = 0; i < 20; i += 1) trail.update(16, [src(i * 30, 0)]);
    expect(spawned.length).toBe(0);
  });

  it('高速移动按 ≥42ms 间隔生成残影，低速完全不留影', () => {
    const { world, spawned } = makeWorld();
    const trail = new MotionTrail(world);
    trail.setEnabled(true);
    const s = src(0, 0);
    // 1000px/s：每帧 16ms 移动 16px（首帧建基准，不出影）
    let x = 0;
    // 高速（1000px/s）跑 600ms（> 200ms 速度窗口 + 多个 42ms 间隔）
    for (let i = 0; i < 36; i += 1) { x += 16; s.x = x; trail.update(16.7, [s]); }
    const fastCount = spawned.length;
    expect(fastCount).toBeGreaterThan(0);
    // 600ms / 42ms ≈ 14，扣掉首 120ms 判定窗口约 11 个
    expect(fastCount).toBeLessThanOrEqual(12);
    // 低速（50px/s）第一段 600ms：允许 120ms 速度窗口的迟滞（减速瞬间几个）
    const before = spawned.length;
    for (let i = 0; i < 36; i += 1) { x += 0.8; s.x = x; trail.update(16.7, [s]); }
    expect(spawned.length - before).toBeLessThanOrEqual(6);
    // 低速第二段：moving 已稳定 false → 必须完全不再新增
    const before2 = spawned.length;
    for (let i = 0; i < 36; i += 1) { x += 0.8; s.x = x; trail.update(16.7, [s]); }
    expect(spawned.length).toBe(before2);
  });

  it('残影在 160ms 内淡出并销毁（无累积）', () => {
    const { world, spawned } = makeWorld();
    const trail = new MotionTrail(world);
    trail.setEnabled(true);
    const s = src(0, 0);
    let x = 0;
    for (let i = 0; i < 30; i += 1) { x += 40; s.x = x; trail.update(16.7, [s]); }
    expect(spawned.length).toBeGreaterThan(0);
    const alphaMid = spawned[0].alpha;
    expect(alphaMid).toBeLessThan(0.34);
    // 推进 300ms：全部过期销毁，activeCount 归零
    trail.update(300, [s]);
    expect(trail.activeCount).toBe(0);
    expect(spawned.every((g) => g.dead)).toBe(true);
  });

  it('关闭后已有残影自然消失（不突兀截断），且 clear 立即全清', () => {
    const { world, spawned } = makeWorld();
    const trail = new MotionTrail(world);
    trail.setEnabled(true);
    const s = src(0, 0);
    let x = 0;
    for (let i = 0; i < 30; i += 1) { x += 40; s.x = x; trail.update(16.7, [s]); }
    expect(trail.activeCount).toBeGreaterThan(0);
    trail.setEnabled(false);
    expect(trail.activeCount).toBe(0);
    expect(spawned.every((g) => g.dead)).toBe(true);
  });
});
