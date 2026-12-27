import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { animateField, fieldFrame, fieldPageForFrame, fieldSheets } from '../src/game/visual/fieldMotion';

describe('光场动画', () => {
  it('所有角色、敌人、门标与拾取物都有对应的透明 WebP 序列', () => {
    const keys = ['actors','enemies','icons'].flatMap(dir => readdirSync(`assets/sprites/${dir}`).filter(f => f.endsWith('.svg')).map(f => f.slice(0,-4)));
    expect(Object.keys(fieldSheets).sort()).toEqual(keys.sort());
    for (const key of keys) {
      const sheet = fieldSheets[key];
      const pages = sheet.pages ?? [{ frameStart: 0, frames: sheet.frames, cols: sheet.cols }];
      let nextFrame = 0;
      pages.forEach((page, pageIndex) => {
        expect(page.frameStart, `${key} page ${pageIndex} starts at the next frame`).toBe(nextFrame);
        nextFrame += page.frames;
        const filename = pageIndex ? `${key}-p${pageIndex}.webp` : `${key}.webp`;
        const bytes = readFileSync(`assets/fields/${filename}`);
        expect(bytes.toString('ascii', 8, 16), filename).toBe('WEBPVP8X');
        expect(bytes[20] & 16, filename).toBe(16);
        expect(bytes.readUIntLE(24, 3) + 1, filename).toBe(page.cols * sheet.width);
        expect(bytes.readUIntLE(27, 3) + 1, filename).toBe(Math.ceil(page.frames / page.cols) * sheet.height);
        expect(page.cols * sheet.width, filename).toBeLessThanOrEqual(4096);
        expect(Math.ceil(page.frames / page.cols) * sheet.height, filename).toBeLessThanOrEqual(4096);
      });
      expect(nextFrame, `${key} total paged frames`).toBe(sheet.frames);
      expect(fieldFrame(key, sheet.duration - 1, false)).toBe(sheet.frames - 1);
      expect(fieldFrame(key, sheet.duration, false)).toBe(0);
      expect(fieldFrame(key, sheet.duration / 2, true)).toBe(0);
    }
  });
  it('跨分页的敌人/Boss帧映射到正确页内帧', () => {
    for (const key of Object.keys(fieldSheets)) {
      const sheet = fieldSheets[key];
      const pages = sheet.pages ?? [{ frameStart: 0, frames: sheet.frames, cols: sheet.cols }];
      for (const page of pages) {
        const first = fieldPageForFrame(sheet, page.frameStart);
        expect(first.pageIndex).toBe(pages.indexOf(page));
        expect(first.localFrame).toBe(0);
        const last = fieldPageForFrame(sheet, page.frameStart + page.frames - 1);
        expect(last.pageIndex).toBe(pages.indexOf(page));
        expect(last.localFrame).toBe(page.frames - 1);
      }
    }
    expect(fieldSheets['boss-chain'].pages?.length).toBeGreaterThan(1);
  });
  it('Phaser 动态纹理跨越 Boss 图集页时切换纹理并使用页内帧号', () => {
    const events = { on: vi.fn(), off: vi.fn(), once: vi.fn() };
    const textureKeys = new Set(['field:boss-chain', 'field:boss-chain:p1']);
    const scene = {
      events,
      time: { now: 1800 },
      textures: { exists: (key: string) => textureKeys.has(key) }
    };
    const image = {
      texture: { key: 'boss-chain' }, frame: { name: 0 }, visible: true, active: true, scene,
      setTexture: vi.fn(function(this: { texture: { key: string }; frame: { name: number } }, key: string, frame: number) {
        this.texture.key = key; this.frame.name = frame; return this;
      }),
      setFrame: vi.fn(), once: vi.fn()
    };
    animateField(image as unknown as Parameters<typeof animateField>[0]);
    const ticker = events.on.mock.calls[0][1];
    ticker();
    const sampledFrame = fieldFrame('boss-chain', scene.time.now, false);
    const page = fieldPageForFrame(fieldSheets['boss-chain'], sampledFrame);
    expect(image.setTexture).toHaveBeenCalledWith('field:boss-chain:p1', page.localFrame);
    expect(page.pageIndex).toBe(1);
  });
  it('所有动态图案都至少按 60Hz 烘焙，60Hz 时间步进不会重复采样', () => {
    const keys = Object.keys(fieldSheets);
    for (const key of keys) {
      const sheet = fieldSheets[key];
      expect(sheet.frames * 1000 / sheet.duration, key).toBeGreaterThanOrEqual(60);
      const samples = Math.min(sheet.frames, 60);
      const frames = new Set(Array.from({ length: samples }, (_, i) => fieldFrame(key, i * 1000 / 60, false)));
      expect(frames.size, key).toBe(samples);
    }
  });
  it('切帧不重设尺寸或锚点，销毁解绑，未载入时保留静态纹理', () => {
    const events = {on:vi.fn(),off:vi.fn(),once:vi.fn()};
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

  it('同一场景的动态图像共享一个 update 监听器，最后一张销毁时解除监听', () => {
    const events = {on:vi.fn(),off:vi.fn(),once:vi.fn()};
    const scene = {events,time:{now:500},textures:{exists:vi.fn(()=>true)}};
    const makeImage = () => ({texture:{key:'hydrogen-core'},frame:{name:0},visible:true,active:true,
      scene,setTexture:vi.fn(),setFrame:vi.fn(),once:vi.fn()});
    const first = makeImage();
    const second = makeImage();
    animateField(first as unknown as Parameters<typeof animateField>[0]);
    animateField(second as unknown as Parameters<typeof animateField>[0]);
    expect(events.on).toHaveBeenCalledTimes(1);
    const tick = events.on.mock.calls[0][1];
    tick();
    tick();
    expect(first.setFrame).toHaveBeenCalledWith(fieldFrame('hydrogen-core',500),false,false);
    expect(second.setFrame).toHaveBeenCalledWith(fieldFrame('hydrogen-core',500),false,false);
    expect(first.setFrame).toHaveBeenCalledTimes(1);
    expect(second.setFrame).toHaveBeenCalledTimes(1);
    first.once.mock.calls[0][1]();
    expect(events.off).not.toHaveBeenCalledWith('update',tick);
    second.once.mock.calls[0][1]();
    expect(events.off).toHaveBeenCalledWith('update',tick);
  });
});
