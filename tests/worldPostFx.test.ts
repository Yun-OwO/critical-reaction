import Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldPostFx } from '../src/game/visual/WorldPostFx';
import { notifySettingsChanged, toggleSetting } from '../src/game/state/SettingsState';

function fixture() {
  const vignette = { active: true };
  const filters: unknown[] = [];
  const list = { list: filters, addVignette: vi.fn(() => { filters.push(vignette); return vignette; }), remove: vi.fn() };
  const events = { once: vi.fn(), off: vi.fn() };
  const scene = { game: { renderer: { type: Phaser.WEBGL } },
    cameras: { main: { filters: { external: list } } }, events } as unknown as Phaser.Scene;
  const changed = vi.fn();
  const fx = new WorldPostFx(scene, changed);
  return { fx, vignette, list, changed };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('场景后处理（暗角）', () => {
  it('不再挂相机 Bloom：辉光由 GlowComposer 唯一持有（否则双曝光）', () => {
    const addBloom = vi.spyOn(Phaser.Actions, 'AddEffectBloom');
    const { fx, list } = fixture();
    expect(addBloom).not.toHaveBeenCalled();
    expect(list.list).toHaveLength(1);
    fx.destroy();
  });

  it('通过真实设置入口开关环境暗角（无需 update / 换房）', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v) });
    const { fx, vignette } = fixture();
    expect(vignette.active).toBe(true);
    toggleSetting('ambient');
    expect(vignette.active).toBe(false);
    toggleSetting('ambient');
    expect(vignette.active).toBe(true);
    fx.destroy();
  });

  it('销毁后不再响应设置，只移除自己的滤镜；重复销毁安全', () => {
    const { fx, list, changed } = fixture();
    fx.destroy();
    fx.destroy();
    const calls = changed.mock.calls.length;
    notifySettingsChanged();
    expect(changed).toHaveBeenCalledTimes(calls);
    expect(list.remove).toHaveBeenCalledTimes(1);
  });

  it('非 WebGL 后端不加暗角（Canvas 下不创建 WebGL 滤镜）', () => {
    const vignette = { active: true };
    const filters: unknown[] = [];
    const list = { list: filters, addVignette: vi.fn(() => vignette), remove: vi.fn() };
    const events = { once: vi.fn(), off: vi.fn() };
    const scene = { game: { renderer: { type: Phaser.CANVAS } },
      cameras: { main: { filters: { external: list } } }, events } as unknown as Phaser.Scene;
    const fx = new WorldPostFx(scene, vi.fn());
    expect(list.addVignette).not.toHaveBeenCalled();
    fx.destroy();
  });
});