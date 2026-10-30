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
  /** 供给诊断（用户 2026-10-25 天玑 9400 报告）：原始 rAF 频率 vs 实际步进
   *  频率的拆分——supply ≈ step：瓶颈在步进成本（游戏/GPU）；
   *  supply < step 或 supply 本身低：瓶颈在平台供给（面板/合成器）。 */
  private rafCount = 0;
  private rafWindowStart = 0;
  private stepCount = 0;
  private stepWindowStart = 0;
  /** 原始 rAF 供给帧率（1s 滑窗，EMA 平滑）。 */
  public rafFps = 0;
  /** 实际步进帧率（1s 滑窗）。 */
  public stepFps = 0;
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
        // 供给诊断：每个 rAF 拍计数（分频之前）
        pacer.rafCount += 1;
        if (pacer.rafWindowStart === 0) pacer.rafWindowStart = time;
        if (time - pacer.rafWindowStart >= 1000) {
          const fps = pacer.rafCount * 1000 / (time - pacer.rafWindowStart);
          pacer.rafFps = pacer.rafFps === 0 ? fps : pacer.rafFps * 0.5 + fps * 0.5;
          pacer.rafCount = 0;
          pacer.rafWindowStart = time;
          pacer.recomputeDivisor();
        }
        pacer.counter = (pacer.counter + 1) % pacer.divisor;
        if (pacer.counter === 0) {
          // 步进计数（分频之后的实际步进）
          pacer.stepCount += 1;
          if (pacer.stepWindowStart === 0) pacer.stepWindowStart = time;
          if (time - pacer.stepWindowStart >= 1000) {
            const fps = pacer.stepCount * 1000 / (time - pacer.stepWindowStart);
            pacer.stepFps = pacer.stepFps === 0 ? fps : pacer.stepFps * 0.5 + fps * 0.5;
            pacer.stepCount = 0;
            pacer.stepWindowStart = time;
          }
          cb(time);
        }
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
   * 帧率上限（用户 2026-10-25：30/45/60/90/120 可调，设置只影响战斗）。
   *
   * 时间基准 + 供给自适应：每 1s 用实测 supply（rafFps）重算分频
   * divisor = max(1, ceil(supply / cap))——ceil 保证呈现率**不超上限**；
   * 非整数目标（90 @ 120Hz）走「向下取整再按 2% 容忍修正」，命中 90 而非 60。
   * cap <= 0 = 无上限（每个 rAF 拍步进，跟随面板 vsync）；切到该档必须把
   * 分频显式复位为 1，否则会残留上一档的 d=2。
   */
  public setCapFps(cap: number): void {
    this.capFps = cap;
    this.recomputeDivisor();
  }

  private capFps = 0;

  private recomputeDivisor(): void {
    // cap <= 0 = 无上限：必须显式回到 d=1，不能只 return——
    // 从 60 档（d=2）切到无上限时若直接返回，旧分频会留着，等于「无上限」其实是 60。
    if (this.capFps <= 0) {
      if (this.divisor !== 1) {
        this.divisor = 1;
        this.counter = 0;
      }
      return;
    }
    if (this.rafFps <= 5) return;
    // 取「最接近上限的整数分频」而不是 ceil：供给测量有 ±1 帧的滑窗误差，
    // ceil 是阶跃函数，91/45 会跳成 3（30fps）——90Hz 面板设 45 档就是这么翻车的。
    // 允许 2% 的超限容忍（45.5 ≈ 45，观感无差别），避免测量噪声把分频推高一档。
    const target = Math.min(this.capFps, this.rafFps);
    let d = Math.max(1, Math.round(this.rafFps / target));
    if (this.rafFps / d > this.capFps * 1.02) d += 1;
    // 整数分频的台阶太粗，会出现「分频后比不分频还差」的坑：90Hz 面板锁 60 时
    // d=2 ⇒ 呈现落到 45fps（真机 2026-10-29 实测：天玑 9400 大厅 45fps 就是这条
    // 算出来的）。分频后低于 50、且用户要的上限本身高于 45 时宁可不分频——
    // 多耗一点电，换掉「大厅看起来卡」这个观感问题。
    if (d > 1 && this.rafFps / d < 50 && this.capFps > 45) d -= 1;
    if (d !== this.divisor) {
      this.divisor = d;
      this.counter = 0;
    }
  }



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
