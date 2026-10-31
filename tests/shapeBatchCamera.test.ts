import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * ShapeBatch 的相机变换回归锁。
 *
 * 背景（2026-10-31 用户反馈「敌人的电子环绕还没适配缩放」）：形状实例层早期在
 * 顶点着色器里只做了 `world -= cameraScroll`，完全没有走相机的视图矩阵。
 * 相机 zoom 还是 1 的时候看不出问题；`CAMERA_ZOOM_IN = 1.5` 一生效，轨道电子、
 * 弹体、印记等所有 ShapeBatch 内容的位置与尺寸就全部对不上。
 *
 * 这类缺陷纯靠逻辑单测测不出来（要跑 WebGL），所以这里用源码级守护：
 * 着色器必须消费 `uViewMatrix`，renderWebGL 必须把它从 `camera.matrixCombined` 传进去。
 */
const SRC = readFileSync(new URL('../src/game/fx/ShapeBatch.ts', import.meta.url), 'utf8');

describe('ShapeBatch 必须走相机视图矩阵（否则相机缩放后形状层错位）', () => {
  it('顶点着色器声明并使用了 uViewMatrix', () => {
    expect(SRC).toContain('uniform mat3 uViewMatrix;');
    expect(SRC).toContain('uViewMatrix * vec3(world, 1.0)');
  });

  it('顶点着色器不再用「只减 scroll」的近似变换', () => {
    expect(SRC).not.toMatch(/world\s*\-=\s*uCameraScrollAndAlpha\.xy/);
    expect(SRC).not.toMatch(/world\s*\+=.*uCameraScrollAndAlpha\.xy\s*\*\s*\(1\.0/);
  });

  it('renderWebGL 从 camera.matrixCombined 取视图矩阵并写入 uViewMatrix', () => {
    expect(SRC).toContain('camera.matrixCombined');
    expect(SRC).toMatch(/setUniform\(\s*'uViewMatrix'/);
  });

  it('投影矩阵仍走 drawingContext（与 SpriteGPULayer 提交器一致）', () => {
    expect(SRC).toContain('setProjectionMatrixFromDrawingContext(drawingContext)');
  });
});
