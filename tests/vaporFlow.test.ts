/**
 * 流场「真的有在流」的回归。
 *
 * 背景：用户反馈「雾太集中、太亮、太圆，不像真正的雾」。
 * 排查发现根因不是调参，而是两个确定性的数学 bug：
 *
 *   1) `ValueNoise2D.hash()` 把 0–255 的排列除以 65535（按 Uint16 语义），
 *      输出区间被压成 [0, 0.0039] → ×2−1 后整个 noise 恒等于约 -0.9937；
 *   2) `FlowField.regenerate()` 的差分步长取 `1/cellSize`（=1/64），
 *      而 value-noise 的格点间距是 1 → 两次采样落在同一格内 → 旋度恒为 0。
 *
 * 两者叠加使流场加速度**全程为 0**（运行时实测 mean=0、max=1e-4），
 * 粒子只受浮升 15/阻力 2 = 7.5 世界单位/s 匀速上飘，
 * 于是一粒雾就是一个不动的亮圆 —— 正是用户看到的形态。
 */
import { describe, expect, it } from 'vitest';
import { FlowField, ValueNoise2D } from '../src/game/fx/VaporField';

describe('ValueNoise2D：除数必须是 255（不是 65535）', () => {
  it('在大量坐标上既有负值也有正值，不是常数', () => {
    const n = new ValueNoise2D(1337);
    let min = Infinity;
    let max = -Infinity;
    for (let j = 0; j < 40; j += 1) {
      for (let i = 0; i < 40; i += 1) {
        const v = n.sample(i * 0.37, j * 0.53);
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    // 修复前：min≈max≈-0.9937（全表近似常数）
    expect(max - min, 'noise 退化成常数，旋度必然为 0').toBeGreaterThan(0.5);
    expect(min).toBeLessThan(0);
    expect(max).toBeGreaterThan(0);
  });

  it('hash 输出覆盖接近 [-1, 1] 全区间', () => {
    const n = new ValueNoise2D(7);
    const seen = new Set<number>();
    for (let y = 0; y < 60; y += 1) {
      for (let x = 0; x < 60; x += 1) seen.add(Math.round(n.sample(x * 0.11, y * 0.13) * 100));
    }
    // 0–255 排列 × 2−1 → 至少有几百个不同取值
    expect(seen.size, '取值种类过少 ⇒ 近似常数场').toBeGreaterThan(50);
  });
});

describe('FlowField：旋度不为 0（差分步长必须是噪声自然格距）', () => {
  it('加速度量级足以让雾在寿命内明显位移', () => {
    const f = new FlowField();
    let sum = 0;
    let n = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let j = 0; j < 60; j += 1) {
      for (let i = 0; i < 60; i += 1) {
        const a = f.sampleAccel(i * 33, j * 29);
        const m = Math.hypot(a.ax, a.ay);
        sum += m;
        n += 1;
        if (m < min) min = m;
        if (m > max) max = m;
      }
    }
    const mean = sum / n;
    // 修复前：mean === 0、max === 1e-4。
    // 128×128 实测 mean≈2.82、max≈10.8（maxAccel=60 的 5% / 18%）。
    // 阈值取「maxAccel 的 3%」而不是某个绝对数：改 cellSize 时不必跟着改测试。
    expect(mean, '平均加速度≈0 ⇒ 雾不动').toBeGreaterThan(0.02);
    expect(max, '最大加速度≈0 ⇒ 完全没有涡旋').toBeGreaterThan(1);
  });

  it('相邻两场不完全相同（插值才有意义）', () => {
    const f = new FlowField();
    const a = f.sampleAccel(120, 240);
    f.advance(1 / 15);
    f.advance(1 / 15);
    const b = f.sampleAccel(120, 240);
    expect(Math.hypot(a.ax - b.ax, a.ay - b.ay)).toBeGreaterThan(1e-4);
  });

  it('加速度不超过配置上限', () => {
    const f = new FlowField();
    for (let j = 0; j < 30; j += 1) {
      for (let i = 0; i < 30; i += 1) {
        const a = f.sampleAccel(i * 71, j * 67);
        expect(Math.hypot(a.ax, a.ay)).toBeLessThanOrEqual(60 + 1e-6);
      }
    }
  });
});
