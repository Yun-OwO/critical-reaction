/**
 * 辅助表面缓冲与屏幕空间反射求解（全局升级执行规格 T06 / §E2）
 *
 * 这一层是**纯逻辑**，不引用 Phaser：把「哪些像素有表面、表面有多高、朝向如何」
 * 组织成可采样结构，再在其上做射线求交。渲染层（T06 的合成部分）只负责
 * 把它算出的采样结果贴到地面上。
 *
 * 为什么需要它（规格 §E2 的硬约束）：
 *   - 不能拿屏幕 Y 当深度——它同时混了 z 与 height；
 *   - 不能拿 Phaser 的 `depth` 当深度——它混了图层常量；
 *   - 微粒 / HUD / 透明灯芯**不写**虚假表面深度，否则反射会抓到发光粒子。
 *
 * 坐标约定沿用 `viewSpace.ts`：
 *   世界 (x, z, height) → 视图 (vx, vy, vd=dot(p,forward)) → 屏幕 (sx, sy)
 *   `forward` 是等距投影零空间方向，即真实相机前向轴。
 */

import {
  DEFAULT_ISO,
  createViewTransform,
  worldToView,
  type IsoConfig,
  type SurfacePoint,
  type ViewTransform
} from './viewSpace';

/** 一格表面记录。 */
export interface SurfaceSample {
  /** 视图深度 vd（相机前向距离）。射线沿 forward 前进时它应当**增大**。 */
  depth: number;
  /** 法线（视图空间单位向量）。地面为 (0,1,0)，抬起的顶面会偏。 */
  nx: number;
  ny: number;
  nz: number;
  /** 粗糙度 0..1（0=镜面，1=全漫射） */
  roughness: number;
  /** 材质反射响应 0..1（非发光 1，发光体 0——发光体不该反射自己） */
  reflectivity: number;
  /** 是否为有效表面（false = 空，参与求交会被跳过） */
  valid: boolean;
}

export const EMPTY_SAMPLE: Readonly<SurfaceSample> = Object.freeze({
  depth: Number.POSITIVE_INFINITY,
  nx: 0,
  ny: 1,
  nz: 0,
  roughness: 1,
  reflectivity: 0,
  valid: false
});

/** 表面缓冲尺寸。 */
export interface SurfaceBufferConfig {
  gw: number;
  gh: number;
  /** 每格对应的世界单位 */
  cellSize: number;
  /** 缓冲覆盖区域左上角（世界 x） */
  originX: number;
  /** 缓冲覆盖区域左上角（世界 z） */
  originZ: number;
}

export class SurfaceBuffer {
  public readonly depth: Float32Array;
  public readonly normal: Float32Array;
  public readonly rough: Float32Array;
  public readonly refl: Float32Array;
  public readonly valid: Uint8Array;

  public constructor(public readonly cfg: SurfaceBufferConfig) {
    const n = cfg.gw * cfg.gh;
    this.depth = new Float32Array(n).fill(Number.POSITIVE_INFINITY);
    this.normal = new Float32Array(n).fill(1); // 默认 +Y
    this.rough = new Float32Array(n).fill(1);
    this.refl = new Float32Array(n);
    this.valid = new Uint8Array(n);
  }

  public index(i: number, j: number): number {
    return j * this.cfg.gw + i;
  }

  public inBounds(i: number, j: number): boolean {
    return i >= 0 && i < this.cfg.gw && j >= 0 && j < this.cfg.gh;
  }

  /**
   * 写入一个表面格。
   *
   * 采用**保留更靠近相机者**的策略：vd 越小越近。两个表面投影到同一格时，
   * 近的那个挡住远的——这正是可见性（遮挡）的近似，也是 SSR 不该穿墙的原因。
   */
  public write(i: number, j: number, depth: number, n: SurfaceSample): void {
    if (!this.inBounds(i, j)) return;
    const k = this.index(i, j);
    if (this.valid[k] === 1 && this.depth[k] <= depth) return;
    this.depth[k] = depth;
    this.normal[k * 3 + 0] = n.nx;
    this.normal[k * 3 + 1] = n.ny;
    this.normal[k * 3 + 2] = n.nz;
    this.rough[k] = n.roughness;
    this.refl[k] = n.reflectivity;
    this.valid[k] = 1;
  }

  public sample(i: number, j: number): SurfaceSample {
    if (!this.inBounds(i, j)) return EMPTY_SAMPLE;
    const k = this.index(i, j);
    if (this.valid[k] === 0) return EMPTY_SAMPLE;
    return {
      depth: this.depth[k],
      nx: this.normal[k * 3 + 0],
      ny: this.normal[k * 3 + 1],
      nz: this.normal[k * 3 + 2],
      roughness: this.rough[k],
      reflectivity: this.refl[k],
      valid: true
    };
  }

  /** 供自检：多少格有有效表面。 */
  public get validCount(): number {
    let n = 0;
    for (let k = 0; k < this.valid.length; k += 1) n += this.valid[k];
    return n;
  }
}

/**
 * 把一个「脚点 + 高度 + 材质」写进缓冲。
 *
 * 顶面的高度与法线都由 `viewSpace` 推导，而不是靠猜——这是「地形高度模型
 * 必须同源」的实现：画面里抬高多少，这里就抬高多少。
 */
export function stampSurface(
  buf: SurfaceBuffer,
  foot: { x: number; z: number },
  height: number,
  halfExtent: number,
  material: { roughness: number; reflectivity: number },
  t: ViewTransform = createViewTransform(DEFAULT_ISO)
): number {
  const { cellSize, originX, originZ } = buf.cfg;
  const i0 = Math.max(0, Math.floor((foot.x - halfExtent - originX) / cellSize));
  const i1 = Math.min(buf.cfg.gw - 1, Math.ceil((foot.x + halfExtent - originX) / cellSize));
  const j0 = Math.max(0, Math.floor((foot.z - halfExtent - originZ) / cellSize));
  const j1 = Math.min(buf.cfg.gh - 1, Math.ceil((foot.z + halfExtent - originZ) / cellSize));
  let n = 0;
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const wx = originX + (i + 0.5) * cellSize;
      const wz = originZ + (j + 0.5) * cellSize;
      if (Math.abs(wx - foot.x) > halfExtent || Math.abs(wz - foot.z) > halfExtent) continue;
      const p: SurfacePoint = { x: wx, z: wz, height };
      const v = worldToView(p, t);
      // 顶面法线：地面法线为 (0,1,0)；抬起后按 height 归一化，
      // 与 viewSpace 的 forward 同源（不是另拍脑袋的法线）
      const vn = worldToView({ x: 0, z: 0, height: 1 }, t);
      buf.write(i, j, v.vd, {
        depth: v.vd,
        nx: vn.vx,
        ny: vn.vy,
        nz: vn.vd,
        roughness: material.roughness,
        reflectivity: material.reflectivity,
        valid: true
      });
      n += 1;
    }
  }
  return n;
}

/** 入射方向：从表面指向相机的视图空间单位向量。 */
export function viewDirToCamera(t: ViewTransform): { vx: number; vy: number; vd: number } {
  // 正交相机：视线沿 -forward
  return { vx: 0, vy: 0, vd: -1 };
}

/** 反射方向 R = D - 2(D·N)N。 */
export function reflectDir(
  d: { vx: number; vy: number; vd: number },
  n: { nx: number; ny: number; nz: number }
): { vx: number; vy: number; vd: number } {
  const dot = d.vx * n.nx + d.vy * n.ny + d.vd * n.nz;
  const k = 2 * dot;
  return { vx: d.vx - k * n.nx, vy: d.vy - k * n.ny, vd: d.vd - k * n.nz };
}

/**
 * 粗糙度 → 多级反射混合权重（规格 §E2 固定起点）。
 *
 *   r ≤ 0.5 : 近/中 = (1-2r)/(2r)，远 = 0
 *   r > 0.5 : 中/远 = (2-2r)/(2r-1)，近 = 0
 *
 * 三个权重和为 1，保证「不连续显示三张重影」——镜面区只取近层。
 */
export function roughnessWeights(roughness: number): { near: number; mid: number; far: number } {
  const r = Math.max(0, Math.min(1, roughness));
  if (r <= 0.5) return { near: 1 - 2 * r, mid: 2 * r, far: 0 };
  return { near: 0, mid: 2 - 2 * r, far: 2 * r - 1 };
}

export interface RayHitResult {
  hit: boolean;
  /** 命中格索引；未命中为 -1 */
  cell: number;
  /** 命中时该处表面深度 */
  depth: number;
  /** 0..1 置信度：粗糙反射与边缘衰减的乘积 */
  confidence: number;
  /** 实际走了多少步 */
  steps: number;
}

export interface SolveOptions {
  steps: number;
  /**
   * 射线前进方向对应的深度符号。
   *
   * 必须显式给出，不能假设「深度总是变大」：
   * 本项目的等距投影里 **世界 +Y（向上）映射为 +vd（远离相机）**，
   * 于是地面法线反射出的射线 `R.vd < 0`，是**朝相机**行进的。
   * 若沿用「命中=深度变大」的旧判据，反射永远命中不到任何东西
   * （表现为 SSR 全黑，而代码看上去完全正常）。
   */
  depthSign?: number;
  /** 每步在屏幕平面上的位移（格单位） */
  stepCells: number;
  /** 掠射自交偏置（视图单位） */
  bias: number;
  /** 命中厚度（视图单位） */
  thickness: number;
  /** 沿视线方向允许的最小前进量，防止原地自碰 */
  minTravel: number;
}

/**
 * 屏幕空间反射求交。
 *
 * 从某个反射面出发，沿反射方向在**辅助表面缓冲**上步进，寻找真正挡在前面的
 * 表面。由于缓冲存在的是视图深度 vd，射线每步应比当前位置的深度更靠近相机
 * 才算命中——这与 depthFromXZ 的排序值无关，是真实的几何关系。
 */
export function solveReflection(
  buf: SurfaceBuffer,
  startI: number,
  startJ: number,
  dirI: number,
  dirJ: number,
  opts: SolveOptions
): RayHitResult {
  const here = buf.sample(startI, startJ);
  if (!here.valid) return { hit: false, cell: -1, depth: 0, confidence: 0, steps: 0 };
  let ci = startI;
  let cj = startJ;
  for (let s = 1; s <= opts.steps; s += 1) {
    ci = Math.round(startI + dirI * opts.stepCells * s);
    cj = Math.round(startJ + dirJ * opts.stepCells * s);
    if (!buf.inBounds(ci, cj)) return { hit: false, cell: -1, depth: 0, confidence: 0, steps: s };
    const there = buf.sample(ci, cj);
    if (!there.valid) continue;
    // 命中条件：沿射线**行进方向**深度显著变化。
    // 符号由 depthSign 决定：+1 = 远离相机，-1 = 靠近相机。
    const sign = opts.depthSign === undefined ? 1 : (opts.depthSign >= 0 ? 1 : -1);
    if ((there.depth - here.depth) * sign > opts.bias + opts.thickness) {
      const travel = Math.hypot(ci - startI, cj - startJ);
      if (travel < opts.minTravel) continue;
      // 边缘置信度：靠近缓冲边缘反射源可能被裁出
      const edgeI = Math.min(ci, buf.cfg.gw - 1 - ci);
      const edgeJ = Math.min(cj, buf.cfg.gh - 1 - cj);
      const edge = Math.min(edgeI, edgeJ) / Math.max(1, Math.min(buf.cfg.gw, buf.cfg.gh) * 0.25);
      const conf = Math.max(0, Math.min(1, edge));
      return { hit: true, cell: buf.index(ci, cj), depth: there.depth, confidence: conf, steps: s };
    }
  }
  return { hit: false, cell: -1, depth: 0, confidence: 0, steps: opts.steps };
}

/**
 * 合成三档粗糙反射的最终权重：乘上材质反射响应与置信度。
 *
 * 关键：**不每层全强度 ADD**——总能量必须受 reflectivity 与 confidence 控制，
 * 否则会出现三重过亮。
 */
export function compositeWeights(
  roughness: number,
  reflectivity: number,
  confidence: number
): { near: number; mid: number; far: number } {
  const w = roughnessWeights(roughness);
  const gain = Math.max(0, Math.min(1, reflectivity)) * Math.max(0, Math.min(1, confidence));
  return { near: w.near * gain, mid: w.mid * gain, far: w.far * gain };
}

/** 投影变换辅助：从配置取一个标准 ViewTransform，避免各处重复构造。 */
export function standardViewTransform(cfg: IsoConfig = DEFAULT_ISO): ViewTransform {
  return createViewTransform(cfg);
}