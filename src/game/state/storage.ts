/**
 * 轻量 indexedDB 封装 — 为持久化提供统一存取层。
 *
 * 结构：单个数据库，一个 "kv" object store（字符串键 → 任意 JSON 值）。
 * 所有持久数据（档案、成就、解锁、设置等）统一走这里，避免 localStorage 的
 * 体积限制，并为未来存储更多体积数据打基础。
 *
 * 用法：
 *   await storage.set('profile', {...});
 *   const p = await storage.get<ProfileState>('profile');
 *   await storage.remove('profile');
 */

import { P } from '../../config/params';

const DB_NAME = 'critical-reaction';
const DB_VERSION = P.storage.dbVersion;
const STORE = 'kv';

/**
 * 打开超时。IndexedDB 规范对 `open()` 没有超时保证：被别的连接阻塞的请求
 * 会一直 pending（`blocked` 事件之后依旧 pending），浏览器也不会替我们放弃。
 * 3s 是产品取舍——让「存储不可用」在玩家可感知的尺度内降级成一次失败
 * （上层退回默认档案），而不是让开场流程无限等待。它不是浏览器给的保证。
 */
const OPEN_TIMEOUT_MS = 3_000;

let dbPromise: Promise<IDBDatabase> | null = null;

/** 每次 open 尝试递增；错误/阻塞/超时时也递增，令该次尝试的迟到回调全部作废。 */
let attemptEpoch = 0;

function forget(promise: Promise<IDBDatabase>): void {
  // 身份守卫：迟到的旧连接事件不得清掉更新那次尝试的 memo。
  if (dbPromise === promise) dbPromise = null;
}

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('indexedDB not available'));
  }

  const myEpoch = ++attemptEpoch;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let req: IDBOpenDBRequest;
  try {
    req = indexedDB.open(DB_NAME, DB_VERSION);
  } catch (err) {
    // 某些上下文（被禁用的存储）会同步抛 SecurityError，别让它逃出 open()。
    return Promise.reject(err instanceof Error ? err : new Error('indexedDB open failed'));
  }

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const stale = () => myEpoch !== attemptEpoch;

    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    // 任何失败路径都走这里：清定时器、作废本次尝试、清 memo。
    // 少了 clearTimer，错误/阻塞之后还会留一个空转的 3s 定时器。
    const fail = (err: Error): void => {
      clearTimer();
      attemptEpoch += 1;
      forget(promise);
      reject(err);
    };

    timer = setTimeout(() => {
      if (stale()) return;
      fail(new Error(`indexedDB open timeout after ${OPEN_TIMEOUT_MS}ms`));
    }, OPEN_TIMEOUT_MS);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };

    req.onsuccess = () => {
      clearTimer();
      const db = req.result;
      if (stale()) {
        // 超时/阻塞已判定失败后迟到的成功：没人接手这个连接，直接关掉。
        db.close();
        return;
      }
      // versionchange：别的标签页要升级库，旧连接必须让路，否则对方一直 blocked。
      db.onversionchange = () => {
        db.close();
        forget(promise);
      };
      // close 只在连接被浏览器意外关闭时触发（显式 close() 不触发），
      // 这里只做「下次调用重新打开」的兜底。
      db.onclose = () => forget(promise);
      resolve(db);
    };

    req.onerror = () => {
      if (stale()) return;
      fail(req.error ?? new Error('indexedDB open failed'));
    };

    // blocked 的请求自身仍会 pending 且可能稍后成功，所以这里立即失败
    // （玩家等不起），并作废本次尝试，让迟到的成功自行关闭。
    req.onblocked = () => {
      if (stale()) return;
      fail(new Error('indexedDB open blocked by another connection'));
    };
  });

  dbPromise = promise;
  return promise;
}

export async function storageSet<T = unknown>(key: string, value: T): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('storage write failed'));
  });
}

export async function storageGet<T = unknown>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('storage read failed'));
  });
}

export async function storageRemove(key: string): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('storage delete failed'));
  });
}

/** 清空整个数据库（调试用）。 */
export async function storageClear(): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('storage clear failed'));
  });
}
