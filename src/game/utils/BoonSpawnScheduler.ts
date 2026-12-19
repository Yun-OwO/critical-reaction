/**
 * 清房祝福延时的单次排程器（纯逻辑，无 Phaser 依赖）。
 *
 * 为什么不用 `scene.time.delayedCall`：它的到期判定靠每帧累加 delta，
 * 而清房祝福的延时又必须和 `fxClock` 同一时间域 —— 慢动作/暂停时跟着冻结，
 * 恢复后补触发一次。这里只保存「到期时刻」，由调用方每帧用同一时钟 tick，
 * 因此不会出现「墙钟登记、表现时钟清扫」的跨域错配（见 EphemeralSweep）。
 */
export class BoonSpawnScheduler {
  private dueAt: number | null = null;

  /** 排一次延时；重复调用覆盖未到期的排程。 */
  public schedule(now: number, delayMs: number): void {
    this.dueAt = now + Math.max(0, delayMs);
  }

  /** 到点返回 true 并清空排程（恰一次）；未排程或未到点返回 false。 */
  public tick(now: number): boolean {
    if (this.dueAt === null || now < this.dueAt) return false;
    this.dueAt = null;
    return true;
  }

  /** 取消未触发的排程（换房 / 场景关闭 / 房间重置）。 */
  public invalidate(): void {
    this.dueAt = null;
  }
}
