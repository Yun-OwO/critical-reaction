import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CAMERA_ZOOM_IN } from '../src/game/visual/cameraZoom';

/**
 * 相机基准缩放的守护。
 *
 * 为什么要有这个测试：这个倍率是「观感」参数，两个场景各算一遍 `Math.max(scaleX, scaleY)`，
 * 任何一处漏乘都会表现为「过场后镜头突然变远」——那种缺陷在截图里不明显、在单测里
 * 又不会自己暴露，所以这里同时锁住「值合理」与「两处都接上了」。
 */
describe('相机基准缩放', () => {
  it('拉近倍率是 > 1 的有限数（1.5 = 拉近 50%）', () => {
    expect(Number.isFinite(CAMERA_ZOOM_IN)).toBe(true);
    expect(CAMERA_ZOOM_IN).toBeGreaterThan(1);
    expect(CAMERA_ZOOM_IN).toBeCloseTo(1.5, 6);
  });

  it('GameScene 与 LobbyScene 的 setZoom 全部接上这个倍率', () => {
    for (const path of ['src/game/scenes/GameScene.ts', 'src/game/scenes/LobbyScene.ts']) {
      const src = readFileSync(path, 'utf8');
      // 1) 不允许出现「裸的」viewport 比例（漏乘的唯一写法）
      const bareRatios = src
        .split('\n')
        .filter((line) => /Math\.max\(scaleX, scaleY\)\s*;/.test(line));
      expect(bareRatios, `${path} 存在未乘 CAMERA_ZOOM_IN 的比例计算`).toEqual([]);
      // 2) 每处缩放要么直接乘了倍率，要么用的是已乘好的 scale 变量
      const zoomCalls = src.split('\n').filter((line) => /\.setZoom\(/.test(line));
      expect(zoomCalls.length, `${path} 应至少有一处 setZoom`).toBeGreaterThan(0);
      for (const line of zoomCalls) {
        const ok = /CAMERA_ZOOM_IN/.test(line) || /\.setZoom\(\s*scale\s*\)/.test(line) || /\.setZoom\(this\.baseZoom\)/.test(line);
        expect(ok, `${path}: ${line.trim()}`).toBe(true);
      }
      expect(src, `${path} 应 import CAMERA_ZOOM_IN`).toContain('CAMERA_ZOOM_IN');
    }
  });
});
