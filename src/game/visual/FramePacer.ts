import type Phaser from 'phaser';

/**
 * 帧率钉子（2026-10-25 用户指令：大厅 60 / 战斗 120 直接写成限制，确保稳定）。
 *
 * ## 为什么不用 `setFPSLimit`
 *
 * Phaser 的限帧是「累加器 + 取模」（TimeStep.stepLimitFPS：delta 累计过阈值
 * 才步进、步进后取模留余数）。在 120Hz rAF 网格上锁 60 时阈值恰压在
 * 「2×网格点」上——rAF 抖动 ±1ms 就让步进在每 2 拍/每 3 拍之间翻转
 * （实测 p90 24.8ms、~18% 超 16.7）；把限制值偏置到网格下方也没用——
 * 余数逐周期漂移产生 1 拍/2 拍交替的拍频。累加器原理上调不出确定性分频。
 *
 * ## 本类的做法：RAF 层确定性分频
 *
 * **挂钩点必须是 RAF 层**：`TimeStep.start` 在启动时就把 `step.bind(this)`
 * 的闭包交给 RAF（`raf.start(step)`），事后改 `loop.tick`/`loop.step`
 * 方法都拦不到已绑定的引用（真机踩过：包装 tick 完全无效）；且暂停恢复
 * 会重新 `raf.start`。所以这里：
 *  1. 包裹 `raf.start` —— 未来任何重启（visibility wake 等）注册的回调
 *     都会被自动包上分频；
 *  2. 立即包裹当前已注册的 `raf.callback`。
 *
 * 分频语义：每 N 个 rAF 拍只放行 1 拍进 TimeStep.step（update+render），
 * 被跳过的拍**不进 step**（lastTime 不动 ⇒ 步进帧的 delta 干净地是
 * N×8.33ms，模拟速度正确）。呈现锁定为每 N 个 vsync 一帧：
 * 大厅 N=2 → 稳定 60；战斗 N=1 → 全速（120 呈现）。
 *
 * 余量原则（用户定）：N 分频下每帧工作量必须 < N×8.33ms——大厅未受限
 * ≈115fps（余量 2 倍）✓；战斗需未受限 >120（B2-2c 完成前贴线）。
 */
export class FramePacer {
  private divisor: number = 1;
  private counter = 0;
  private raf: unknown | null = null;
  private origStart: ((callback: (time: number) => void, forceSetTimeOut?: boolean, delay?: number) => unknown) | null = null;

  /** 接管（幂等）。在 game boot 后调用一次。 */
  public attach(game: Phaser.Game): void {
    if (this.origStart) return;
    // 引擎启动早期 RAF 可能尚未注册（boot 后很快就有）；两者都做：
    // 包 start（未来注册必经）+ 包当前 callback（若已注册）
    const raf = (game.loop as unknown as { raf: RafLike }).raf;
    this.raf = raf;
    const pacer = this;
    const wrap = (cb: (time: number) => void): ((time: number) => void) => {
      return function paced(time: number): void {
        // 自适应兜底：连续慢帧（供给不足/帧时间超预算）时升 N=2 锁 60 呈现；
        // 连续快帧则回到 N=1。滞回（±3 帧）防止在阈值上抖动。
        if (pacer.autoFallback && pacer.divisor === 1) {
          const gap = time - pacer.lastStepAt;
          if (gap > pacer.minTickInterval * 1.35) {
            pacer.slowRun++;
            pacer.fastRun = 0;
            if (pacer.slowRun >= 3) { pacer.divisor = 2; pacer.slowRun = 0; }
          } else if (gap < pacer.minTickInterval) {
            pacer.fastRun++;
            pacer.slowRun = 0;
            if (pacer.fastRun >= 12 && (pacer.divisor as number) !== 1) { pacer.divisor = 1; pacer.fastRun = 0; }
          }
        }
        if (pacer.divisor === 1) pacer.lastStepAt = time;
        pacer.counter = (pacer.counter + 1) % pacer.divisor;
        if (pacer.counter === 0) cb(time);
      };
    };
    const origStart = raf.start.bind(raf);
    this.origStart = origStart;
    raf.start = function pacedStart(callback, forceSetTimeOut, delay) {
      return origStart(wrap(callback), forceSetTimeOut, delay);
    } as typeof raf.start;
    if (raf.callback) {
      const cur = raf.callback;
      raf.callback = wrap(cur);
    }
  }

  /** 分频设置：N=1 每拍步进（不限帧），N=2 即锁 60 呈现。 */
  public setDivisor(n: number): void {
    this.divisor = Math.max(1, Math.floor(n));
    this.counter = 0;
  }

  /**
   * 自适应兜底（针对 45fps 驻留，用户 2026-10-25 报告）：当步进帧率持续
   * 低于 55fps（真实供给不足/帧时间超预算）时自动 N=2——把呈现锁在
   * 稳定 60（每 2 个 vsync 一帧），比 45 抖动顺滑；恢复后回 N=1。
   *
   * 只对「目标 120」的场景生效（N=1 挂钩时注册）；大厅 N=2 已锁 60 不参与。
   * 挂在包装后的 tick 上：本分频计数之外的独立滑窗。
   */
  public enableAutoFallback(minFps = 55): void {
    if (this.autoFallback) return;
    this.autoFallback = true;
    this.minTickInterval = 1000 / minFps;
  }

  private autoFallback = false;
  private minTickInterval = 18.2;
  private lastStepAt = 0;
  private slowRun = 0;
  private fastRun = 0;

  /** 解除包裹（一般不需要；pacer 是 app 级单例）。 */
  public release(): void {
    if (this.raf && this.origStart) {
      (this.raf as { start: unknown }).start = this.origStart;
    }
    this.raf = null;
    this.origStart = null;
  }
}

/** RAF 包装器的最小面（Phaser.DOM.RequestAnimationFrame）。 */
interface RafLike {
  callback: ((time: number) => void) | null;
  start(callback: (time: number) => void, forceSetTimeOut?: boolean, delay?: number): unknown;
}
