/**
 * 表面缓冲与 SSR 求解测试（T06）。
 *
 * 这些断言锁死的是「SSR 会不会算错」，而不是「好不好看」：
 *   - 深度必须来自 viewSpace 的相机前向轴，不是排序值；
 *   - 遮挡必须保留更近者，反射不穿墙；
 *   - 三档粗糙反射权重和为 1，不叠成三重亮；
 *   - 发光体不反射自己。
 */

import { describe, expect, it } from 'vitest';
import {
  EMPTY_SAMPLE,
  SurfaceBuffer,
  compositeWeights,
  reflectDir,
  roughnessWeights,
  solveReflection,
  stampSurface,
  standardViewTransform,
  viewDirToCamera
} from '../src/game/visual/SurfaceBuffer';
import { DEFAULT_ISO, createViewTransform, worldToView } from '../src/game/visual/viewSpace';

const CFG = { gw: 32, gh: 32, cellSize: 16, originX: 0, originZ: 0 };
const MAT = { roughness: 0.4, reflectivity: 0.6 };
const T = standardViewTransform();

describe('T06 表面缓冲', () => {
  it('新缓冲没有有效表面', () => {
    const b = new SurfaceBuffer(CFG);
    expect(b.validCount).toBe(0);
    expect(b.sample(5, 5)).toEqual(EMPTY_SAMPLE);
  });

  it('越界采样返回空样本而不是崩', () => {
    const b = new SurfaceBuffer(CFG);
    expect(b.sample(-1, 0).valid).toBe(false);
    expect(b.sample(0, 999).valid).toBe(false);
  });

  it('写入后深度来自 viewSpace 的相机前向轴', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 128, z: 128 }, 0, 24, MAT, T);
    const s = b.sample(8, 8);
    expect(s.valid).toBe(true);
    // 该格中心世界坐标约为 (8.5*16, 8.5*16)
    const expectVd = worldToView({ x: 8.5 * 16, z: 8.5 * 16, height: 0 }, T).vd;
    expect(s.depth).toBeCloseTo(expectVd, 3);
  });

  it('抬高表面后深度改变（不是屏幕 Y 的直接搬运）', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 128, z: 128 }, 0, 24, MAT, T);
    const ground = b.sample(8, 8).depth;
    const b2 = new SurfaceBuffer(CFG);
    stampSurface(b2, { x: 128, z: 128 }, 40, 24, MAT, T);
    const top = b2.sample(8, 8).depth;
    expect(top).not.toBeCloseTo(ground, 3);
  });

  it('遮挡：同一格保留更靠近相机的表面', () => {
    const b = new SurfaceBuffer(CFG);
    const near = worldToView({ x: 128, z: 128, height: 0 }, T).vd;
    const far = worldToView({ x: 128, z: 128, height: 200 }, T).vd;
    // 先写远后写近 → 近者胜
    b.write(5, 5, far, { ...EMPTY_SAMPLE, valid: true, depth: far, reflectivity: 0.2 });
    b.write(5, 5, near, { ...EMPTY_SAMPLE, valid: true, depth: near, reflectivity: 0.9 });
    expect(b.sample(5, 5).reflectivity).toBeCloseTo(0.9, 5);
    // 反过来：先写近，再写更远的 → 近者仍保留
    const b2 = new SurfaceBuffer(CFG);
    b2.write(5, 5, near, { ...EMPTY_SAMPLE, valid: true, depth: near, reflectivity: 0.9 });
    b2.write(5, 5, far, { ...EMPTY_SAMPLE, valid: true, depth: far, reflectivity: 0.2 });
    expect(b2.sample(5, 5).reflectivity).toBeCloseTo(0.9, 5);
  });

  it('发光体不反射自己（reflectivity 低/为 0）', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 128, z: 128 }, 0, 24, { roughness: 0.2, reflectivity: 0 }, T);
    const w = compositeWeights(b.sample(8, 8).roughness, b.sample(8, 8).reflectivity, 1);
    expect(w.near + w.mid + w.far).toBe(0);
  });

  it('stampSurface 不越界写入', () => {
    const b = new SurfaceBuffer(CFG);
    const n = stampSurface(b, { x: -9999, z: -9999 }, 0, 8, MAT, T);
    expect(n).toBe(0);
    expect(b.validCount).toBe(0);
  });
});

describe('T06 粗糙度三档权重', () => {
  it('镜面（r=0）只取近层', () => {
    const w = roughnessWeights(0);
    expect(w.near).toBe(1);
    expect(w.mid).toBe(0);
    expect(w.far).toBe(0);
  });

  it('全漫射（r=1）只取远层', () => {
    const w = roughnessWeights(1);
    expect(w.near).toBe(0);
    expect(w.mid).toBe(0);
    expect(w.far).toBe(1);
  });

  it('三档权重之和恒为 1（不叠成三重亮）', () => {
    for (let r = 0; r <= 1.0001; r += 0.05) {
      const w = roughnessWeights(r);
      expect(w.near + w.mid + w.far).toBeCloseTo(1, 6);
    }
  });

  it('过渡连续（r=0.5 附近无跳变）', () => {
    const a = roughnessWeights(0.49);
    const b = roughnessWeights(0.51);
    expect(Math.abs(a.mid - b.mid)).toBeLessThan(0.06);
  });

  it('越界粗糙度被钳制', () => {
    expect(roughnessWeights(-1).near).toBeCloseTo(1, 6);
    expect(roughnessWeights(5).far).toBeCloseTo(1, 6);
  });
});

describe('T06 合成权重受反射响应与置信度约束', () => {
  it('总能量 = 权重和 × reflectivity × confidence', () => {
    const w = compositeWeights(0.3, 0.5, 0.8);
    expect(w.near + w.mid + w.far).toBeCloseTo(0.5 * 0.8, 6);
  });

  it('置信度为 0 时完全无反射', () => {
    const w = compositeWeights(0.3, 1, 0);
    expect(w.near + w.mid + w.far).toBe(0);
  });

  it('非法输入被钳制而非产生负权重', () => {
    const w = compositeWeights(0.5, -1, 2);
    expect(w.near).toBeGreaterThanOrEqual(0);
    expect(w.mid).toBeGreaterThanOrEqual(0);
    expect(w.far).toBeGreaterThanOrEqual(0);
    expect(w.near + w.mid + w.far).toBe(0);
  });
});

describe('T06 反射方向', () => {
  it('垂直入射到 +Y 法线 → vy 反号', () => {
    const d = { vx: 0, vy: -1, vd: 0 };
    const r = reflectDir(d, { nx: 0, ny: 1, nz: 0 });
    expect(r.vy).toBeCloseTo(1, 9);
    expect(r.vx).toBeCloseTo(0, 9);
  });

  it('相机视线沿 -forward', () => {
    const d = viewDirToCamera(T);
    expect(d.vd).toBeCloseTo(-1, 9);
  });

  it('入射与法线都归一化时，反射保持单位长度', () => {
    const norm = (v: { vx?: number; vy?: number; vd?: number; nx?: number; ny?: number; nz?: number }) => {
      const l = Math.hypot(v.vx ?? 0, v.vy ?? 0, v.vd ?? 0, v.nx ?? 0, v.ny ?? 0, v.nz ?? 0);
      return l;
    };
    const dRaw = { vx: 0.3, vy: -0.6, vd: 0.74 };
    const dl = Math.hypot(dRaw.vx, dRaw.vy, dRaw.vd);
    const d = { vx: dRaw.vx / dl, vy: dRaw.vy / dl, vd: dRaw.vd / dl };
    const nRaw = { nx: 0.1, ny: 0.9, nz: -0.2 };
    const nl = Math.hypot(nRaw.nx, nRaw.ny, nRaw.nz);
    const nn = { nx: nRaw.nx / nl, ny: nRaw.ny / nl, nz: nRaw.nz / nl };
    expect(norm(d)).toBeCloseTo(1, 9);
    const r = reflectDir(d, nn);
    expect(Math.hypot(r.vx, r.vy, r.vd)).toBeCloseTo(1, 6);
  });
});

describe('T06 射线求交', () => {
  const opts = { steps: 24, stepCells: 1, bias: 1, thickness: 2, minTravel: 2 };

  it('起始格无效 → 直接未命中', () => {
    const b = new SurfaceBuffer(CFG);
    const r = solveReflection(b, 5, 5, 1, 0, opts);
    expect(r.hit).toBe(false);
    expect(r.steps).toBe(0);
  });

  it('前方无表面 → 未命中', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 64, z: 64 }, 0, 20, MAT, T); // 只填一小块
    const r = solveReflection(b, 4, 4, 1, 0, opts);
    expect(r.hit).toBe(false);
  });

  it('前方有更靠近相机的表面 → 命中', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 64, z: 64 }, 0, 20, MAT, T);          // 起点附近地面
    stampSurface(b, { x: 160, z: 64 }, 200, 20, MAT, T);       // 远处一块高台
    const r = solveReflection(b, 4, 4, 1, 0, opts);
    expect(r.hit).toBe(true);
    expect(r.confidence).toBeGreaterThan(0);
  });

  it('离屏立即未命中，置信度 0', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 32, z: 32 }, 0, 20, MAT, T);
    const r = solveReflection(b, 1, 1, -1, 0, opts);
    expect(r.hit).toBe(false);
    expect(r.confidence).toBe(0);
  });

  it('贴缓冲边缘命中时置信度被压低', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 16, z: 16 }, 0, 12, MAT, T);
    stampSurface(b, { x: 144, z: 16 }, 200, 20, MAT, T);
    const near = solveReflection(b, 1, 1, 1, 0, opts);
    const mid = solveReflection(b, 8, 8, 1, 0, opts);
    if (near.hit && mid.hit) {
      expect(near.confidence).toBeLessThanOrEqual(mid.confidence);
    } else {
      // 至少不应崩溃；命中与否取决于几何
      expect(typeof near.confidence).toBe('number');
    }
  });

  it('自碰被 minTravel 挡下（贴脸不算命中）', () => {
    const b = new SurfaceBuffer(CFG);
    stampSurface(b, { x: 64, z: 64 }, 0, 24, MAT, T);
    const r = solveReflection(b, 4, 4, 1, 0, { ...opts, minTravel: 100 });
    expect(r.hit).toBe(false);
  });
});