/**
 * 非径向密度核与相位推进的守护测试。
 *
 * 背景（评审发现，2026-10-18）：
 *   Major#1  `WISP_ADVECT` 单位错配：相位直接加进噪声格坐标，
 *            纹路世界速度 = 相位速率 / freq。旧值 0.35 使纹路速度
 *            = 24.5× 雾体速度，雾面高频沸腾。修复后 = 1/70，
 *            「纹路滚动速度与雾体自身移动速度同量级」才成立。
 *   Minor#2  `wispKernelWeight` 在 aspect=1 / wobble=0 时与径向参考核
 *            `kernelWeight` 逐格相等 —— 这一等价性曾被声称但无测试守护。
 */
import { describe, expect, it } from 'vitest';
import {
  WISP_ADVECT,
  WISP_NOISE_LEN,
  WISP_PHASE_WRAP,
  WISP_WOBBLE_MAX,
  kernelWeight,
  makeWispFrame,
  splatDensity,
  wispKernelWeight,
  type WispKernelFrame
} from '../src/game/fx/VaporField';

describe('WISP_ADVECT：纹路滚动速度必须与雾体速度同量级', () => {
  it('常量 = 1 / WISP_NOISE_LEN（相位进的是噪声格坐标）', () => {
    expect(WISP_NOISE_LEN).toBe(70);
    expect(Math.abs(WISP_ADVECT - 1 / WISP_NOISE_LEN)).toBeLessThan(1e-12);
    // 回绕语义不许被顺手改掉
    expect(WISP_PHASE_WRAP).toBe(4096);
  });

  it('纹路世界速度 = 雾体速度（相位速率 / freq = speed）', () => {
    // 纹路速度 = (speed·dt·WISP_ADVECT) / dt / freq = speed·WISP_ADVECT/freq
    const speed = 18; // GM 档上限
    const dt = 1 / 60;
    const dPhase = speed * dt * WISP_ADVECT; // 修复前的 0.35 会放大 24.5 倍
    const patternSpeed = dPhase / dt / (1 / WISP_NOISE_LEN);
    expect(patternSpeed / speed).toBeCloseTo(1, 6);
  });
});

describe('wispKernelWeight：各向同性退化与边界', () => {
  const R = 24;

  it('aspect=1 & wobble=0 时与 kernelWeight 逐格相等（maxDiff < 1e-12）', () => {
    const f: WispKernelFrame = makeWispFrame(1, 0, 0, 0);
    let maxDiff = 0;
    for (let j = 0; j < 200; j += 1) {
      for (let i = 0; i < 200; i += 1) {
        const dx = (i - 100) * (R / 25);
        const dy = (j - 100) * (R / 25);
        maxDiff = Math.max(
          maxDiff,
          Math.abs(wispKernelWeight(dx, dy, R, f) - kernelWeight(Math.hypot(dx, dy), R))
        );
      }
    }
    // 评审实测 2.776e-16（esbuild 打包真实源码）
    expect(maxDiff).toBeLessThan(1e-12);
  });

  it('wobble>0：权重无负值、边界精确衰减到 0', () => {
    const f = makeWispFrame(2.2, 0.7, 0.5, WISP_WOBBLE_MAX);
    let min = Infinity;
    let max = -Infinity;
    for (let j = 0; j < 160; j += 1) {
      for (let i = 0; i < 160; i += 1) {
        const dx = (i - 80) * (R / 20);
        const dy = (j - 80) * (R / 20);
        const w = wispKernelWeight(dx, dy, R, f);
        min = Math.min(min, w);
        max = Math.max(max, w);
      }
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(min).toBeLessThan(1e-6);
    expect(max).toBeGreaterThan(0.5);
  });

  it('核沿 orient 真被拉长：长轴端权重 > 短轴端权重', () => {
    const aspect = 2;
    const f = makeWispFrame(aspect, 0, 0, 0); // orient=0，长轴 = x
    const along = wispKernelWeight(R * (aspect - 0.25), 0, R, f);
    const across = wispKernelWeight(0, R * (aspect - 0.25), R, f);
    expect(along).toBeGreaterThan(0);
    expect(across).toBe(0); // 短轴在 R 处必须归零
  });
});

describe('splatDensity：与渲染器写帧一致', () => {
  it('缺省 phase=0 / wobble=WISP_WOBBLE_MAX，与渲染器写帧同一分布', () => {
    const gw = 48;
    const cell = 10;
    const gridA = new Float32Array(gw * gw);
    const gridB = new Float32Array(gw * gw);
    const px = gw * cell * 0.5;
    const py = gw * cell * 0.5;
    const coreRadius = 16;
    const aspect = 1.8;
    const orient = 0.9;
    const weight = 1;
    const coreScale = 2;
    const originX = 0;
    const originY = 0;
    splatDensity(gridA, gw, gw, cell, originX, originY, px, py, coreRadius, weight, coreScale, aspect, orient);
    // 手工复现渲染器路径：r = coreRadius·coreScale，帧 = makeWispFrame(aspect, orient, 0, WISP_WOBBLE_MAX)，
    // 且噪声锚必须写到世界坐标 ox/oy —— 漏了这两行，断言钉住的是一条错误的等价关系。
    const r = coreRadius * coreScale;
    const f = makeWispFrame(aspect, orient, 0, WISP_WOBBLE_MAX);
    f.ox = px;
    f.oy = py;
    const cx = (px - originX) / cell;
    const cy = (py - originY) / cell;
    for (let j = 0; j < gw; j += 1) {
      for (let i = 0; i < gw; i += 1) {
        gridB[j * gw + i] = wispKernelWeight((i + 0.5 - cx) * cell, (j + 0.5 - cy) * cell, r, f) * weight;
      }
    }
    let maxDiff = 0;
    for (let n = 0; n < gridA.length; n += 1) maxDiff = Math.max(maxDiff, Math.abs(gridA[n] - gridB[n]));
    expect(maxDiff).toBeLessThan(1e-12);
  });
});
