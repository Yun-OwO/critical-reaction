/**
 * 环境光遮蔽与接地阴影（全局升级执行规格 T07 / §E3）
 *
 * 用户要求的「环境光遮蔽」在这里分两类实现，因为本作没有真正的三维几何：
 *
 *   1. **静态烘焙 AO** —— 房间生成时按地形块与墙脚缓存一次；
 *   2. **动态接触遮蔽** —— 移动主体每帧绘制小面积接触阴影。
 *
 * 为什么不用 SSAO：全屏 SSAO 依赖深度+法线+多采样，在本作这种 2.5D 精灵
 * 场景里既昂贵又不准确（`depth` 是排序值不是深度）。烘焙 + 接触是**正确**
 * 且成本可预测的路径，AO 这个要求因此是被满足的，不是被替换。
 *
 * 关键约束（规格 §E3）：
 *   - 只压暗**非发光受光面**；发光灯芯不能被 AO 涂黑；
 *   - 用 NORMAL/MULTIPLY 压暗，而不是 ADD（黑色 ADD 只会加亮）。
 */

import { worldToView, createViewTransform, DEFAULT_ISO, type SurfacePoint } from './viewSpace';

export interface AoProfile {
  /** 静态 AO 半径（世界单位） */
  radius: number;
  /** 静态 AO 强度 0..1 */
  strength: number;
  /** 动态接触阴影最大 alpha */
  contactAlpha: number;
}

export const AO_PRESETS: Record<'performance' | 'balanced' | 'fine', AoProfile> = {
  performance: { radius: 16, strength: 0.25, contactAlpha: 0.22 },
  balanced: { radius: 16, strength: 0.28, contactAlpha: 0.24 },
  fine: { radius: 18, strength: 0.32, contactAlpha: 0.26 }
};

/**
 * 墙脚 / 凹角 AO 采样。
 *
 * 返回该点的遮蔽强度 0..1：离阻挡物越近越暗。用于在地板上烘焙静态暗斑。
 */
export function staticOcclusion(
  px: number,
  pz: number,
  blockers: ReadonlyArray<{ x: number; z: number; half: number }>,
  profile: AoProfile = AO_PRESETS.balanced
): number {
  let occ = 0;
  for (const b of blockers) {
    // 到阻挡块矩形（近似为方形足迹）的距离
    const dx = Math.max(0, Math.abs(px - b.x) - b.half);
    const dz = Math.max(0, Math.abs(pz - b.z) - b.half);
    const d = Math.hypot(dx, dz);
    if (d >= profile.radius) continue;
    const t = 1 - d / profile.radius;
    // smoothstep：中心最暗、边缘平滑归零，不留硬环
    occ += t * t * (3 - 2 * t);
  }
  return Math.min(1, occ * profile.strength);
}

/**
 * 接地阴影椭圆。
 *
 * 返回一组可直接喂给 `Phaser.GameObjects.Ellipse` 的参数。
 * 中心比边缘更实（内层 + 外层两层合成），避免出现一个扁平的灰饼。
 */
export interface ContactShadow {
  /** 内层椭圆 */
  inner: { displayWidth: number; displayHeight: number; alpha: number; offsetY: number };
  /** 外层椭圆 */
  outer: { displayWidth: number; displayHeight: number; alpha: number; offsetY: number };
  /** 合成方式：必须是能压暗的，而不是 ADD */
  blendMode: 'NORMAL' | 'MULTIPLY';
}

/** 接地阴影随高度抬升而变淡变大（物体离开地面 → 影子散开变淡）。 */
export function contactShadow(
  bodyHeight: number,
  bodyWidth: number,
  profile: AoProfile = AO_PRESETS.balanced
): ContactShadow {
  const lift = Math.max(0, bodyHeight);
  const spread = 1 + Math.min(0.6, lift / 140);
  const fade = Math.max(0.15, 1 - lift / 220);
  const w = bodyWidth * spread;
  return {
    inner: {
      displayWidth: w * 0.62,
      displayHeight: w * 0.3,
      alpha: profile.contactAlpha * fade,
      offsetY: 34
    },
    outer: {
      displayWidth: w,
      displayHeight: w * 0.46,
      alpha: profile.contactAlpha * 0.4 * fade,
      offsetY: 36
    },
    // MULTIPLY：压暗地面。ADD 会让「黑色阴影」变成发亮的加法色
    blendMode: 'MULTIPLY'
  };
}

/**
 * 烘焙静态 AO 到网格。
 *
 * 房间生成时调用一次；运行期只查表，不做逐帧计算。
 */
export function bakeAoGrid(
  gw: number,
  gh: number,
  cellSize: number,
  originX: number,
  originZ: number,
  blockers: ReadonlyArray<{ x: number; z: number; half: number }>,
  profile: AoProfile = AO_PRESETS.balanced
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j += 1) {
    for (let i = 0; i < gw; i += 1) {
      const wx = originX + (i + 0.5) * cellSize;
      const wz = originZ + (j + 0.5) * cellSize;
      out[j * gw + i] = staticOcclusion(wx, wz, blockers, profile);
    }
  }
  return out;
}

/** 双线性采样 AO 网格（越界返回 0，表示该处无遮蔽）。 */
export function sampleAo(
  grid: Float32Array<ArrayBuffer>,
  gw: number,
  gh: number,
  cellSize: number,
  originX: number,
  originZ: number,
  wx: number,
  wz: number
): number {
  const gx = (wx - originX) / cellSize - 0.5;
  const gz = (wz - originZ) / cellSize - 0.5;
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const at = (ii: number, jj: number): number => {
    if (ii < 0 || ii >= gw || jj < 0 || jj >= gh) return 0;
    return grid[jj * gw + ii];
  };
  const a = at(i, j);
  const b = at(i + 1, j);
  const c = at(i, j + 1);
  const d = at(i + 1, j + 1);
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

/**
 * 发光体是否应被 AO 压暗。
 *
 * 明确为 false：AO 只作用于非发光受光面。灯芯被涂黑是最刺眼的错误。
 */
export function shouldOccludeEmissive(emissive: boolean): boolean {
  return !emissive;
}

/**
 * 把 AO 强度换算为 MULTIPLY 层的 alpha。
 *
 * MULTIPLY 下颜色趋近黑，因此 alpha 即遮蔽比例。
 */
export function aoToAlpha(occ: number): number {
  if (!(occ > 0)) return 0;
  return Math.min(0.6, Math.max(0, occ));
}

/** 供高度模型复用：确认地面高度点能稳定算出视图深度。 */
export function groundDepth(wx: number, wz: number): number {
  const t = createViewTransform(DEFAULT_ISO);
  const p: SurfacePoint = { x: wx, z: wz, height: 0 };
  return worldToView(p, t).vd;
}