import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getResolutionForAspectRatio,
  getSettings,
  resolutionTierLabel,
  RESOLUTION_TIERS,
  TIER_LONG_EDGE,
  type ResolutionTier
} from '../src/game/state/SettingsState';

/**
 * 渲染分辨率档（用户 2026-10-28：最高档 = 设备原生 1:1；
 * 2026-10-30：改为标准 p 命名 540p/720p/1080p/1440p/2160p + 原生）。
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

function stubStorage(): void {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    clear: () => void store.clear()
  });
}

describe('渲染分辨率档：档位清单与标签', () => {
  it('档位是标准 p 命名 + 原生，按高到低排列', () => {
    expect(RESOLUTION_TIERS).toEqual(['native', '2160p', '1440p', '1080p', '720p', '540p']);
  });

  it('每个数字档都有标签，且标签里带得出 p 名', () => {
    for (const tier of RESOLUTION_TIERS) {
      expect(resolutionTierLabel(tier)).toBeTruthy();
    }
    expect(resolutionTierLabel('2160p')).toContain('2160p');
    expect(resolutionTierLabel('1080p')).toContain('1080p');
    expect(resolutionTierLabel('native')).toContain('原生');
  });

  it('长边映射按 16:9 的标准分辨率', () => {
    expect(TIER_LONG_EDGE['540p']).toBe(960);
    expect(TIER_LONG_EDGE['720p']).toBe(1280);
    expect(TIER_LONG_EDGE['1080p']).toBe(1920);
    expect(TIER_LONG_EDGE['1440p']).toBe(2560);
    expect(TIER_LONG_EDGE['2160p']).toBe(3840);
  });
});

describe('渲染分辨率档：默认 1080p 必须与旧的长边 1920 行为逐像素一致', () => {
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

  it('默认档位就是 1080p', () => {
    expect(getSettings().resolutionTier).toBe<ResolutionTier>('1080p');
  });
});

describe('渲染分辨率档：逐档的长边与短边钳制', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    stubDevice(800, 363, 3.5);
  });

  it('16:9 下每个数字档给出标准分辨率', () => {
    expect(getResolutionForAspectRatio('16:9', '540p')).toEqual({ width: 960, height: 540 });
    expect(getResolutionForAspectRatio('16:9', '720p')).toEqual({ width: 1280, height: 720 });
    expect(getResolutionForAspectRatio('16:9', '1440p')).toEqual({ width: 2560, height: 1440 });
    expect(getResolutionForAspectRatio('16:9', '2160p')).toEqual({ width: 3840, height: 2160 });
  });

  it('auto + 540p：长边 960，短边按视口比例', () => {
    // 363 × 960/800 = 435.6 → 436
    expect(getResolutionForAspectRatio('auto', '540p')).toEqual({ width: 960, height: 436 });
  });

  it('auto + 720p：短边钳制上限随档位等比收缩（900 × 1280/1920 = 600）', () => {
    // 363 × 1280/800 = 580.8 → 581（< 600 钳制）
    expect(getResolutionForAspectRatio('auto', '720p')).toEqual({ width: 1280, height: 581 });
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

  it('异常 dpr/screen 时回落 1080p 档基准而不是 NaN', () => {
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

describe('渲染分辨率档：存储读写、非法值回落、老档位迁移', () => {
  beforeEach(() => {
    try { window.localStorage.clear(); } catch { /* noop */ }
    stubDevice(800, 363, 3.5);
    stubStorage();
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('合法档位可写入并可读回', () => {
    window.localStorage.setItem('critical-reaction-setting-resolution', 'native');
    expect((getSettings().resolutionTier)).toBe<ResolutionTier>('native');
    window.localStorage.setItem('critical-reaction-setting-resolution', '1440p');
    expect((getSettings().resolutionTier)).toBe<ResolutionTier>('1440p');
  });

  it('非法值回落默认 1080p', () => {
    window.localStorage.setItem('critical-reaction-setting-resolution', '4320p');
    expect(getSettings().resolutionTier).toBe<ResolutionTier>('1080p');
  });

  it('老的长边数字档平滑迁移（1920→1080p、1600/1280→720p）', () => {
    for (const [legacy, expected] of [['1920', '1080p'], ['1600', '720p'], ['1280', '720p']] as const) {
      window.localStorage.setItem('critical-reaction-setting-resolution', legacy);
      expect(getSettings().resolutionTier, `旧值 ${legacy}`).toBe<ResolutionTier>(expected);
    }
  });
});
