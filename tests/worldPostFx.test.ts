import Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorldPostFx } from '../src/game/visual/WorldPostFx';
import { setVisualQuality } from '../src/game/visual/quality';
import { notifySettingsChanged, toggleSetting } from '../src/game/state/SettingsState';

/**
 * 后处理现在是「只有暗角」。
 *
 * 用户 m03170 定下「只做预烘焙」之后，全屏 Bloom 链（threshold → 多次模糊 →
 * 加色）整条从渲染路径里移除 —— 真机实测它是全场景最大单项成本
 * （关掉它 40.5Hz → 52.5Hz，p90 24.8ms → 16.6ms）。这几条用例锁的是
 * **移除这件事本身**：防止哪天有人顺手把 Bloom 加回来。
 */
function fixture() {
  const vignette = { active: true };
  const filters: unknown[] = [];
  const list = {
    list: filters,
    addVignette: vi.fn(() => { filters.push(vignette); return vignette; }),
    remove: vi.fn()
  };
  const bloomSpy = vi.spyOn(Phaser.Actions, 'AddEffectBloom').mockImplementation(
    () => [] as unknown as Phaser.Types.Actions.AddEffectBloomReturn[]
  );
  const events = { once: vi.fn(), off: vi.fn() };
  const scene = {
    game: { renderer: { type: Phaser.WEBGL } },
    cameras: { main: { filters: { external: list } } },
    events
  } as unknown as Phaser.Scene;
  const changed = vi.fn();
  const fx = new WorldPostFx(scene, changed);
  return { fx, vignette, list, changed, bloomSpy };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('场景后处理：只保留暗角，不再有全屏 Bloom', () => {
  it('任何画质档都不会创建 Bloom 链', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      setVisualQuality(tier);
      const { fx, bloomSpy } = fixture();
      expect(bloomSpy).not.toHaveBeenCalled();
      fx.destroy();
    }
    setVisualQuality('auto');
  });

  it('切换画质档不会新增任何滤镜（只剩一张暗角）', () => {
    setVisualQuality('low');
    const { fx, list, vignette } = fixture();
    expect(list.addVignette).toHaveBeenCalledTimes(1);
    setVisualQuality('high');
    setVisualQuality('medium');
    expect(list.addVignette).toHaveBeenCalledTimes(1);
    expect(list.list).toEqual([vignette]);
    fx.destroy();
    setVisualQuality('auto');
  });

  it('暗角跟随「氛围特效」开关，不经 Bloom 中转', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v)
    });
    const { fx, vignette } = fixture();
    expect(vignette.active).toBe(true);
    toggleSetting('ambient');
    expect(vignette.active).toBe(false);
    toggleSetting('ambient');
    expect(vignette.active).toBe(true);
    fx.destroy();
  });

  it('setLoadLevel 是空实现：删掉 Bloom 后没有可退让的分级项', () => {
    const { fx, vignette } = fixture();
    expect(() => { fx.setLoadLevel(3); fx.setLoadLevel(0); }).not.toThrow();
    expect(vignette.active).toBe(true);
    fx.destroy();
  });

  it('销毁后不再响应设置，只移除自己的那一项滤镜；重复销毁安全', () => {
    const { fx, list, changed } = fixture();
    fx.destroy();
    fx.destroy();
    const calls = changed.mock.calls.length;
    notifySettingsChanged();
    expect(changed).toHaveBeenCalledTimes(calls);
    expect(list.remove).toHaveBeenCalledTimes(1);
  });
});
