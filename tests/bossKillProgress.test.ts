/**
 * BOSS 累计击杀进度（#64）。
 *
 * 背景：BOSS 击杀通过 GameScene 传增量 `{ bossKills: 1 }`，合并逻辑必须是
 * 累加（+=）而不是取更优（max）。此前用 max 会导致累计值永远卡在 0/1，
 * r10「反应核心」（boss target 3）及依赖 r10 的套装无法真实解锁。
 *
 * 本文件只针对 applyProgress 的合并语义与 r10 解锁，不重复覆盖 storage.ts
 * 的 IndexedDB 时序（见 tests/storage.test.ts）与档案水合状态机
 * （见 tests/profileHydration.test.ts）。每个用例经 vi.resetModules 取全新
 * 模块实例，避免 profileState 单例在用例间泄漏。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isRelicUnlocked, relicDefs, type RelicProgress } from '../src/game/data/relics';

const storage = vi.hoisted(() => ({
  storageGet: vi.fn(),
  storageSet: vi.fn()
}));

vi.mock('../src/game/state/storage', () => storage);

type ProfileModule = typeof import('../src/game/state/ProfileState');

/** 每个用例一次全新模块实例：模块尾部的自加载就是「导入即读档」那条路径。 */
async function freshProfile(): Promise<ProfileModule> {
  vi.resetModules();
  storage.storageSet.mockReset().mockResolvedValue(undefined);
  return import('../src/game/state/ProfileState');
}

beforeEach(() => {
  storage.storageGet.mockReset();
  storage.storageSet.mockReset();
});

describe('BOSS 击杀累计', () => {
  it('三次传增量后 bossKills 累加到 3', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();

    profile.applyProgress({ bossKills: 1 });
    profile.applyProgress({ bossKills: 1 });
    profile.applyProgress({ bossKills: 1 });

    expect(profile.profileState.progress.bossKills).toBe(3);
  });

  it('达到 3 时 r10「反应核心」进入 newlyUnlocked 且判定为已解锁', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();

    const r10 = relicDefs.find((r) => r.id === 'r10');
    expect(r10).toBeDefined();
    expect(r10?.unlock.kind).toBe('boss');
    expect(r10?.unlock.target).toBe(3);

    const first = profile.applyProgress({ bossKills: 1 });
    const second = profile.applyProgress({ bossKills: 1 });
    const third = profile.applyProgress({ bossKills: 1 });

    expect(first).not.toContain('r10');
    expect(second).not.toContain('r10');
    expect(third).toContain('r10');
    expect(profile.profileState.unlockedRelics).toContain('r10');
    expect(isRelicUnlocked(r10!, profile.profileState.progress as RelicProgress)).toBe(true);
  });

  it('记录字段传更小值不回退，kills 仍累加', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();

    profile.applyProgress({ samples: 50, bestDepth: 4, bestLayer: 2, kills: 7 });
    profile.applyProgress({ samples: 5, bestDepth: 1, bestLayer: 0, kills: 3 });

    expect(profile.profileState.progress.samples).toBe(50);
    expect(profile.profileState.progress.bestDepth).toBe(4);
    expect(profile.profileState.progress.bestLayer).toBe(2);
    expect(profile.profileState.progress.kills).toBe(10);
  });

  it('存读 round-trip 保留 bossKills=3', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();

    profile.applyProgress({ bossKills: 1 });
    profile.applyProgress({ bossKills: 1 });
    profile.applyProgress({ bossKills: 1 });
    await profile.saveProfile();

    const calls = storage.storageSet.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    const [, written] = calls[calls.length - 1];
    expect((written as { progress: RelicProgress }).progress.bossKills).toBe(3);

    // 用写盘内容作为「下一次读档」的存档，验证读取后累计值不回退。
    storage.storageGet.mockResolvedValue(written);
    const reloaded = await freshProfile();
    await reloaded.loadProfileFromStorage();

    expect(reloaded.profileState.progress.bossKills).toBe(3);
    expect(reloaded.profileState.unlockedRelics).toContain('r10');
  });

  it('非法增量（负数 / NaN / Infinity）不污染 bossKills 与 kills', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();

    const invalid = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const value of invalid) {
      profile.applyProgress({ bossKills: value, kills: value });
    }
    profile.applyProgress({ bossKills: -5, kills: -5 });

    expect(profile.profileState.progress.bossKills).toBe(0);
    expect(profile.profileState.progress.kills).toBe(0);

    // 合法增量仍正常累加，坏值没有留下持久副作用。
    profile.applyProgress({ bossKills: 2, kills: 4 });
    expect(profile.profileState.progress.bossKills).toBe(2);
    expect(profile.profileState.progress.kills).toBe(4);
  });
});
