/**
 * 非发光材质目录（全局升级执行规格 T07 / §C3）
 *
 * ## 为什么需要一张表
 *
 * 规格 §C3 的 INIT 给了三组参数（地面金属 / 障碍绝缘体 / 终端反射面），
 * 但以前这些数字是散在各处注释里的**愿望**，没有任何代码消费它们——
 * 于是「材质影响受光响应」这条 MUST 实际上没有实现。
 * 把它们收进一张表之后：
 *   - 材质响应有了唯一事实源，`resolveMaterial()` 是唯一入口；
 *   - `materialSignature()` 给出可比较的签名，A/B 切换能断言「参数真的变了」；
 *   - 换材质只改表，不改渲染代码。
 *
 * ## 参数含义（受限 2.5D 模型，不是完整 PBR）
 *
 * - `roughness` 0..1：0 = 镜面，1 = 全漫射。决定高光带的**宽度与对比**。
 * - `metalness` 0..1：0 = 漫反射介质，1 = 金属。金属不吃漫反射，
 *   亮部对比更强、色相被材质色染色。
 * - `normalStrength`：法线扰动幅度，决定掠射高光被切碎的程度。
 * - `emissive`：该材质是否自发光。**发光体不进 AO**（灯芯被涂黑是最刺眼的错误）。
 * - `baseColor`：漫反射色，作为高光与 AO 之外的固有色。
 *
 * 光照方向沿规格：屏幕左上受光，投影光向量归一化自 (-0.4,-0.6,0.7)。
 * 这里的 `lightX/lightY` 就是它在屏幕平面上的分量，y 取负表示「来自上方」。
 */

export interface MaterialDef {
  readonly id: string;
  /** 玩家/文档可读名（不是渲染 id） */
  readonly label: string;
  readonly baseColor: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly normalStrength: number;
  readonly emissive: boolean;
}

export const MATERIALS = {
  /** 地面金属：规格 §C3 INIT roughness=0.55 / metalness=0.7 */
  floorMetal: {
    id: 'floorMetal', label: '地面金属',
    baseColor: 0x0b1e2d, roughness: 0.55, metalness: 0.7, normalStrength: 0.35, emissive: false
  },
  /** 障碍绝缘体：规格 §C3 INIT roughness=0.8 / metalness=0 */
  obstacleInsulator: {
    id: 'obstacleInsulator', label: '障碍绝缘体',
    baseColor: 0x14212e, roughness: 0.8, metalness: 0, normalStrength: 0.2, emissive: false
  },
  /** 终端反射面：规格 §C3 INIT roughness=0.3 / metalness=0.6 */
  terminalMirror: {
    id: 'terminalMirror', label: '终端反射面',
    baseColor: 0x10293a, roughness: 0.3, metalness: 0.6, normalStrength: 0.55, emissive: false
  },
  /** 液面：更镜面、更弱的法线（液面本就接近平面） */
  liquidSurface: {
    id: 'liquidSurface', label: '液面',
    baseColor: 0x0d2f42, roughness: 0.18, metalness: 0.35, normalStrength: 0.12, emissive: false
  },
  /** 发光主体：只作参照。`emissive: true` ⇒ 不接受 AO。 */
  emissiveCore: {
    id: 'emissiveCore', label: '发光主体',
    baseColor: 0x67e8f9, roughness: 0.5, metalness: 0, normalStrength: 0, emissive: true
  }
} as const satisfies Record<string, MaterialDef>;

export type MaterialId = keyof typeof MATERIALS;

export const MATERIAL_IDS = Object.keys(MATERIALS) as MaterialId[];

export function resolveMaterial(id: string): MaterialDef {
  return Object.prototype.hasOwnProperty.call(MATERIALS, id)
    ? MATERIALS[id as MaterialId]
    : MATERIALS.floorMetal;
}

/**
 * 材质签名：把影响成像的参数压成一个可比较的短字符串。
 *
 * A/B 验证要用它断言「切换参数后成像参数确实变了」，
 * 否则「两张图看起来一样」和「参数没生效」分不开。
 */
export function materialSignature(m: MaterialDef): string {
  return [m.roughness.toFixed(3), m.metalness.toFixed(3), m.normalStrength.toFixed(3), m.emissive ? 'E' : '-'].join('/');
}

/**
 * 高光带宽度（世界单位）：粗糙度越高越宽越弱，镜面越窄越强。
 *
 * 直接从 roughness 导出，而不是给每个材质手调一个数字——
 * 这样「换粗糙度真的改变高光响应」是可验证的（见 tests/materialCatalog.test.ts）。
 */
export function specularWidth(m: MaterialDef): number {
  return 12 + m.roughness * 90;
}

/**
 * 高光强度 0..1。
 *
 * 金属不吃漫反射：亮度取自镜面 + 金属度加权，而非漫反射基底。
 * 所以同样 roughness 下 metalness 越高，高光越亮、覆盖越小。
 */
export function specularIntensity(m: MaterialDef): number {
  const mirror = 1 - m.roughness;
  return 0.12 + mirror * (0.28 + m.metalness * 0.5);
}

/** 高光带中心相对光源方向的偏移比例（屏幕左上受光 ⇒ 偏向左上）。 */
export const LIGHT_DIR = Object.freeze({ x: -0.4, y: -0.6, z: 0.7 });

/** 归一化后的屏幕平面光照分量（y 为负 = 来自屏幕上方）。 */
export const LIGHT_PLANE = Object.freeze({
  x: LIGHT_DIR.x / Math.hypot(LIGHT_DIR.x, LIGHT_DIR.y),
  y: LIGHT_DIR.y / Math.hypot(LIGHT_DIR.x, LIGHT_DIR.y)
});
