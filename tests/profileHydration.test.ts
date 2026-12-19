/**
 * 档案水合状态机与写盘闸门。
 *
 * 背景（用户需求）：读档失败时手上一律是默认档，旧实现会把默认档写回 IndexedDB，
 * 把玩家的既有进度整个覆盖。这里锁死三件事：
 *  1. 只有 loaded / empty 允许落盘；pending / failed / no-save 一律不写；
 *  2. 模块导入自加载与 BootScene 的显式加载共享同一次读库（幂等）；
 *  3. 失败后重试可成功并保留既有档案；选择「本次不保存」后同一页面不再解锁。
 *
 * storage.ts 的 IndexedDB 时序（open/blocked/事务错误）由 tests/storage.test.ts
 * 全覆盖；本文件只替换模块边界，专注 ProfileState 自己的状态机与闸门。
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  storageGet: vi.fn(),
  storageSet: vi.fn()
}));

vi.mock('../src/game/state/storage', () => storage);

type ProfileModule = typeof import('../src/game/state/ProfileState');

const STORED_PROFILE = {
  samples: 7,
  totalInvested: 123,
  progress: { samples: 7, kills: 2, bestDepth: 3, bestLayer: 1, bossKills: 0 }
};

/** 每个用例一次全新模块实例：模块尾部的自加载就是「导入即读档」那条路径。 */
async function freshProfile(): Promise<ProfileModule> {
  vi.resetModules();
  storage.storageSet.mockReset().mockResolvedValue(undefined);
  return import('../src/game/state/ProfileState');
}

beforeEach(() => {
  storage.storageGet.mockReset();
});

describe('档案水合：三态与写盘闸门', () => {
  it('缺失键 = 新档（empty），可以正常落盘', async () => {
    storage.storageGet.mockResolvedValue(undefined);
    const profile = await freshProfile();

    await expect(profile.loadProfileFromStorage()).resolves.toEqual({ status: 'empty' });
    expect(profile.getProfileHydrationStatus()).toBe('empty');

    await profile.saveProfile();
    expect(storage.storageSet).toHaveBeenCalledTimes(1);
  });

  it('读取抛错 = failed，写盘被闸门拦住（默认档不得覆盖既有进度）', async () => {
    const error = new Error('indexedDB access denied');
    storage.storageGet.mockRejectedValue(error);
    const profile = await freshProfile();

    const result = await profile.loadProfileFromStorage();
    expect(result.status).toBe('failed');
    if (result.status === 'failed') expect(result.error.message).toBe(error.message);
    expect(profile.getProfileHydrationStatus()).toBe('failed');

    // 直接 saveProfile 与经由业务函数的间接保存都必须被拦住
    await profile.saveProfile();
    profile.equipDye(profile.profileState.equippedDyeId);
    await Promise.resolve();
    expect(storage.storageSet).not.toHaveBeenCalled();
  });

  it('pending 期间不写盘，水合完成后才放开', async () => {
    let release!: (value: unknown) => void;
    storage.storageGet.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const profile = await freshProfile();
    expect(profile.getProfileHydrationStatus()).toBe('pending');

    await profile.saveProfile();
    expect(storage.storageSet).not.toHaveBeenCalled();

    release(undefined);
    await profile.loadProfileFromStorage();
    await profile.saveProfile();
    expect(storage.storageSet).toHaveBeenCalledTimes(1);
  });

  it('重试成功后保留既有档案并可写盘', async () => {
    let rejectFirst!: (reason: unknown) => void;
    const firstRead = new Promise<unknown>((_, reject) => { rejectFirst = reject; });
    storage.storageGet
      .mockReturnValueOnce(firstRead)
      .mockResolvedValue(STORED_PROFILE);
    const profile = await freshProfile();

    // 模块导入已经发起第一次读取：BootScene 拿到的是同一个失败结果
    const boot = profile.loadProfileFromStorage();
    expect(storage.storageGet).toHaveBeenCalledTimes(1);
    rejectFirst(new Error('indexedDB open blocked by another connection'));
    await expect(boot).resolves.toMatchObject({ status: 'failed' });
    expect(profile.getProfileHydrationStatus()).toBe('failed');

    // 重试：新的读取成功，档案内容来自存档而非默认值
    const retried = await profile.loadProfileFromStorage();
    expect(retried.status).toBe('loaded');
    expect(profile.getProfileHydrationStatus()).toBe('loaded');
    expect(profile.profileState.totalInvested).toBe(123);
    expect(profile.profileState.samples).toBe(7);

    await profile.saveProfile();
    expect(storage.storageSet).toHaveBeenCalledTimes(1);
  });

  it('重试仍失败则保持 failed 且继续锁写', async () => {
    storage.storageGet.mockRejectedValue(new Error('storage read failed'));
    const profile = await freshProfile();

    await profile.loadProfileFromStorage();
    await expect(profile.loadProfileFromStorage()).resolves.toMatchObject({ status: 'failed' });
    expect(profile.getProfileHydrationStatus()).toBe('failed');

    await profile.saveProfile();
    expect(storage.storageSet).not.toHaveBeenCalled();
  });

  it('选择「本次不保存」后整页会话锁写，迟到/重复的水合不改变状态', async () => {
    storage.storageGet.mockRejectedValue(new Error('indexedDB not available'));
    const profile = await freshProfile();
    await profile.loadProfileFromStorage();
    expect(profile.getProfileHydrationStatus()).toBe('failed');

    profile.acknowledgeNoSave();
    expect(profile.getProfileHydrationStatus()).toBe('no-save');

    // 此后即使存储变得可读，也不得再读库、不得解锁
    storage.storageGet.mockResolvedValue(STORED_PROFILE);
    const readsBefore = storage.storageGet.mock.calls.length;
    await expect(profile.loadProfileFromStorage()).resolves.toMatchObject({ status: 'failed' });
    expect(storage.storageGet.mock.calls.length).toBe(readsBefore);
    expect(profile.getProfileHydrationStatus()).toBe('no-save');

    await profile.saveProfile();
    expect(storage.storageSet).not.toHaveBeenCalled();
  });

  it('选择「本次不保存」后飞行中的读档结果不得写入活档', async () => {
    let release!: (value: unknown) => void;
    storage.storageGet.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const profile = await freshProfile();

    // 模块导入已发起读取；玩家在结果回来之前选择「本次不保存」
    const boot = profile.loadProfileFromStorage();
    profile.acknowledgeNoSave();
    release(STORED_PROFILE);
    await expect(boot).resolves.toMatchObject({ status: 'failed' });

    expect(profile.getProfileHydrationStatus()).toBe('no-save');
    // 迟到的存档内容一行都不许进活档
    expect(profile.profileState.samples).toBe(0);
    expect(profile.profileState.totalInvested).toBe(0);
    await profile.saveProfile();
    expect(storage.storageSet).not.toHaveBeenCalled();
  });

  it('干净读档成功 = loaded，之后可写', async () => {
    storage.storageGet.mockResolvedValue(STORED_PROFILE);
    const profile = await freshProfile();

    await expect(profile.loadProfileFromStorage()).resolves.toEqual({ status: 'loaded' });
    expect(profile.profileState.samples).toBe(7);

    await profile.saveProfile();
    expect(storage.storageSet).toHaveBeenCalledTimes(1);
  });

  it('导入自加载 + 启动加载只读一次库（幂等）', async () => {
    let release!: (value: unknown) => void;
    const firstRead = new Promise<unknown>((resolve) => { release = resolve; });
    storage.storageGet.mockReturnValueOnce(firstRead).mockResolvedValue(STORED_PROFILE);
    const profile = await freshProfile();

    // 模块导入已发起读取；BootScene 的显式调用共享同一个 in-flight promise
    const boot = profile.loadProfileFromStorage();
    const duplicate = profile.loadProfileFromStorage();
    expect(storage.storageGet).toHaveBeenCalledTimes(1);

    release(STORED_PROFILE);
    await expect(boot).resolves.toEqual({ status: 'loaded' });
    await expect(duplicate).resolves.toEqual({ status: 'loaded' });

    // 水合完成后的重复调用不再读库
    await expect(profile.loadProfileFromStorage()).resolves.toEqual({ status: 'loaded' });
    expect(storage.storageGet).toHaveBeenCalledTimes(1);
  });
});

interface FakeElement {
  textContent: string;
  disabled: boolean;
  inert: boolean;
  /** 对应真实 DOM 的 `hidden` 属性：只有警告面板会用到（`.ui-panel` 的可见性契约）。 */
  hidden: boolean;
  focusCount: number;
  classList: { add(name: string): void; remove(name: string): void; contains(name: string): boolean };
  addEventListener(type: string, fn: () => void): void;
  focus(): void;
  click(): void;
}

function fakeElement(): FakeElement {
  const classes = new Set<string>();
  const listeners: Record<string, Array<() => void>> = {};
  const el: FakeElement = {
    textContent: '',
    disabled: false,
    inert: false,
    hidden: false,
    focusCount: 0,
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    focus() { el.focusCount += 1; },
    click() { for (const fn of listeners.click ?? []) fn(); }
  };
  return el;
}

const WARNING_IDS = [
  'save-warning-overlay',
  'save-warning-panel',
  'save-warning-error',
  'save-warning-retry',
  'save-warning-reload',
  'save-warning-continue',
  'start-overlay',
  'ui-root'
] as const;

/**
 * loadWarning 在导入时替换全局 document.getElementById（警告模块导入即绑事件）。
 * 替换若不还原，会活到文件乃至 worker 结束并污染后续用例：这里在首次打补丁前
 * 保存原始属性状态，由顶层 afterEach 还原——还原的是「属性本身」，不是猜一个默认实现。
 */
let getByIdSnapshot: { hadOwn: boolean; descriptor?: PropertyDescriptor } | null = null;

function restoreGetElementById(): void {
  if (getByIdSnapshot === null) return;
  const doc = globalThis.document as unknown as { getElementById?: unknown };
  if (getByIdSnapshot.hadOwn && getByIdSnapshot.descriptor) {
    Object.defineProperty(doc, 'getElementById', getByIdSnapshot.descriptor);
  } else {
    delete doc.getElementById;
  }
  getByIdSnapshot = null;
}

/** 警告模块在导入时绑事件，所以每种 DOM 形态都要在 resetModules 后重新导入。 */
async function loadWarning(dom: Record<string, FakeElement> | null) {
  vi.resetModules();
  const doc = globalThis.document as unknown as { getElementById?: unknown };
  if (getByIdSnapshot === null) {
    getByIdSnapshot = {
      hadOwn: Object.prototype.hasOwnProperty.call(doc, 'getElementById'),
      descriptor: Object.getOwnPropertyDescriptor(doc, 'getElementById')
    };
  }
  doc.getElementById = (id: string) => (dom ? dom[id] ?? null : null);
  return (await import('../src/ui/SaveWarning')).saveWarning;
}

afterEach(restoreGetElementById);

describe('读档警告弹窗：缺失 DOM 兜底与焦点约束', () => {
  let dom: Record<string, FakeElement>;

  beforeEach(() => {
    dom = Object.fromEntries(WARNING_IDS.map((id) => [id, fakeElement()]));
    // 与 index.html 的初始状态一致：警告面板带 hidden，覆盖层靠 `.show` 由 CSS 隐藏。
    dom['save-warning-panel'].hidden = true;
  });

  it('警告 DOM 缺失时 show 返回 false，调用方据此锁写并进大厅', async () => {
    const warning = await loadWarning(null);
    expect(warning.show({ retry() {}, giveUp() {} }, new Error('读档失败'))).toBe(false);
  });

  it('显示时把开始界面与 ui-root 设为 inert 并聚焦第一个出口，关闭时恢复', async () => {
    const warning = await loadWarning(dom);
    // canary：本用例必须从「未显示」起步。若这条先失败（初始就带 .show），
    // 说明夹具或模块状态被前一个用例污染，后面 inert 恢复断言的失败就不能归因于被测行为。
    expect(dom['save-warning-overlay'].classList.contains('show'), 'canary: overlay 在用例开始时不应带 .show').toBe(false);
    expect(warning.show({ retry() {}, giveUp() {} }, new Error('读档失败'))).toBe(true);

    expect(dom['save-warning-overlay'].classList.contains('show')).toBe(true);
    expect(dom['save-warning-retry'].focusCount).toBe(1);
    expect(dom['start-overlay'].inert).toBe(true);
    expect(dom['ui-root'].inert).toBe(true);

    warning.close();
    expect(dom['save-warning-overlay'].classList.contains('show')).toBe(false);
    expect(dom['start-overlay'].inert).toBe(false);
    expect(dom['ui-root'].inert).toBe(false);
  });

  it('关闭只恢复原本的 inert 状态，不擅自解锁本来就 inert 的层', async () => {
    dom['ui-root'].inert = true;
    const warning = await loadWarning(dom);
    warning.show({ retry() {}, giveUp() {} }, new Error('读档失败'));
    expect(dom['ui-root'].inert).toBe(true);

    warning.close();
    expect(dom['ui-root'].inert).toBe(true);
    expect(dom['start-overlay'].inert).toBe(false);
  });

  it('点击「继续游戏（本次不保存）」关闭弹窗、回调一次并解除底层 inert', async () => {
    let gaveUp = 0;
    const warning = await loadWarning(dom);
    warning.show({ retry() {}, giveUp() { gaveUp += 1; } }, new Error('读档失败'));

    dom['save-warning-continue'].click();
    expect(gaveUp).toBe(1);
    expect(dom['save-warning-overlay'].classList.contains('show')).toBe(false);
    expect(dom['start-overlay'].inert).toBe(false);
    expect(dom['ui-root'].inert).toBe(false);
  });
});

describe('警告面板的 hidden 契约：状态面板闸门的可见性', () => {
  const HTML = readFileSync(resolve(__dirname, '..', 'index.html'), 'utf8');

  it('index.html 里每个 .ui-panel 初始都带 hidden（离开时不得占住闸门位）', () => {
    const tags = HTML.match(/<section[^>]*class="ui-panel"[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      expect(tag, `${tag} 缺少 hidden：关闭状态会被 .ui-panel:not([hidden]) 误判成「已有面板打开」`).toContain('hidden');
    }
    expect(HTML).toContain('id="save-warning-panel"');
  });

  let dom: Record<string, FakeElement>;

  beforeEach(() => {
    dom = Object.fromEntries(WARNING_IDS.map((id) => [id, fakeElement()]));
    dom['save-warning-panel'].hidden = true;
  });

  /** GameScene 的闸门：`document.querySelector('.ui-panel:not([hidden])')`。
   *  本夹具里只有警告面板是 .ui-panel，故等价于「面板未 hidden」。 */
  const guardBlocked = (): boolean => !dom['save-warning-panel'].hidden;

  it('警告隐藏时闸门放行，显示时闸门拦住', async () => {
    const warning = await loadWarning(dom);
    expect(guardBlocked(), '初始（未读档失败）时状态面板必须能打开').toBe(false);

    warning.show({ retry() {}, giveUp() {} }, new Error('读档失败'));
    expect(guardBlocked(), '警告显示期间底层面板仍须受保护').toBe(true);

    warning.close();
    expect(guardBlocked(), '关闭后必须让出闸门位').toBe(false);
  });

  it('重试成功后走 settle(null)→close，同样把 hidden 还原', async () => {
    const warning = await loadWarning(dom);
    warning.show({ retry() {}, giveUp() {} }, new Error('读档失败'));

    warning.settle(null);
    expect(dom['save-warning-overlay'].classList.contains('show')).toBe(false);
    expect(dom['save-warning-panel'].hidden).toBe(true);
    expect(dom['ui-root'].inert).toBe(false);
  });
});