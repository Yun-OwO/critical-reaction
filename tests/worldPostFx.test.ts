import Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldPostFx } from '../src/game/visual/WorldPostFx';
import { setVisualQuality } from '../src/game/visual/quality';
import { notifySettingsChanged, toggleSetting } from '../src/game/state/SettingsState';

function fixture() {
  const parallel = {
    active: true, top: { clear: vi.fn() }, bottom: { clear: vi.fn() },
    blend: { amount: 0, destroy: vi.fn() }
  };
  const bloom = { parallelFilters: parallel, threshold: { setEdge: vi.fn() }, blur: {} };
  const vignette = { active: true };
  const filters: unknown[] = [];
  const list = { list: filters, addVignette: vi.fn(() => { filters.push(vignette); return vignette; }), remove: vi.fn() };
  vi.spyOn(Phaser.Actions, 'AddEffectBloom').mockImplementation(() => {
    filters.push(parallel);
    return [bloom] as unknown as Phaser.Types.Actions.AddEffectBloomReturn[];
  });
  const events = { once: vi.fn(), off: vi.fn() };
  const scene = { game: { renderer: { type: Phaser.WEBGL } },
    cameras: { main: { filters: { external: list } } }, events } as unknown as Phaser.Scene;
  const changed = vi.fn();
  const fx = new WorldPostFx(scene, changed);
  return { fx, bloom, parallel, list, changed };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('场景后处理的真实设置订阅和生命周期', () => {
  it('低档也保留 Bloom；切换档位不叠加 chain', () => {
    setVisualQuality('low');
    const { fx, bloom } = fixture();
    expect(bloom.parallelFilters.active).toBe(true);
    setVisualQuality('high');
    expect(Phaser.Actions.AddEffectBloom).toHaveBeenCalledOnce();
    expect(bloom.blur).toMatchObject({ x: 1, y: 1, steps: 5, quality: 2 });
    fx.destroy();
  });

  it('通过真实设置入口关闭和恢复存活 Bloom（无需 update / 换房）', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v) });
    const { fx, parallel } = fixture();
    toggleSetting('bloom');
    expect(parallel.active).toBe(false);
    toggleSetting('bloom');
    expect(parallel.active).toBe(true);
    fx.destroy();
  });

  it('销毁后不再响应设置，只移除自己的两项滤镜；重复销毁安全', () => {
    const { fx, parallel, list, changed } = fixture();
    fx.destroy();
    fx.destroy();
    const calls = changed.mock.calls.length;
    notifySettingsChanged();
    expect(changed).toHaveBeenCalledTimes(calls);
    expect(list.remove).toHaveBeenCalledTimes(2);
    expect(parallel.top.clear).toHaveBeenCalledOnce();
    expect(parallel.blend.destroy).toHaveBeenCalledOnce();
  });

  it('从关闭状态启用 Bloom，合成顺序仍是 Bloom → vignette', () => {
    const store = new Map([['critical-reaction-setting-bloom', 'off']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v) });
    const { fx, parallel, list } = fixture();
    expect(Phaser.Actions.AddEffectBloom).not.toHaveBeenCalled();
    toggleSetting('bloom');
    expect(list.list[0]).toBe(parallel);
    expect(list.list).toHaveLength(2);
    fx.destroy();
  });

  it('负载档升高只退让模糊步数，阈值/半径/混合量不动，且最低留 1 步', () => {
    setVisualQuality('high');
    const { fx, bloom } = fixture();
    expect(bloom.blur).toMatchObject({ x: 1, y: 1, steps: 5, quality: 2 });

    fx.setLoadLevel(1);
    expect(bloom.blur.steps).toBe(3);
    fx.setLoadLevel(2);
    expect(bloom.blur.steps).toBe(2);
    fx.setLoadLevel(3);
    expect(bloom.blur.steps).toBe(1);
    // 再高的负载档也是 1 步：辉光收窄但不消失
    fx.setLoadLevel(9);
    expect(bloom.blur.steps).toBe(1);

    fx.setLoadLevel(0);
    expect(bloom.blur.steps).toBe(5);
    // 三档共用参数全程未被负载档改写
    expect(bloom.blur.x).toBe(1);
    expect(bloom.blur.y).toBe(1);
    expect(bloom.blur.quality).toBe(2);
    fx.destroy();
  });

  it('低档在负载档 1 时退到 1 步（不会因扣减变负数）', () => {
    setVisualQuality('low');
    const { fx, bloom } = fixture();
    expect(bloom.blur.steps).toBe(1);
    fx.setLoadLevel(1);
    expect(bloom.blur.steps).toBe(1);
    fx.destroy();
  });
});
