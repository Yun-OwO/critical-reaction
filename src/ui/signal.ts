/**
 * 极简响应式核心：signal / computed / batch。
 *
 * 只服务 DOM UI 的「视图模型 → DOM patch」，**不代理 GameState**
 * （GameState 是每帧被原地修改的大对象，Proxy 化会让每次读写都过拦截器，直接伤帧率）。
 *
 * 三条设计约束（与项目既有教训一致）：
 *  1. 合并冲刷：同一帧内多次 `set` 只 patch 一次，且统一在下一帧跑 —— 与 Phaser 的 rAF
 *     步进同频，避免「状态改了但 DOM 晚一帧」的错位；
 *  2. 显式依赖：`computed` 用「依赖列表 + 惰性求值」，不做全自动追踪 —— 自动追踪需要全局栈，
 *     在会被 Phaser 回调穿插的 UI 层里很难推理；
 *  3. 可替换调度器：测试里换成手动 `flushSignals()`，不依赖 rAF。
 */

export interface ReadonlySignal<T> {
  get(): T;
  /** 订阅变化；返回退订函数。回调在合并冲刷阶段执行。 */
  sub(listener: () => void): () => void;
}

export interface Signal<T> extends ReadonlySignal<T> {
  set(next: T): void;
  update(fn: (current: T) => T): void;
}

type Listener = () => void;

const dirty = new Set<Listener>();
let scheduled = false;
let batchDepth = 0;
let flushing = false;

/** 调度器：默认下一帧；测试可替换成手动冲刷。 */
let schedule: (flush: () => void) => void = (flush) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => flush());
  else setTimeout(flush, 0);
};

/** 替换调度器（测试用）。传 null 恢复默认。 */
export function setSignalScheduler(next: ((flush: () => void) => void) | null): void {
  schedule = next ?? ((flush) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => flush());
    else setTimeout(flush, 0);
  });
}

function requestFlush(): void {
  // flushing 期间出现的新脏项就地在本轮收敛（见 flushSignals 的循环），不再另排一帧
  if (scheduled || batchDepth > 0 || flushing) return;
  scheduled = true;
  schedule(flushSignals);
}

function enqueue(listener: Listener): void {
  dirty.add(listener);
  requestFlush();
}

/** 立即冲刷所有待跑订阅者（测试与「必须在同一帧内可见」的场合）。 */
export function flushSignals(): void {
  if (batchDepth > 0) return;
  scheduled = false;
  flushing = true;
  try {
    // 一轮内收敛：订阅者回调里再改 signal（典型是 computed 失效转发）会在同一轮
    // 被继续处理，避免「A 变了 → 订阅者再通知 B → B 要等下一帧」这类延迟。
    let rounds = 0;
    while (dirty.size > 0 && rounds < 64) {
      rounds += 1;
      const pending = [...dirty];
      dirty.clear();
      for (const listener of pending) listener();
    }
  } finally {
    flushing = false;
  }
}

/** 批量修改：期间所有 `set` 合并成一次冲刷（嵌套安全）。 */
export function batch(fn: () => void): void {
  batchDepth += 1;
  try {
    fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0 && dirty.size > 0) requestFlush();
  }
}

/** 待冲刷的订阅者数量（诊断/测试用）。 */
export function pendingSignalCount(): number {
  return dirty.size;
}

export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      for (const listener of listeners) enqueue(listener);
    },
    update(fn: (current: T) => T) {
      this.set(fn(value));
    },
    sub(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

/** 派生的只读值：额外提供 dispose() 解除对上游的订阅。 */
export interface Computed<T> extends ReadonlySignal<T> {
  dispose(): void;
}

/**
 * 由若干 signal 派生的只读值：**惰性求值 + 失效重算**。
 *
 * 依赖必须显式列出（不做自动追踪）：自动追踪要在读的时候登记全局「当前 computed」，
 * 而 UI 层会被 Phaser 回调、事件委托、异步任务穿插，隐式依赖很难推理。
 */
export function computed<T>(deps: Array<ReadonlySignal<unknown>>, fn: () => T): Computed<T> {
  let valid = false;
  let cached: T;
  const listeners = new Set<Listener>();
  const offs = deps.map((dep) =>
    dep.sub(() => {
      if (!valid) return;
      valid = false;
      for (const listener of listeners) enqueue(listener);
    })
  );
  const read = (): T => {
    if (!valid) {
      cached = fn();
      valid = true;
    }
    return cached;
  };
  return {
    get: read,
    sub(listener: Listener) {
      listeners.add(listener);
      read(); // 先算一次：后续失效通知才有「曾经算过」的语义
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      for (const off of offs) off();
      listeners.clear();
    }
  };
}
