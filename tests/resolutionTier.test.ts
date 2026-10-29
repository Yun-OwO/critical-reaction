import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getResolutionForAspectRatio,
  getSettings,
  type ResolutionTier
} from '../src/game/state/SettingsState';

/**
 * 渲染分辨率档（用户 2026-10-28 指令：最高档 = 设备原生 1:1）。
 *
 * 真机环境无法在单测里复现（screen 尺寸/dpr 来自设备），所以这里桩掉
 * `screen` 与 `devicePixelRatio`，只验证**档位→像素数**的纯数学映射；
 * 「画布真的被设成该尺寸」由真机验收（adb 装包 + 调试叠层 canvas 读数）兜底。
 */

type MutableWindow = { devicePixelRatio?: number; innerWidth: number; innerHeight: number };

function stubDevice(cssLong: number, cssShort: number, dpr: number): void {
  const w = window as unknown as MutableWindow;
  w.devicePixelRatio = dpr;
  w.innerWidth = cssLong;   // 横屏视口
  w.innerHeight = cssShort;
  (globalThis as { screen?: unknown }).screen = { width: cssLong, height: cssShort };
}

describe('渲染分辨率档：默认 1920 必须与旧行为逐像素一致', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    stubDevice(800, 363, 3.5);
  });

  it('固定比例沿用既有常量', () => {
    expect(getResolutionForAspectRatio('16:9')).toEqual({ width: 1920, height: 1080 });
    expect(getResolutionForAspectRatio('20:9')).toEqual({ width: 1920, height: 864 });
  });

  it('auto：长边 1920、短边 ≤900（旧规则原样）', () => {
    // 363 × 1920/800 = 871.2 → 871
    expect(getResolutionForAspectRatio('auto')).toEqual({ width: 1920, height: 871 });
  });
});

describe('渲染分辨率档：native = 设备物理像素 1:1', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    // 天玑 9400（OnePlus PLC110）：物理 2800×1272 = CSS 800×363 × dpr 3.5
    stubDevice(800, 363, 3.5);
  });

  it('auto 档按设备物理像素与真实宽高比，不吃短边钳制', () => {
    expect(getResolutionForAspectRatio('auto', 'native')).toEqual({ width: 2800, height: 1271 });
  });

  it('固定比例把长边抬到设备物理长边', () => {
    expect(getResolutionForAspectRatio('16:9', 'native')).toEqual({ width: 2800, height: Math.round(2800 * 9 / 16) });
    expect(getResolutionForAspectRatio('20:9', 'native')).toEqual({ width: 2800, height: Math.round(2800 * 9 / 20) });
  });

  it('异常 dpr/screen 时回落 1920 档基准而不是 NaN', () => {
    const w = window as unknown as MutableWindow;
    w.devicePixelRatio = Number.NaN;
    (globalThis as { screen?: unknown }).screen = undefined;
    const res = getResolutionForAspectRatio('auto', 'native');
    expect(Number.isFinite(res.width)).toBe(true);
    expect(Number.isFinite(res.height)).toBe(true);
    expect(res.width).toBeGreaterThan(0);
    expect(res.height).toBeGreaterThan(0);
  });
});

describe('渲染分辨率档：数字档按长边目标缩放，短边钳制等比跟随', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    stubDevice(800, 363, 3.5);
  });

  it('1280 档：长边 1280、短边 ≤600 且按视口比例', () => {
    // 363 × 1280/800 = 580.8 → 581（< 600 钳制）
    expect(getResolutionForAspectRatio('auto', '1280')).toEqual({ width: 1280, height: 581 });
  });

  it('1600 档：长边 1600', () => {
    expect(getResolutionForAspectRatio('auto', '1600').width).toBe(1600);
  });
});

describe('渲染分辨率档：存储读写与非法值回落', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    stubDevice(800, 363, 3.5);
    // node 环境下 dom-stub 没提供 localStorage，按 adaptiveResolution.test.ts 的做法桩一个
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      clear: () => void store.clear()
    });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('合法档位可写入并可读回', () => {
    window.localStorage.setItem('critical-reaction-setting-resolution', 'native');
    expect((getSettings().resolutionTier)).toBe<ResolutionTier>('native');
  });

  it('非法值回落默认 1920 档', () => {
    window.localStorage.setItem('critical-reaction-setting-resolution', '4320p');
    expect(getSettings().resolutionTier).toBe<ResolutionTier>('1920');
    window.localStorage.setItem('critical-reaction-setting-resolution', '1600');
    expect(getSettings().resolutionTier).toBe<ResolutionTier>('1600');
  });
});
