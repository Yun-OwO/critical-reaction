import Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import { LightPool, PLAYER_LIGHT_POOL } from '../src/game/visual/LightPool';

function fixture() {
  const image = {
    setBlendMode: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
    setTint: vi.fn().mockReturnThis(), setAlpha: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(),
    destroy: vi.fn()
  };
  const scene = { add: { image: vi.fn(() => image) } } as unknown as Phaser.Scene;
  return { image, pool: new LightPool(scene, 'pool', 100, 200) };
}

describe('地面光池真实对象接线', () => {
  it('创建时就应用主题色和强度，而非白色 / alpha=1', () => {
    const { image } = fixture();
    expect(image.setTint).toHaveBeenCalledWith(PLAYER_LIGHT_POOL.color);
    expect(image.setAlpha).toHaveBeenCalledWith(PLAYER_LIGHT_POOL.intensity);
  });

  it('状态切换能改变现有光池颜色，不重建纹理', () => {
    const { image, pool } = fixture();
    pool.setColor(0xff8a4c);
    expect(image.setTint).toHaveBeenLastCalledWith(0xff8a4c);
  });

  it('强度关闭与恢复、跟随、投影尺寸和释放都作用于同一个图像', () => {
    const { image, pool } = fixture();
    pool.setIntensityScale(0);
    expect(image.setAlpha).toHaveBeenLastCalledWith(0);
    pool.setIntensityScale(0.7);
    expect(image.setAlpha).toHaveBeenLastCalledWith(PLAYER_LIGHT_POOL.intensity * 0.7);
    pool.setPosition(250, 310);
    expect(image.setPosition).toHaveBeenCalledWith(250, 310);
    pool.setScaleMul(0.5);
    expect(image.setDisplaySize).toHaveBeenLastCalledWith(260, 260 * 0.52);
    pool.destroy();
    expect(image.destroy).toHaveBeenCalledOnce();
  });
});
