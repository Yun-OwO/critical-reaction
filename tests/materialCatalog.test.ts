import { describe, expect, it } from 'vitest';
import {
  LIGHT_DIR,
  LIGHT_PLANE,
  MATERIALS,
  MATERIAL_IDS,
  materialSignature,
  resolveMaterial,
  specularIntensity,
  specularWidth,
  type MaterialDef
} from '../src/game/visual/materialCatalog';

/**
 * 非发光材质目录（规格 T07 / §C3）
 *
 * 这一组断言盯的是 §C3 的 MUST：「地面/障碍/终端法线和粗糙度**确实改变**
 * 受光/高光/反射响应」。以前这些参数是注释里的愿望，没有任何代码消费，
 * 于是这条 MUST 从未成立。现在参数必须落在表里、且必须能导出不同的成像参数。
 */
describe('§C3 材质参数', () => {
  it('地面金属 / 障碍绝缘体 / 终端反射面严格等于规格 INIT 值', () => {
    expect(MATERIALS.floorMetal.roughness).toBe(0.55);
    expect(MATERIALS.floorMetal.metalness).toBe(0.7);
    expect(MATERIALS.obstacleInsulator.roughness).toBe(0.8);
    expect(MATERIALS.obstacleInsulator.metalness).toBe(0);
    expect(MATERIALS.terminalMirror.roughness).toBe(0.3);
    expect(MATERIALS.terminalMirror.metalness).toBe(0.6);
  });

  it('三种材质的成像签名互不相同（切换参数确实会改变响应）', () => {
    const sigs = MATERIAL_IDS.map(id => materialSignature(MATERIALS[id]));
    expect(new Set(sigs).size).toBe(sigs.length);
  });

  it('粗糙度确实改变高光：越粗糙 → 带越宽、越弱', () => {
    const mirror = MATERIALS.terminalMirror;   // roughness 0.3
    const rough = MATERIALS.obstacleInsulator; // roughness 0.8
    expect(specularWidth(rough)).toBeGreaterThan(specularWidth(mirror));
    expect(specularIntensity(rough)).toBeLessThan(specularIntensity(mirror));
  });

  it('金属度确实改变高光：同粗糙度下金属更亮', () => {
    const base: MaterialDef = { ...MATERIALS.floorMetal, metalness: 0 };
    const metal: MaterialDef = { ...MATERIALS.floorMetal, metalness: 1 };
    expect(specularIntensity(metal)).toBeGreaterThan(specularIntensity(base));
  });

  it('未知 id 回落到地面金属，而不是 undefined', () => {
    expect(resolveMaterial('不存在').id).toBe('floorMetal');
    expect(resolveMaterial('floorMetal').id).toBe('floorMetal');
  });
});

describe('统一照明：屏幕左上受光（规格 §C3）', () => {
  it('光向量来自 (-0.4,-0.6,0.7)', () => {
    expect(LIGHT_DIR.x).toBeCloseTo(-0.4, 6);
    expect(LIGHT_DIR.y).toBeCloseTo(-0.6, 6);
    expect(LIGHT_DIR.z).toBeCloseTo(0.7, 6);
  });

  it('屏幕平面分量指向左上（x<0 且 y<0），且已归一化', () => {
    expect(LIGHT_PLANE.x).toBeLessThan(0);
    expect(LIGHT_PLANE.y).toBeLessThan(0);
    expect(Math.hypot(LIGHT_PLANE.x, LIGHT_PLANE.y)).toBeCloseTo(1, 6);
  });
});

describe('发光主体不接受 AO（§E3 硬约束）', () => {
  it('emissiveCore 标记为发光，其余为非发光', () => {
    expect(MATERIALS.emissiveCore.emissive).toBe(true);
    for (const id of ['floorMetal', 'obstacleInsulator', 'terminalMirror', 'liquidSurface']) {
      expect(MATERIALS[id as keyof typeof MATERIALS].emissive).toBe(false);
    }
  });

  it('发光材质没有法线扰动（发光体不参与受光响应）', () => {
    expect(MATERIALS.emissiveCore.normalStrength).toBe(0);
  });
});
