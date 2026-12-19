import { describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { lobbyPrewarm } from '../src/game/visual/LobbyPrewarm';

/**
 * 大厅内容预热（启动黑幕期间，用 Phaser 真实渲染路径先画一遍）。
 *
 * 这里锁的是**契约**而不是像素：非 WebGL 要安静跳过；WebGL 下要把
 * 「多档字形 + 四种混合模式 + Graphics + 两种滤镜」都走一遍，并在结束时
 * 销毁全部临时对象、移除临时纹理（漏了会变成显存/纹理表泄漏）。
 *
 * 真实环境里「预热到底省了多少」只能在浏览器/真机上量（见
 * docs/升级实施记录/动画触发渐进式预热-02.md），单测覆盖不到。
 */

interface FakeObject {
  destroyed: boolean;
  destroy(): void;
}

function fakeScene(opts: { webgl?: boolean; texture?: boolean; textFails?: boolean } = {}) {
  const created: FakeObject[] = [];
  const makeObject = (): FakeObject => {
    const obj: FakeObject = {
      destroyed: false,
      destroy: () => {
        obj.destroyed = true;
      }
    };
    created.push(obj);
    return obj;
  };
  const text = () => {
    if (opts.textFails) throw new Error('text unavailable');
    const obj = Object.assign(makeObject(), { setShadow: () => obj });
    // 支持链式 setShadow 返回自身
    const self = obj as unknown as { setShadow: () => unknown };
    self.setShadow = () => self;
    return obj;
  };
  const image = () => {
    const obj = makeObject() as FakeObject & { setBlendMode: () => unknown };
    obj.setBlendMode = () => obj;
    return obj;
  };
  const graphics = () => {
    const obj = makeObject() as FakeObject & Record<string, unknown>;
    obj.fillStyle = () => obj;
    obj.fillRect = () => obj;
    obj.lineStyle = () => obj;
    obj.strokeRect = () => obj;
    return obj;
  };
  const draw = vi.fn();
  const render = vi.fn();
  const removeTexture = vi.fn();
  const vignette = { id: 'vignette' };
  const cameraFilters = {
    addVignette: vi.fn(() => vignette),
    remove: vi.fn()
  };
  const scene = {
    sys: { renderer: { type: opts.webgl ? Phaser.WEBGL : Phaser.CANVAS } },
    textures: {
      exists: () => true,
      addDynamicTexture: () => (opts.texture === false ? null : { draw, render }),
      remove: removeTexture
    },
    add: {
      text,
      image,
      graphics
    },
    cameras: { main: { filters: { external: cameraFilters } } },
    time: { delayedCall: vi.fn() },
    game: { config: {} }
  };
  return {
    scene: scene as unknown as Phaser.Scene,
    created,
    draw,
    render,
    removeTexture,
    cameraFilters
  };
}

describe('大厅内容预热', () => {
  it('非 WebGL 环境安静跳过，不碰任何对象', () => {
    const h = fakeScene({ webgl: false });
    const report = lobbyPrewarm(h.scene);
    expect(report.ok).toBe(false);
    expect(report.skipped).toBe('not-webgl');
    expect(h.created).toHaveLength(0);
  });

  it('WebGL 下预热多档字形、四种混合模式、Graphics、暗角与辉光，并全部清理', () => {
    const h = fakeScene({ webgl: true });
    const report = lobbyPrewarm(h.scene);
    expect(report.ok).toBe(true);
    expect(report.skipped).toBeNull();
    expect(report.textSizes).toBe(8);
    expect(report.blendModes).toBe(4);
    expect(report.graphics).toBe(true);
    expect(report.vignette).toBe(true);
    // 画进临时动态纹理一次，并移除该纹理
    expect(h.draw).toHaveBeenCalledTimes(1);
    expect(h.render).toHaveBeenCalledTimes(1);
    expect(h.removeTexture).toHaveBeenCalledWith('__lobby_prewarm__');
    // 临时对象全部销毁（漏销毁 = 纹理/显存泄漏）
    expect(h.created.length).toBeGreaterThan(0);
    expect(h.created.every((o) => o.destroyed)).toBe(true);
    // 暗角滤镜要摘掉（否则加载画面一直是暗的）
    expect(h.cameraFilters.addVignette).toHaveBeenCalledTimes(1);
    expect(h.scene.time.delayedCall).toHaveBeenCalledTimes(1);
  });

  it('动态纹理创建失败时报错但不抛异常', () => {
    const h = fakeScene({ webgl: true, texture: false });
    const report = lobbyPrewarm(h.scene);
    expect(report.ok).toBe(false);
    expect(report.skipped).toBe('no-dynamic-texture');
  });
});
