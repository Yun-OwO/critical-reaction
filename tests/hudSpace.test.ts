import { describe, expect, it } from 'vitest';
import { hudPlacement } from '../src/game/visual/hudSpace';

/**
 * `hudPlacement()` 把「屏幕像素」反解成「被放大相机下的对象摆放位置」。
 * 用假场景与相机核对数学：缩放补偿必须让对象最终出现在请求的屏幕坐标上。
 */
describe('hudPlacement（相机缩放反解）', () => {
  it('zoom 为 1 时位置与缩放就是原值', () => {
    const p = hudPlacement(
      { cameras: { main: { zoom: 1 } }, scale: { width: 1280, height: 720 } } as never,
      40, 22,
    );
    expect(p).toEqual({ x: 40, y: 22, scale: 1 });
  });

  it('zoom 1.2 时反解出的中心保持视口中心，边缘被收回', () => {
    const p = hudPlacement(
      { cameras: { main: { zoom: 1.2 } }, scale: { width: 1280, height: 720 } } as never,
      40, 22,
    );
    // 屏幕 = 中心 + (世界 - 中心) * zoom ⇒ 世界 = 中心 + (屏幕 - 中心) / zoom
    expect(p.x).toBeCloseTo(1280 / 2 + (40 - 1280 / 2) / 1.2, 5);
    expect(p.y).toBeCloseTo(720 / 2 + (22 - 720 / 2) / 1.2, 5);
    expect(p.scale).toBeCloseTo(1 / 1.2, 5);
  });

  it('zoom 缺失时按 1 处理（不能产生 NaN）', () => {
    const p = hudPlacement(
      { cameras: { main: { zoom: undefined } }, scale: { width: 873, height: 393 } } as never,
      100, 60,
    );
    expect(p.x).toBe(100);
    expect(p.y).toBe(60);
    expect(p.scale).toBe(1);
  });
});
