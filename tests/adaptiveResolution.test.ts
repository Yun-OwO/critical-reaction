import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { applyAdaptiveResolution } from '../src/game/state/SettingsState';

describe('FIT 分辨率适配入口', () => {
  it('转竖屏用 setGameSize 更新显示宽高比，不使用 NONE 的 resize', () => {
    vi.stubGlobal('innerWidth', 360); vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('localStorage', { getItem: () => null });
    try {
      const scale = { width:1920, height:864, setGameSize:vi.fn(), resize:vi.fn() };
      applyAdaptiveResolution({ scale } as unknown as Phaser.Game);
      expect(scale.setGameSize).toHaveBeenCalledWith(864,1920);
      expect(scale.resize).not.toHaveBeenCalled();
      scale.width=864; scale.height=1920;
      applyAdaptiveResolution({ scale } as unknown as Phaser.Game);
      expect(scale.setGameSize).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
});
