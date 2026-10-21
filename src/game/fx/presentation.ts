import type Phaser from 'phaser';

/**
 * 表现层节奏工具（第一批美术改进 W3–W4 的纯逻辑半边）。
 *
 * 两个效果各自带一点随机：玩家核心脉冲间隔、敌人闲置摆动相位。
 * （W2 的音效音高抖动用的是清单里逐事件调过的 `rateJitter`，逻辑在
 *  `audio/AudioDirector`，这里曾经那份统一 ±6% 的版本会把它压平，已移除。）
 * 它们全部放进这里而不是内联到 GameScene，是为了让 node 测试能**真正执行**
 * 决策逻辑（本项目的教训：在测试里把公式重算一遍的测试，源码回归它一条都抓不到）。
 *
 * 随机源一律由调用方注入（接线时用 `this.fxRng`，表现源），
 * 不得触碰战斗源 `this.rng` —— 规格 §D：表现随机不能污染战斗随机序列。
 */

export interface PresentationRng {
  float(): number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function safeFloat(rng: PresentationRng): number {
  return clamp01(rng.float());
}

// ---- W3 · 玩家核心脉冲 ------------------------------------------------------------

/** 脉冲间隔区间（ms）：2–6 s 不规则。 */
export const CORE_PULSE_INTERVAL_MIN_MS = 2000;
export const CORE_PULSE_INTERVAL_MAX_MS = 6000;
/** 单次脉冲时长（ms）：0.2 s 量级，短促一「跳」。 */
export const CORE_PULSE_MS = 200;

export interface CorePulseState {
  /** 距下一次脉冲还有多久（ms）。 */
  nextInMs: number;
  /** 当前脉冲剩余时间（ms），0 = 未在脉冲中。 */
  pulseMs: number;
}

export function createCorePulseState(rng: PresentationRng): CorePulseState {
  return { nextInMs: nextCorePulseDelay(rng), pulseMs: 0 };
}

export function nextCorePulseDelay(rng: PresentationRng): number {
  return CORE_PULSE_INTERVAL_MIN_MS + safeFloat(rng) * (CORE_PULSE_INTERVAL_MAX_MS - CORE_PULSE_INTERVAL_MIN_MS);
}

/**
 * 推进脉冲计时，返回 0..1 的脉冲强度（0.2 s 内 0→1→0 的单峰）。
 * 纯函数式推进：状态对象就地更新，返回值直接喂给 alpha/scale 曲线。
 */
export function stepCorePulse(state: CorePulseState, deltaMs: number, rng: PresentationRng): number {
  const d = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
  if (state.pulseMs <= 0) {
    state.nextInMs -= d;
    if (state.nextInMs > 0) return 0;
    // 跨过等待阈值：把「越过的那部分 delta」算进脉冲本身，
    // 否则大 delta（切后台回来）会在同一次调用里把整个脉冲吃掉。
    const overshoot = -state.nextInMs;
    state.pulseMs = CORE_PULSE_MS;
    state.nextInMs = nextCorePulseDelay(rng);
    state.pulseMs = Math.max(0, state.pulseMs - overshoot);
  } else {
    state.pulseMs = Math.max(0, state.pulseMs - d);
  }
  if (state.pulseMs <= 0) return 0;
  // t: 0 → 1 走完 0.2 s 窗口，sin 单峰：起、峰、落
  const t = 1 - state.pulseMs / CORE_PULSE_MS;
  return Math.sin(clamp01(t) * Math.PI);
}

/** 氢核脉冲的显示参数（基准值集中在这里，便于审阅时一眼对照）。 */
const CORE_PULSE_RADIUS = 26;
const CORE_PULSE_BASE_ALPHA = 0.05;
const CORE_PULSE_PEAK_ALPHA = 0.24;
const CORE_PULSE_BASE_SCALE = 0.9;
const CORE_PULSE_PEAK_SCALE = 1.12;

/**
 * 玩家「氢核脉冲」叠加物：独立 GameObject，跟随玩家但不参与 `player.setScale()`。
 *
 * 玩家主形靠 `updatePlayerAnimation()` 的等差呼吸（breathe * recoil * impactUniform）
 * 取值 —— 那条链是等比合成，一旦把脉冲塞进去就会把正圆主形挤成椭圆。
 * 所以脉冲只动**自己**的 alpha/scale，几何主体完全不受影响。
 */
export interface CorePulseOptions {
  /** 深度：默认 99，构造时夹到 ≤100（玩家实体在 100）。 */
  depth?: number;
  /** 混合模式：由接线方传 `Phaser.BlendModes.ADD`。 */
  blendMode?: number;
}

export class CorePulse {
  private readonly view: Phaser.GameObjects.Arc;
  private readonly rng: PresentationRng;
  private readonly state: CorePulseState;

  public constructor(scene: Phaser.Scene, rng: PresentationRng, options: CorePulseOptions = {}) {
    this.rng = rng;
    this.state = createCorePulseState(rng);
    // 深度锁在玩家实体（100）之下：脉冲是「体内亮起来」，不该盖住本体
    this.view = scene.add
      .circle(0, 0, CORE_PULSE_RADIUS, 0xffffff, 1)
      .setDepth(Math.min(100, options.depth ?? 99))
      .setBlendMode(options.blendMode ?? 0)
      .setAlpha(CORE_PULSE_BASE_ALPHA)
      .setScale(CORE_PULSE_BASE_SCALE);
  }

  /** 跟随玩家（每帧与 playerInnerGlow 同批 setPosition 调用）。 */
  public setPosition(x: number, y: number): this {
    this.view.setPosition(x, y);
    return this;
  }

  /** 跟随状态色（氧化/还原/染色）。填充 α 恒为 1，脉冲亮度只由对象 alpha 承担。 */
  public setColor(color: number): this {
    this.view.setFillStyle(color, 1);
    return this;
  }

  /** 每帧推进：脉冲窗口内 alpha/scale 短促波动，窗口外回到静息值。 */
  public update(deltaMs: number): void {
    const pulse = stepCorePulse(this.state, deltaMs, this.rng);
    const alpha = CORE_PULSE_BASE_ALPHA + (CORE_PULSE_PEAK_ALPHA - CORE_PULSE_BASE_ALPHA) * pulse;
    const scale = CORE_PULSE_BASE_SCALE + (CORE_PULSE_PEAK_SCALE - CORE_PULSE_BASE_SCALE) * pulse;
    this.view.setAlpha(alpha);
    this.view.setScale(scale);
  }

  public destroy(): void {
    this.view.destroy();
  }
}

// ---- W4 · 敌人闲置摆动 ------------------------------------------------------------

/** 单敌闲置摆动的 tween 参数（duration/delay 单位 ms，angle 单位度）。 */
export interface IdleSwayParams {
  scaleFrom: number;
  scaleTo: number;
  angleFrom: number;
  angleTo: number;
  durationMs: number;
  delayMs: number;
}

/**
 * 给每个敌人算一套互不相同的闲置摆动。
 *
 * 原实现是 `duration: 900 + rng.between(0, 300)` + 固定 `delay: 400`，
 * 同屏多敌同步摆动像节拍器。这里把三样东西一起打散：
 *   - delay 落进 0–899 ms 的宽窗口（相位错开）
 *   - duration 820–1380 ms（周期错开，长时间也不会重新对齐）
 *   - 幅度系数 0.65–1.15（scale/angle 振幅逐个体差异）
 * `eliteScale` 的乘算保持不变（精英仍是 1.16×）。
 */
export function planIdleSway(rng: PresentationRng, eliteScale = 1): IdleSwayParams {
  const es = Number.isFinite(eliteScale) && eliteScale > 0 ? eliteScale : 1;
  const amp = 0.65 + safeFloat(rng) * 0.5;
  const duration = 820 + safeFloat(rng) * 560;
  const delay = Math.floor(safeFloat(rng) * 900);
  const angleAmp = (4 + safeFloat(rng) * 4) * amp;
  return {
    scaleFrom: (1 - 0.06 * amp) * es,
    scaleTo: (1 + 0.06 * amp) * es,
    angleFrom: -angleAmp,
    angleTo: angleAmp,
    durationMs: Math.round(duration),
    delayMs: delay
  };
}
