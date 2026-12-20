import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { animateField, fieldFrame, fieldSheets } from '../src/game/visual/fieldMotion';

describe('光场动画', () => {
  it('所有角色、敌人、门标与拾取物都有对应的透明 WebP 序列', () => {
    const keys = ['actors','enemies','icons'].flatMap(dir => readdirSync(`assets/sprites/${dir}`).filter(f => f.endsWith('.svg')).map(f => f.slice(0,-4)));
    expect(Object.keys(fieldSheets).sort()).toEqual(keys.sort());
    for (const key of keys) {
      const sheet = fieldSheets[key];
      const bytes = readFileSync(`assets/fields/${key}.webp`);
      expect(bytes.toString('ascii', 8, 16)).toBe('WEBPVP8X');
      expect(bytes[20] & 16).toBe(16);
      expect(bytes.readUIntLE(24, 3) + 1).toBe(sheet.cols * sheet.width);
      expect(bytes.readUIntLE(27, 3) + 1).toBe(Math.ceil(sheet.frames / sheet.cols) * sheet.height);
      expect(fieldFrame(key, sheet.duration - 1, false)).toBe(sheet.frames - 1);
      expect(fieldFrame(key, sheet.duration, false)).toBe(0);
      expect(fieldFrame(key, sheet.duration / 2, true)).toBe(0);
    }
  });
  it('切帧不重设尺寸或锚点，销毁解绑，未载入时保留静态纹理', () => {
    const events = {on:vi.fn(),off:vi.fn()};
    const image = { texture:{key:'hydrogen-core'}, frame:{name:0}, visible:true, active:true,
      scene:{events,time:{now:500},textures:{exists:vi.fn(()=>false)}},
      setTexture:vi.fn(), setFrame:vi.fn(), once:vi.fn() };
    const attach = () => animateField(image as unknown as Parameters<typeof animateField>[0]);
    attach(); expect(image.setTexture).not.toHaveBeenCalled();
    image.scene.textures.exists.mockReturnValue(true); attach();
    const tick = events.on.mock.calls[0][1]; tick();
    expect(image.setFrame).toHaveBeenCalledWith(fieldFrame('hydrogen-core',500),false,false);
    image.once.mock.calls[0][1]();
    expect(events.off).toHaveBeenCalledWith('update',tick);
  });
});
