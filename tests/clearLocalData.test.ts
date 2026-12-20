/**
 * 调试模式「清除数据」的存储层（2026-12-20）。
 *
 * 用户要求：设置里开启调试模式后出现「清除数据」，清空全部本地数据
 * （存档 + 设置 + 画质）并回到初始状态。
 * 本文件只覆盖存储层契约：IndexedDB 存档经 `storageClear` 清空；localStorage
 * 按本游戏 `critical-reaction` 前缀整组清掉、不碰同源其它键；两处独立清除，
 * 任一处失败都要返回 ok=false（否则 UI 会误以为已清空而重载）。
 * 门控与二次确认见 tests/debugClearData.test.ts。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ storageClear: vi.fn() }));
vi.mock('../src/game/state/storage', () => storage);

import {
  LOCAL_DATA_KEY_PREFIX,
  clearAllLocalData,
  collectLocalDataKeys
} from '../src/game/state/clearLocalData';

function makeLocalStorage(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length(): number { return map.size; },
    key: (index: number): string | null => [...map.keys()][index] ?? null,
    getItem: (key: string): string | null => map.get(key) ?? null,
    setItem: (key: string, value: string): void => { map.set(key, value); },
    removeItem: (key: string): void => { map.delete(key); },
    clear: (): void => { map.clear(); }
  };
}

beforeEach(() => {
  storage.storageClear.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('清除数据：存储层', () => {
  it('只收集本游戏前缀的 localStorage 键（不碰同源其它键）', () => {
    const ls = makeLocalStorage({
      [`${LOCAL_DATA_KEY_PREFIX}-setting-volume`]: '100',
      [`${LOCAL_DATA_KEY_PREFIX}-visual-quality`]: 'high',
      'unrelated-app-key': 'keep'
    });
    expect(collectLocalDataKeys(ls).sort()).toEqual([
      `${LOCAL_DATA_KEY_PREFIX}-setting-volume`,
      `${LOCAL_DATA_KEY_PREFIX}-visual-quality`
    ].sort());
  });

  it('清空存档 + 设置/画质/诊断开关后返回 ok，且保留同源其它键', async () => {
    const ls = makeLocalStorage({
      'critical-reaction-setting-volume': '75',
      'critical-reaction-setting-dev-overlay': 'on',
      'critical-reaction-visual-quality': 'high',
      'critical-reaction-diag': 'on',
      'other-app': 'keep'
    });
    vi.stubGlobal('localStorage', ls);

    const result = await clearAllLocalData();

    expect(result.ok).toBe(true);
    expect(storage.storageClear).toHaveBeenCalledTimes(1);
    expect(ls.map.has('other-app')).toBe(true);
    expect([...ls.map.keys()].filter((key) => key.startsWith('critical-reaction'))).toEqual([]);
  });

  it('IndexedDB 清空失败时返回 ok=false，但 localStorage 仍继续清（不误报成功）', async () => {
    storage.storageClear.mockRejectedValue(new Error('idb blocked'));
    const ls = makeLocalStorage({
      'critical-reaction-setting-volume': '75',
      'other-app': 'keep'
    });
    vi.stubGlobal('localStorage', ls);

    const result = await clearAllLocalData();

    expect(result.ok).toBe(false);
    expect(result.error?.message).toBe('idb blocked');
    expect(ls.map.has('critical-reaction-setting-volume')).toBe(false);
    expect(ls.map.has('other-app')).toBe(true);
  });

  it('localStorage 不可用时不抛错，仍清完 IndexedDB 并返回 ok', async () => {
    vi.stubGlobal('localStorage', undefined);

    const result = await clearAllLocalData();

    expect(result.ok).toBe(true);
    expect(storage.storageClear).toHaveBeenCalledTimes(1);
  });
});
