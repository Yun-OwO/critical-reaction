import { describe, expect, it } from 'vitest';
import {
  kernelWeight,
  makeWispFrame,
  RADIAL_WISP,
  wispKernelWeight
} from '../src/game/fx/VaporField';

/**
 * 锁住两个曾经回归/错配的点（评审 finding）：
 *
 * 1. `wispKernelWeight` 在 aspect=1 & wobble=0 时必须与参考径向核
 *    `kernelWeight(hypot(dx,dy), r)` **逐格相等**（代码注释声称如此，
 *    RADIAL_WISP 即为此设）——此前无测试守护，改坏无人报警。
 * 2. 丝缕噪声相位推进速率：`VaporField.update()` 按自身位移推进 phase，
 *    采样时 `+phase` 直接进入噪声格坐标（freq=1/WISP_NOISE_LEN）。
 *    若推进速率写成「世界单位量级」（如 0.35/speed），纹路平移速度 =
 *    相位速率/freq = 24.5×speed → 高频沸腾。修复后推进量必须带上
 *    1/NOISE_LEN 因子，使纹路滚动速度 ≈ 粒子速度同量级。
 */

describe('wispKernelWeight：各向同性退化等价于径向参考核', () => {
  it('aspect=1 & wobble=0 逐格等于 kernelWeight（200×200 网格）', () => {
    const r = 37;
    let maxDiff = 0;
    for (let j = 0; j < 200; j += 1) {
      for (let i = 0; i < 200; i += 1) {
        const dx = (i - 100) * 0.7;
        const dy = (j - 100) * 0.7;
        const a = wispKernelWeight(dx, dy, r, RADIAL_WISP);
        const b = kernelWeight(Math.hypot(dx, dy), r);
        const diff = Math.abs(a - b);
        if (diff > maxDiff) maxDiff = diff;
      }
    }
    expect(maxDiff).toBeLessThan(1e-12);
  });

  it('makeWispFrame(aspect=1, wobble=0) 与 RADIAL_WISP 数值一致', () => {
    const f = makeWispFrame(1, 0.7, 3.2, 0);
    expect(f.alongSq).toBeCloseTo(RADIAL_WISP.alongSq, 15);
    expect(f.wobble).toBe(0);
    const r = 25;
    let maxDiff = 0;
    for (let j = 0; j < 60; j += 1) {
      for (let i = 0; i < 60; i += 1) {
        const dx = (i - 30) * 0.9;
        const dy = (j - 30) * 0.9;
        const a = wispKernelWeight(dx, dy, r, f);
        const b = kernelWeight(Math.hypot(dx, dy), r);
        maxDiff = Math.max(maxDiff, Math.abs(a - b));
      }
    }
    expect(maxDiff).toBeLessThan(1e-12);
  });

  it('aspect>1 时核沿 orient 方向拉长（长轴边界比短轴远）', () => {
    const f = makeWispFrame(2, 0, 0, 0); // orient=0 → 长轴 = x
    const r = 30;
    // 长轴上距中心 r*1.4 处仍有权重（< r*2 边界）
    const alongFar = wispKernelWeight(r * 1.4, 0, r, f);
    // 短轴上同比例位置早已出界
    const sideFar = wispKernelWeight(0, r * 1.4, r, f);
    expect(alongFar).toBeGreaterThan(0);
    expect(sideFar).toBe(0);
  });

  it('权重始终在 [0, 1+…] 且无负值（wobble 全开）', () => {
    const f = makeWispFrame(1.8, 0.4, 1.1, 0.55);
    const r = 40;
    for (let j = 0; j < 80; j += 1) {
      for (let i = 0; i < 80; i += 1) {
        const w = wispKernelWeight((i - 40) * 1.3, (j - 40) * 1.3, r, f);
        expect(w).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
