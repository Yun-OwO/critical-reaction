/**
 * src/game/state/storage.ts 的打开/重试/生命周期契约。
 *
 * 为什么自建 IndexedDB 桩：项目没有 fake-indexeddb 依赖，dom-stub 也不提供
 * `indexedDB`。这里只需要 storage.ts 用到的极小面（open/transaction/objectStore
 * /close），而且必须能**手动**驱动 blocked、超时、迟到成功这些时序——
 * 真实浏览器行为不在测试进程里，能控时的桩比真库更适合验证竞态。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

type Handler = () => void;

type Store = Map<string, unknown>;

interface FakeGetRequest {
  result: unknown;
  error: Error | null;
  onsuccess: Handler | null;
  onerror: Handler | null;
}

const later = (fn: () => void): void => {
  void Promise.resolve().then(fn);
};

/** 桩事件经 later() 派发，同步断言连接状态前先让回调跑完。 */
const flushMicrotasks = (): Promise<void> => new Promise<void>((resolve) => later(resolve));

class FakeTransaction {
  oncomplete: Handler | null = null;
  onerror: Handler | null = null;
  error: Error | null = null;

  constructor(
    private readonly store: Store,
    /** 注入的事务级失败（配额、abort 等）：请求不落地、不 complete，只派发错误。 */
    private readonly failure: Error | null
  ) {}

  /** 写/删/清：真实 IDB 的请求与事务回调都是异步派发的。 */
  private settle(effect: () => void): void {
    later(() => {
      if (this.failure) {
        this.error = this.failure;
        this.onerror?.();
        return;
      }
      effect();
      this.oncomplete?.();
    });
  }

  objectStore() {
    return {
      put: (value: unknown, key: string): void => this.settle(() => this.store.set(key, value)),
      /** 与真实 IDB 时序一致：result 在 success 派发前才赋值，不是 get() 时同步填好。 */
      get: (key: string): FakeGetRequest => {
        const request: FakeGetRequest = { result: undefined, error: null, onsuccess: null, onerror: null };
        later(() => {
          if (this.failure) {
            this.error = this.failure;
            request.error = this.failure;
            request.onerror?.();
            return;
          }
          request.result = this.store.get(key);
          request.onsuccess?.();
        });
        return request;
      },
      delete: (key: string): void => this.settle(() => this.store.delete(key)),
      clear: (): void => this.settle(() => this.store.clear())
    };
  }
}

class FakeDB {
  readonly stores = new Map<string, Store>();
  closed = false;
  onversionchange: Handler | null = null;
  onclose: Handler | null = null;
  private versionChanging = false;
  private pendingFailure: Error | null = null;

  readonly objectStoreNames = {
    contains: (name: string): boolean => this.stores.has(name)
  };

  /** 与真实 IDB 一致：createObjectStore 只在 versionchange 期间可用，其余时刻抛
   *  InvalidStateError；同名 store 已存在时抛 ConstraintError，绝不静默覆盖——
   *  否则 storage 的 contains 守卫被删也测不出来。 */
  createObjectStore(name: string): void {
    if (!this.versionChanging) {
      throw new Error(`InvalidStateError: createObjectStore outside versionchange (${name})`);
    }
    if (this.stores.has(name)) {
      throw new Error(`ConstraintError: object store already exists (${name})`);
    }
    this.stores.set(name, new Map());
  }

  /** onupgradeneeded 派发窗口。 */
  beginVersionChange(): void {
    this.versionChanging = true;
  }

  endVersionChange(): void {
    this.versionChanging = false;
  }

  /** 让下一次 transaction() 造出的事务整体失败（模拟配额不足 / abort）。 */
  failNextTransaction(err: Error): void {
    this.pendingFailure = err;
  }

  /** 显式 close() 不触发 close 事件（与规范一致），只改状态。 */
  close(): void {
    this.closed = true;
  }

  /** 与真实 IDB 一致：store 不存在就抛 NotFoundError，绝不惰性创建——
   *  否则「onupgradeneeded 没触发」会被 transaction() 顺手建库掩盖过去。 */
  transaction(name: string): FakeTransaction {
    if (this.closed) throw new Error(`InvalidStateError: ${name} closed`);
    const store = this.stores.get(name);
    if (!store) throw new Error(`NotFoundError: ${name} object store missing`);
    const tx = new FakeTransaction(store, this.pendingFailure);
    this.pendingFailure = null;
    return tx;
  }
}

class FakeOpenRequest {
  result!: FakeDB;
  error: Error | null = null;
  onupgradeneeded: Handler | null = null;
  onsuccess: Handler | null = null;
  onerror: Handler | null = null;
  onblocked: Handler | null = null;
  /** 事件派发顺序：真实 IDB 的首次 open 先 upgradeneeded 再 success。 */
  readonly events: string[] = [];

  /** 真实 IDB 的事件一律异步派发，桩也走 later()，避免依赖同步时序。 */
  succeed(db: FakeDB): void {
    this.result = db;
    later(() => {
      this.events.push('upgradeneeded');
      // 只在 versionchange 窗口里放开 createObjectStore；窗口外调用会抛。
      db.beginVersionChange();
      try {
        this.onupgradeneeded?.();
      } catch (err) {
        db.endVersionChange();
        // 真实 IDB：升级处理器抛错会 abort 升级事务、让 open 失败。桩也把该错误
        // 交给 onerror，否则一次重复建 store 会静默挂成 3s 超时，症状无法定位。
        this.fail(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      db.endVersionChange();
      this.events.push('success');
      this.onsuccess?.();
    });
  }

  fail(err: Error): void {
    this.error = err;
    later(() => this.onerror?.());
  }

  /** 只派发 success（库已存在、版本未变时的真实时序）。用于证明桩不会替
   *  storage 的 onupgradeneeded 兜底建 store。 */
  succeedWithoutUpgrade(db: FakeDB): void {
    this.result = db;
    later(() => {
      this.events.push('success');
      this.onsuccess?.();
    });
  }

  block(): void {
    later(() => this.onblocked?.());
  }
}

class FakeIDBFactory {
  readonly requests: FakeOpenRequest[] = [];

  open(): FakeOpenRequest {
    const request = new FakeOpenRequest();
    this.requests.push(request);
    return request;
  }
}

/** 每个用例一份全新模块实例（memo/epoch 归零），并装好可手动驱动的桩。 */
async function loadStorage() {
  vi.resetModules();
  const factory = new FakeIDBFactory();
  Reflect.set(globalThis, 'indexedDB', factory);
  const storage = await import('../src/game/state/storage');
  return { factory, storage };
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, 'indexedDB');
});

describe('storage open 生命周期', () => {
  it('首次打开先触发 onupgradeneeded 建出 kv store，再 resolve', async () => {
    const { factory, storage } = await loadStorage();
    const db = new FakeDB();
    expect(db.objectStoreNames.contains('kv')).toBe(false);

    const write = storage.storageSet('profile', { level: 3 });
    // transaction() 不再惰性建 store：下面这次写入能成功，只可能是 storage 的
    // onupgradeneeded 处理器在 success 之前 createObjectStore 出来的。
    factory.requests[0].succeed(db);
    await write;

    expect(factory.requests[0].events).toEqual(['upgradeneeded', 'success']);
    expect(db.objectStoreNames.contains('kv')).toBe(true);
    await expect(storage.storageGet('profile')).resolves.toEqual({ level: 3 });
  });

  it('versionchange 内重复 createObjectStore 抛 ConstraintError（与真实 IDB 一致）', () => {
    const db = new FakeDB();
    db.beginVersionChange();
    db.createObjectStore('kv');
    expect(() => db.createObjectStore('kv')).toThrow(/ConstraintError/);
    db.endVersionChange();
  });

  it('升级处理器抛错时把错误转交给 onerror（而不是挂到超时）', async () => {
    const request = new FakeOpenRequest();
    const onerror = vi.fn();
    request.onupgradeneeded = () => {
      throw new Error('boom');
    };
    request.onerror = onerror;

    request.succeed(new FakeDB());
    await flushMicrotasks();

    expect(onerror).toHaveBeenCalledTimes(1);
    expect(request.error?.message).toContain('boom');
  });

  it('库已含 kv 时再次 upgradeneeded：contains 守卫跳过建 store，读写照常', async () => {
    const { factory, storage } = await loadStorage();
    // 上一版本已建好 kv 并落过数据：升级窗口里 contains('kv') 为真。
    const db = new FakeDB();
    db.stores.set('kv', new Map<string, unknown>([['legacy', { level: 1 }]]));

    const read = storage.storageGet('legacy');
    factory.requests[0].succeed(db);
    await expect(read).resolves.toEqual({ level: 1 });

    // 守卫被删的话，createObjectStore 会在升级窗口里抛 ConstraintError，open 失败。
    await expect(storage.storageSet('fresh', 2)).resolves.toBeUndefined();
    await expect(storage.storageGet('fresh')).resolves.toBe(2);
  });

  it('onupgradeneeded 未触发时写入会暴露为失败（桩不再兜底建 store）', async () => {
    const { factory, storage } = await loadStorage();
    const db = new FakeDB();

    const write = storage.storageSet('profile', { level: 3 });
    // 库已存在、版本未变的真实时序：只有 success，没有 upgradeneeded。
    factory.requests[0].succeedWithoutUpgrade(db);

    await expect(write).rejects.toThrow(/NotFoundError/);
    expect(db.objectStoreNames.contains('kv')).toBe(false);
    // 桩的建库口子也只在 versionchange 期间开放，别处调用直接抛。
    expect(() => db.createObjectStore('kv')).toThrow(/InvalidStateError/);
  });

  it('打开失败后清掉 memo，下一次调用会重试', async () => {
    const { factory, storage } = await loadStorage();

    const first = storage.storageGet('k');
    expect(factory.requests).toHaveLength(1);
    factory.requests[0].fail(new Error('boom'));
    await expect(first).rejects.toThrow('boom');

    const second = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    factory.requests[1].succeed(new FakeDB());
    await expect(second).resolves.toBeUndefined();
  });

  it('blocked 立即失败，且不会把失败永久缓存', async () => {
    const { factory, storage } = await loadStorage();

    const blocked = storage.storageGet('k');
    factory.requests[0].block();
    await expect(blocked).rejects.toThrow(/blocked/);

    // 阻塞后迟到的成功只能被关闭，不能顶替失败的这次尝试
    const late = new FakeDB();
    factory.requests[0].succeed(late);
    await flushMicrotasks();
    expect(late.closed).toBe(true);

    const retry = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    factory.requests[1].succeed(new FakeDB());
    await expect(retry).resolves.toBeUndefined();
  });

  it('错误/阻塞判定失败后不残留 3s 打开定时器', async () => {
    vi.useFakeTimers();
    const { factory, storage } = await loadStorage();

    const errored = storage.storageGet('k');
    expect(vi.getTimerCount()).toBe(1);
    factory.requests[0].fail(new Error('boom'));
    await expect(errored).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);

    const blocked = storage.storageGet('k');
    expect(vi.getTimerCount()).toBe(1);
    factory.requests[1].block();
    await expect(blocked).rejects.toThrow(/blocked/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('3s 无响应则超时失败，之后可重新打开', async () => {
    vi.useFakeTimers();
    const { factory, storage } = await loadStorage();

    const pending = storage.storageGet('k');
    // 先挂上拒绝处理器，再推进会触发拒绝的定时器，否则 vitest 会把拒绝记为 unhandled。
    const expectation = expect(pending).rejects.toThrow(/timeout/);
    await vi.advanceTimersByTimeAsync(3_000);
    await expectation;

    vi.useRealTimers();
    const retry = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    factory.requests[1].succeed(new FakeDB());
    await expect(retry).resolves.toBeUndefined();
  });

  it('超时后迟到的 onsuccess 只关闭连接，不采纳为结果', async () => {
    vi.useFakeTimers();
    const { factory, storage } = await loadStorage();

    const pending = storage.storageGet('k');
    const expectation = expect(pending).rejects.toThrow(/timeout/);
    await vi.advanceTimersByTimeAsync(3_000);
    await expectation;
    vi.useRealTimers();

    const late = new FakeDB();
    factory.requests[0].succeed(late);
    await flushMicrotasks();
    expect(late.closed).toBe(true);

    // 迟到的连接没被写回 memo：下一次调用仍会新开。
    const retry = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    factory.requests[1].succeed(new FakeDB());
    await expect(retry).resolves.toBeUndefined();
  });

  it('versionchange 关闭自身连接；旧连接的迟到事件不得清掉新连接的 memo', async () => {
    const { factory, storage } = await loadStorage();

    const first = storage.storageGet('k');
    const db1 = new FakeDB();
    factory.requests[0].succeed(db1);
    await first;

    // 浏览器意外关闭 → 兜底清 memo，下次调用重开
    db1.onclose?.();
    const second = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    const db2 = new FakeDB();
    factory.requests[1].succeed(db2);
    await second;

    // 旧连接迟到的 versionchange 必须只关它自己，不能把 db2 的 memo 抹掉
    db1.onversionchange?.();
    expect(db1.closed).toBe(true);

    const third = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    await expect(third).resolves.toBeUndefined();
  });

  it('旧连接的迟到 onclose 不得清掉新连接建立的 memo', async () => {
    const { factory, storage } = await loadStorage();

    const first = storage.storageGet('k');
    const db1 = new FakeDB();
    factory.requests[0].succeed(db1);
    await first;

    // 合法的让路路径：versionchange 关掉旧连接并清 memo。
    db1.onversionchange?.();
    expect(db1.closed).toBe(true);

    const second = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    const db2 = new FakeDB();
    factory.requests[1].succeed(db2);
    await second;

    // 旧连接迟到的 onclose：身份守卫必须只作废它自己那次的 memo。
    expect(db1.onclose).not.toBeNull();
    db1.onclose?.();

    const third = storage.storageGet('k');
    expect(factory.requests).toHaveLength(2);
    expect(db2.closed).toBe(false);
    await expect(third).resolves.toBeUndefined();
  });

  it('indexedDB 缺失时 reject，且不缓存失败', async () => {
    vi.resetModules();
    Reflect.deleteProperty(globalThis, 'indexedDB');
    const storage = await import('../src/game/state/storage');

    await expect(storage.storageGet('k')).rejects.toThrow(/indexedDB not available/);

    // 失败没有写 memo：环境恢复后同一个模块实例能正常打开。
    const factory = new FakeIDBFactory();
    Reflect.set(globalThis, 'indexedDB', factory);
    const retry = storage.storageGet('k');
    expect(factory.requests).toHaveLength(1);
    factory.requests[0].succeed(new FakeDB());
    await expect(retry).resolves.toBeUndefined();
  });

  it('indexedDB.open 同步抛错（如 SecurityError）时 reject，且不缓存失败', async () => {
    vi.resetModules();
    const factory = new FakeIDBFactory();
    const originalOpen = factory.open.bind(factory);
    const denied = new Error('indexedDB access denied');
    denied.name = 'SecurityError';
    let attempts = 0;
    factory.open = () => {
      attempts += 1;
      if (attempts === 1) throw denied;
      return originalOpen();
    };
    Reflect.set(globalThis, 'indexedDB', factory);
    const storage = await import('../src/game/state/storage');

    await expect(storage.storageGet('k')).rejects.toThrow('indexedDB access denied');

    // 同步抛错发生在 memo 写入之前：下一次调用必须重新尝试 open。
    const retry = storage.storageGet('k');
    expect(attempts).toBe(2);
    factory.requests[0].succeed(new FakeDB());
    await expect(retry).resolves.toBeUndefined();
  });

  it('缺失的键返回 undefined', async () => {
    const { factory, storage } = await loadStorage();

    const pending = storage.storageGet('missing');
    factory.requests[0].succeed(new FakeDB());
    await expect(pending).resolves.toBeUndefined();
  });
});

describe('storage 读写契约', () => {
  it('set/get/remove/clear 行为不变且复用同一条连接', async () => {
    const { factory, storage } = await loadStorage();

    const firstWrite = storage.storageSet('a', { n: 1 });
    factory.requests[0].succeed(new FakeDB());
    await firstWrite;

    await expect(storage.storageGet('a')).resolves.toEqual({ n: 1 });
    await storage.storageRemove('a');
    await expect(storage.storageGet('a')).resolves.toBeUndefined();

    await storage.storageSet('b', 2);
    await storage.storageClear();
    await expect(storage.storageGet('b')).resolves.toBeUndefined();
    expect(factory.requests).toHaveLength(1);
  });

  it('set/get/remove/clear 的事务失败都被拒绝（tx.onerror / request.onerror）', async () => {
    const { factory, storage } = await loadStorage();
    const db = new FakeDB();
    const warmup = storage.storageGet('seed');
    factory.requests[0].succeed(db);
    await expect(warmup).resolves.toBeUndefined();

    db.failNextTransaction(new Error('QuotaExceededError: write'));
    await expect(storage.storageSet('a', 1)).rejects.toThrow(/QuotaExceededError/);

    db.failNextTransaction(new Error('AbortError: read'));
    await expect(storage.storageGet('a')).rejects.toThrow(/AbortError/);

    db.failNextTransaction(new Error('QuotaExceededError: delete'));
    await expect(storage.storageRemove('a')).rejects.toThrow(/QuotaExceededError/);

    db.failNextTransaction(new Error('AbortError: clear'));
    await expect(storage.storageClear()).rejects.toThrow(/AbortError/);

    // 失败的事务没有落地，且没有为此重开连接。
    await expect(storage.storageGet('a')).resolves.toBeUndefined();
    expect(factory.requests).toHaveLength(1);
  });
});
