/**
 * 一次性表现对象的兜底清扫器。
 *
 * 为什么需要它：绝大多数「出场即销毁」的特效件（剑气 trail、激光段、闪光圆、
 * 破层碎片…）原本只靠 `tweens.add({ onComplete: () => obj.destroy() })` 自毁。
 * 但 tween 一旦被 `killTweensOf` / `tween.stop()` / 场景暂停打断，`onComplete`
 * 就**永不触发**，对象永久留在显示列表里 —— 这就是用户 2026-10-31 报的
 * 「攻击产生的粒子有概率残留在地图中不销毁」。
 *
 * 为什么不用 `scene.time.delayedCall`：`Phaser.Time.Clock` 的到期判定是
 * `event.elapsed += delta * timeScale`，由每帧 SceneEvents.UPDATE 驱动。
 * 而 Phaser 的 `delta` 在渲染循环被节流时并不会补上真实流逝的时间
 * （实测 headless 无 GPU 下 2.7 秒真实时间只跑了 6 帧、Clock 只推进 150ms）。
 * 也就是说「卡顿」既是泄漏的诱因，又会让 delayedCall 兜底失效 —— 两者负相关。
 *
 * 因此这里不自己读时钟：登记时记下「调用方时钟 + ttl」，之后每次 `sweep(now)`
 * 只比较时间戳。调用方（`GameScene`）给 `add` 和 `sweep` 传同一个 `fxClock()` ——
 * 与 tween 的 timeScale 同域：慢动作时不提前清，场景暂停/睡眠时冻结，恢复后的
 * 第一帧统一清掉过期对象。
 *
 * 关键纪律：**`add` 与 `sweep` 必须处于同一时钟域**。登记用墙钟 epoch、清扫用
 * 表现时钟（或反过来）会直接错杀或永久漏杀 —— 时间戳本身不携带单位与原点。
 */

interface EphemeralEntry {
  readonly obj: { readonly active: boolean; destroy(...args: never[]): unknown };
  readonly until: number;
}

export class EphemeralSweep {
  private readonly entries: EphemeralEntry[] = [];

  /** 登记一个对象，调用方时钟前进 `ttlMs` 后若它仍然 `active` 就销毁。 */
  public add<T extends { readonly active: boolean; destroy(...args: never[]): unknown }>(
    obj: T,
    ttlMs: number,
    now: number
  ): T {
    this.entries.push({ obj, until: now + Math.max(80, ttlMs) });
    return obj;
  }

  /**
   * 清扫到期对象。`now` 必须与 `add` 的 `now` 同域（GameScene 传 `fxClock()`），
   * 这样测试可以直接喂假时间，生产代码则随暂停/慢动作一起冻结。
   */
  public sweep(now: number): number {
    const list = this.entries;
    let w = 0;
    let destroyed = 0;
    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i];
      // 已被正常路径（tween onComplete / 场景清理）销毁的，直接出列。
      if (!entry.obj.active) continue;
      if (now >= entry.until) {
        entry.obj.destroy();
        destroyed += 1;
        continue;
      }
      list[w] = entry;
      w += 1;
    }
    list.length = w;
    return destroyed;
  }

  /** 当前仍在看守的对象数（调试/测试用）。 */
  public get size(): number {
    return this.entries.length;
  }

  /** 清空登记（场景 shutdown 用；不销毁对象，交给场景自己回收）。 */
  public clear(): void {
    this.entries.length = 0;
  }
}
