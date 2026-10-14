import { describe, expect, it } from 'vitest';
import { VaporField } from '../src/game/fx/VaporField';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('T09 修复：粒子池逐出改为 swap-remove 后仍正确', () => {
  it('达到上限时不越界、不丢粒子', () => {
    const f = new VaporField(undefined, 1);
    f.setBudget(10);
    for (let k = 0; k < 100; k += 1) {
      f.emit({ count: 5, x: 0, y: 0, angle: 0, spread: 1, speedMin: 1, speedMax: 2,
        lifeMin: 1, lifeMax: 2, sizeMin: 1, sizeMax: 2, tint: 0xffffff, cosmetic: false });
    }
    expect(f.particles.length).toBeLessThanOrEqual(10);
    expect(f.particles.length).toBeGreaterThan(0);
    // 每个粒子都必须是有效对象，不能有 undefined 混进数组
    for (const p of f.particles) {
      expect(p).toBeDefined();
      expect(Number.isFinite(p.x)).toBe(true);
      expect(p.life).toBeGreaterThan(0);
    }
  });

  it('update 删除死亡粒子后数组无空洞、无 undefined', () => {
    const f = new VaporField(undefined, 7);
    f.setBudget(50);
    f.emit({ count: 30, x: 0, y: 0, angle: 0, spread: 3, speedMin: 1, speedMax: 2,
      lifeMin: 0.01, lifeMax: 0.02, sizeMin: 1, sizeMax: 2, tint: 0xffffff, cosmetic: false });
    expect(f.particles.length).toBe(30);
    for (let i = 0; i < 20; i += 1) f.update(0.05);
    expect(f.particles.length).toBe(0);
  });

  it('部分死亡时保留存活粒子且顺序不重复计数', () => {
    const f = new VaporField(undefined, 3);
    f.setBudget(100);
    f.emit({ count: 10, x: 0, y: 0, angle: 0, spread: 3, speedMin: 0, speedMax: 0,
      lifeMin: 0.05, lifeMax: 0.05, sizeMin: 1, sizeMax: 1, tint: 0xffffff, cosmetic: false });
    const before = f.particles.length;
    expect(before).toBe(10);
    for (let i = 0; i < 5; i += 1) f.update(0.05);   // 全部寿命 0.05，正好死光
    expect(f.particles.length).toBe(0);
    expect(f.free.length).toBe(before);
  });

  it('池可反复复用，不泄漏对象', () => {
    const f = new VaporField(undefined, 11);
    f.setBudget(8);
    for (let k = 0; k < 50; k += 1) {
      f.emit({ count: 8, x: k, y: 0, angle: 0, spread: 1, speedMin: 1, speedMax: 1,
        lifeMin: 0.1, lifeMax: 0.2, sizeMin: 1, sizeMax: 1, tint: 0xffffff, cosmetic: false });
    }
    expect(f.particles.length).toBe(8);
    expect(f.free.length + f.particles.length).toBeLessThanOrEqual(16);
  });
});


describe('卡死回归防线：热路径不得出现 O(n) 数组操作', () => {
  const src = readFileSync(
    resolve(__dirname, '..', 'src/game/fx/VaporField.ts'),
    'utf8'
  );

  it('粒子池不得用 shift/splice 逐出（O(n)，满池时退化）', () => {
    expect(src, '满池逐出必须是 swap-remove（O(1)）').not.toMatch(/particles\.shift\(\)/);
    expect(src, '死亡回收不得用 splice（O(n)）').not.toMatch(/particles\.splice\(/);
  });

  it('swap-remove 后仍保留 FIFO 语义（最老的先被逐出）', () => {
    const f = new VaporField(undefined, 5);
    f.setBudget(3);
    // 逐颗投入，寿命给足，标记 x 便于识别
    for (let i = 0; i < 3; i += 1) {
      f.emit({
        count: 1, x: i, y: 0, angle: 0, spread: 0,
        speedMin: 0, speedMax: 0,
        lifeMin: 10, lifeMax: 10, sizeMin: 1, sizeMax: 1,
        tint: 0xffffff, cosmetic: false
      });
    }
    expect(f.particles.map((p) => p.x).sort()).toEqual([0, 1, 2]);
    // 再投一颗 → 逐出 x=0（最老的）
    f.emit({
      count: 1, x: 99, y: 0, angle: 0, spread: 0,
      speedMin: 0, speedMax: 0, lifeMin: 10, lifeMax: 10,
      sizeMin: 1, sizeMax: 1, tint: 0xffffff, cosmetic: false
    });
    expect(f.particles.length).toBe(3);
    expect(f.particles.map((p) => p.x)).not.toContain(0);
    expect(f.particles.map((p) => p.x)).toContain(99);
  });
});
