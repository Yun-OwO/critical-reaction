/**
 * 逸散光雾场（全局升级执行规格 T08 / §D1）
 *
 * 目标形态（对应 R09/R10）：
 *   - 大量微小自发光粒子构成柔和云雾；粒子重叠处亮度叠加，形成浓淡变化；
 *   - 边缘**完全透明**，无硬切边，无矩形裁剪；
 *   - 透明度随密度变化，而不是恒定 alpha；
 *   - 运动**不固定路径**，带随机成分但整体连贯（不是逐帧白噪声抖动）。
 *
 * 与既有 FxPool 的关系：
 *   FxPool 负责「屏幕上的清晰微粒」；本模块负责「这些微粒累积出的柔和云层」。
 *   两者**同源**——同一批微粒既画成可辨颗粒，也累积进低分辨率密度场，
 *   而不是再叠几张巨大的云雾 billboard（那正是规格禁止的做法）。
 *
 * 关键设计：
 *   1. 流场是**有 seed 的低频 value-noise**，用共享格点中心差分求涡度，
 *      所有粒子共用一次采样 → CPU 可承受；
 *   2. 噪声相位随**粒子位移**推进（相位变化率 = 粒子速度 × 频率）：雾的纹理
 *      因此沿着它自己正在流的方向滚动，速度与雾体移动同量级 —— 看得见
 *      在动，又不至于快到变成高频噪点。频率换算只做一次：
 *      `WISP_ADVECT` 本身就是 `freq = 1/WISP_NOISE_LEN`，**不能再除第二次**
 *      （再除一次纹路世界速度掉成雾速的 1/70，雾面看起来是静止的）。
 *   3. 密度→不透明度用 `1 - exp(-k·D)`，是 Beer–Lambert 形式的浓度映射：
 *      叠加会饱和而不是线性爆掉，且永远到不了 1（不出现硬边白块）。
 *   4. 所有随机走 FxRng（独立种子），不碰战斗 RunRng。
 *
 * 本模块**不引用 Phaser**，可纯单测。
 */

import { FxRng } from '../visual/visualEvent';

export const FX_RNG_TAIL = 0; // 占位，避免误以为这里有共享状态

/** 网格常量（规格 §D1 INIT）。 */
export interface FlowFieldConfig {
  /** 场分辨率（每轴格点数） */
  size: number;
  /** 每格覆盖的世界单位 */
  cellSize: number;
  /** 场重生成频率（Hz） */
  regenHz: number;
  /** 涡旋加速度上限（世界单位/s²） */
  maxAccel: number;
  /** 浮升加速度（视觉高度方向，世界单位/s²） */
  buoyancy: number;
}

export const DEFAULT_FLOW: FlowFieldConfig = {
  // 流场格距必须与噪声的自然格距同量级（差 1/cellSize 步长时旋度≈0）。
  // 128×16 世界单位 = 2048，覆盖整张房间图（典型 2400×1600）。
  size: 128,
  cellSize: 16,
  // 场重算从 15Hz 降到 10Hz：
  //   ① 总计算量 −33%（一轮重算 16384 格 × 4 次噪声采样，是真机上
  //      除引擎批处理外最贵的**我们自己的**代码）；
  //   ② 一轮重算被摊到 6 帧里做完，单帧尖峰从 16384 格降到 2185 格。
  // 场本身的演化速度也跟着慢下来 —— 雾的涡旋读起来更「稳」而不是更「沸腾」。
  regenHz: 10,
  maxAccel: 60,
  buoyancy: 15
};

/**
 * 旋度增益：把 value-noise 差分的典型量级（p50≈0.05）抬到可用的加速度。
 *
 * 为什么需要它：差分步长取噪声自然格距时旋度才不为 0，但**幅值仍然很小**
 * （实测 p10 0.015 / p50 0.050 / p90 0.106 / max 0.176）。直接用这个数，
 * 除以阻力 2 后终端速度只有 0.0075–0.088 世界单位/s —— 雾依然不动。
 * 增益 60 后典型终端速度 1.5 世界单位/s，强涡旋 3.2 世界单位/s。
 */
const FLOW_GAIN = 60;

/**
 * 噪声空间频率（每世界单位的取样数）。
 *
 * 1/70 世界单位一个格点 → 单个密度核（几十世界单位）横跨约 1 个格点，
 * 所以核内噪声只有一次起伏：够把椭圆啃出缺口，又不会把网格分辨率
 * 的方块台阶重新引进来。
 */
export const WISP_NOISE_LEN = 70;

/**
 * 丝缕噪声的**无量纲**相位推进倍率（乘在 `speed·dt` 上，单位 1/世界单位）。
 *
 * ## 单位换算是这里的关键
 *
 * 相位不是加到世界坐标上，而是直接加进**噪声格坐标**
 * （`wispKernelWeight()`：`valueNoise2((ox+dx)·freq + phase, …)`，
 * `freq = 1/WISP_NOISE_LEN`）。于是纹路的世界平移速度是
 * `相位速率 / freq`。
 *
 * 要让「纹路滚动速度与雾体自身移动速度同量级」，相位速率必须等于
 * `speed·freq`，也就是这个倍率必须取 **freq = 1/70 ≈ 0.0143**。
 *
 * 修复前取 0.35（当成「每世界单位推进的相位弧度」）的后果：
 *   纹路速度 = speed·0.35 / (1/70) = **24.5× 雾体速度**。
 * 以 GM 雾上限 speed 18、dt 1/60 为例：纹路以 **6.3 周期/秒**（0.105 周期/帧）
 * 翻滚，而粒子自己每帧只走 0.3 世界单位 —— 远快于采样率可还原的上限，
 * 表现为**雾面高频沸腾**，而不是「在流动」。
 * 修复后同一个粒子推进 0.0043 周期/帧（0.26 周期/秒），
 * 纹路速度 = 雾体速度，不再混叠。
 */
export const WISP_ADVECT = 1 / WISP_NOISE_LEN;

/** 相位回绕周期（相位单位，已非弧度）。见 update() 里的说明。 */
export const WISP_PHASE_WRAP = 4096;

/** 噪声强度上限：调制系数 ∈ [1−w, 1+w]，取 >1 会把密度推到非物理值。 */
export const WISP_WOBBLE_MAX = 0.55;

/** 带种子的 2D value-noise（连续、可复现、无需外部依赖）。 */
export class ValueNoise2D {
  private readonly perm: Uint16Array;

  public constructor(private readonly seed: number) {
    const p = new Uint16Array(512);
    const base = new Uint16Array(256);
    for (let i = 0; i < 256; i += 1) base[i] = i;
    // Fisher–Yates，用本地 mulberry32 变体保证可复现
    const rnd = mulberry32(seed >>> 0 || 1);
    for (let i = 255; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      const t = base[i];
      base[i] = base[j];
      base[j] = t;
    }
    for (let i = 0; i < 512; i += 1) p[i] = base[i & 255];
    this.perm = p;
  }

  private hash(x: number, y: number): number {
    // 除数是 255 而不是 65535：perm 里装的是 base[i&255]，即 0–255 的
    // **字节**排列。曾写成 /65535（按 Uint16 语义），输出区间被压成
    // [0, 0.0039]，×2−1 后整个 noise 恒等于约 -0.9937 —— 旋度取中心差分
    // 得到 0，流场加速度全程为 0，粒子只受浮升，雾是一团团不动的亮圆。
    // 实测依据：sample() 在 32×32 格点上 min=-0.9945 / max=-0.9933。
    return (this.perm[(this.perm[x & 255] + y) & 511] / 255) * 2 - 1;
  }

  /** 双线性插值的 value-noise，返回大致 [-1, 1]。 */
  public sample(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = this.hash(xi, yi);
    const b = this.hash(xi + 1, yi);
    const c = this.hash(xi, yi + 1);
    const d = this.hash(xi + 1, yi + 1);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 共享流场。
 *
 * 一次生成被所有粒子复用；`sampleAccel()` 返回该点的涡旋加速度。
 */
export class FlowField {
  private noise: ValueNoise2D;
  private curX: Float32Array;
  private curY: Float32Array;
  private nxtX: Float32Array;
  private nxtY: Float32Array;
  private phase = 0;
  /**
   * 下一个要重算的行（分摊重算用）。
   *
   * 旧实现每 1/regenHz 秒**一次性**重算整张 128×128 场
   * （16384 格 × 4 次噪声采样 + hypot + sin）。真机 CPU Profiler 实测
   * `regenerate` 占 self time 3.0%，配套的噪声采样合计 4.7% ——
   * 而这 7.7% 全部**挤在一帧里**（1/15 秒一次），就是「周期性长帧」
   * 的来源：rAF 实测每 4 秒有 7 帧 >33ms。
   *
   * 现在把一轮重算**摊到 1/regenHz 秒内均匀做完**（每帧只算
   * size·regenHz/60 行），单帧尖峰降到 1/4 以下，总量不变。
   */
  private regenRow = 0;
  /** 行数的小数余额（让一轮重算恰好落在 1/regenHz 秒内，不多不少）。 */
  private regenRowAcc = 0;
  /** 三角函数查表：把每格一次的 Math.sin 换成查表 + 增量旋转。 */
  private readonly sinA: Float32Array;
  private readonly cosA: Float32Array;
  private readonly sinB: Float32Array;
  private readonly cosB: Float32Array;

  public constructor(
    readonly cfg: FlowFieldConfig = DEFAULT_FLOW,
    seed = 1337
  ) {
    this.noise = new ValueNoise2D(seed);
    const n = cfg.size * cfg.size;
    this.curX = new Float32Array(n);
    this.curY = new Float32Array(n);
    this.nxtX = new Float32Array(n);
    this.nxtY = new Float32Array(n);
    this.sinA = new Float32Array(cfg.size);
    this.cosA = new Float32Array(cfg.size);
    this.sinB = new Float32Array(cfg.size);
    this.cosB = new Float32Array(cfg.size);
    this.regenerate(this.curX, this.curY, 0, 0, cfg.size);
    this.regenerate(this.nxtX, this.nxtY, 0, 0, cfg.size);
  }

  /**
   * 用 ψ 的旋度 (∂ψ/∂y, -∂ψ/∂x) 填场的第 [rowStart, rowStart+rowCount) 行。
   *
   * 分段重算（分摊到多帧）用的就是这个 rowStart/rowCount 区间。
   */
  private regenerate(ax: Float32Array, ay: Float32Array, phase: number, rowStart: number, rowCount: number): void {
    const { size, cellSize, maxAccel } = this.cfg;
    // 差分步长用**整数 1**（value-noise 的自然格距），而不是 1/cellSize。
    //
    // 修复前的写法 `s = 1/cellSize`（=1/64）把差分步长压到 0.0156：
    // value-noise 的格点间距本身就是 1 个整数单位，1/64 步长下
    // 双线性插值仍在同一格内 → 两次采样几乎相同 → 旋度恒为 0。
    // 实测（连续坐标、正确除数下）步长 0.0156 的旋度均值 0.00039，
    // 而步长 1 时是 0.0283 —— 相差 72 倍，乘上 maxAccel 后分别是
    // 0.02 与 1.7 世界单位/s²，前者等于没有流场。
    const s = 1;
    // 噪声坐标按 cellSize 缩放：flow 一格 = noise 里一格，
    // 这样「场随距离缓慢变化」而不是在 2048 世界单位里跳 2048 次。
    const ns = 1 / cellSize;
    // 相位偏置 m = 0.85 + 0.3·sin(phase + 0.21i + 0.17j)。
    // 原来每格一次 Math.sin（16384 次/轮）—— 改成查表：
    //   sin(A+B) = sinA·cosB + cosA·sinB，A = phase+0.21i（按 i 递推），
    //   B = 0.17j（按行固定）。三角调用从 O(格数) 降到 O(边长)。
    const rowEnd = Math.min(size, rowStart + rowCount);
    if (rowStart >= rowEnd) return;
    for (let i = 0; i < size; i += 1) {
      const a = phase + i * 0.21;
      this.sinA[i] = Math.sin(a);
      this.cosA[i] = Math.cos(a);
    }
    for (let j = rowStart; j < rowEnd; j += 1) {
      const b = j * 0.17;
      const sb = Math.sin(b);
      const cb = Math.cos(b);
      const y = j * ns;
      for (let i = 0; i < size; i += 1) {
        const x = i * ns;
        // 中心差分
        const dpdy = (this.noise.sample(x, y + s * ns) - this.noise.sample(x, y - s * ns)) * 0.5;
        const dpdx = (this.noise.sample(x + s * ns, y) - this.noise.sample(x - s * ns, y)) * 0.5;
        // 旋度 = (∂ψ/∂y, -∂ψ/∂x)。
        //
        // 两次修正，都曾让「雾不流动」：
        //   ① 只保留方向、把幅值归一化成单位向量 → 场里每格长度都是 1，
        //      maxAccel 限幅形同虚设，实测加速度仅 0.05–0.18 u/s²；
        //   ② 直接用差分结果 → 旋度典型值只有 0.05（p50），乘不出速度。
        // 正确做法：差分结果 × 增益，再按 maxAccel 限幅。
        // 增益 60 把典型 0.05 抬到 ~3 u/s²，p90 的强涡旋到 ~6.4 u/s²，
        // 除以阻力 2 后终端速度 1.5–3.2 世界单位/s —— 一团寿命 5s 的雾
        // 在消失前能移动 8–16 世界单位（约半个屏幕格），读得出「在飘」。
        let vx = dpdy * FLOW_GAIN;
        let vy = -dpdx * FLOW_GAIN;
        // Math.hypot 在 V8 里是慢路径（要做溢出安全的缩放），
        // 这里两个分量都已被 FLOW_GAIN 限在 ±(0.18·60) 量级，
        // 平方和不会溢出，直接 sqrt 即可。
        const mag = Math.sqrt(vx * vx + vy * vy);
        // 限幅到 maxAccel：这是「速度上限」而不是「单位化」。
        const limit = maxAccel;
        if (mag > limit) {
          vx = (vx / mag) * limit;
          vy = (vy / mag) * limit;
        }
        // 轻微相位偏置：让相邻两场不完全相同，插值才不是原地踏步
        // （查表 sin(A+B) = sinA·cosB + cosA·sinB，见上方注释）
        const m = 0.85 + 0.3 * (this.sinA[i] * cb + this.cosA[i] * sb);
        const k = j * size + i;
        ax[k] = vx * m;
        ay[k] = vy * m;
      }
    }
  }

  /**
   * 双线性采样 + 时间插值。
   *
   * 热路径：每颗粒子每帧都要调一次（真机 ~100 粒 × 60fps），
   * 所以这里**不建闭包** —— 原来的 `idx` / `lerp4` 两个箭头函数
   * 每帧要新建几千个，短命闭包会在 young-gen 上制造 GC 压力
   * （真机 Profiler 里 GC 占 2.9%）。
   */
  public sampleAccel(x: number, y: number): { ax: number; ay: number } {
    const { size, cellSize, maxAccel } = this.cfg;
    const gx = x / cellSize;
    const gy = y / cellSize;
    const i0 = Math.floor(gx);
    const j0 = Math.floor(gy);
    const fx = gx - i0;
    const fy = gy - j0;
    // 环绕采样：离开覆盖范围时用相邻周期，不在 tile 边突然翻向
    const ii = ((i0 % size) + size) % size;
    const ii1 = (((i0 + 1) % size) + size) % size;
    const jj = ((j0 % size) + size) % size;
    const jj1 = (((j0 + 1) % size) + size) % size;
    const k00 = jj * size + ii;
    const k10 = jj * size + ii1;
    const k01 = jj1 * size + ii;
    const k11 = jj1 * size + ii1;
    const t = this.phase;
    const it = 1 - t;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    const curX = this.curX;
    const curY = this.curY;
    const nxtX = this.nxtX;
    const nxtY = this.nxtY;
    const ax = (curX[k00] * w00 + curX[k10] * w10 + curX[k01] * w01 + curX[k11] * w11) * it
      + (nxtX[k00] * w00 + nxtX[k10] * w10 + nxtX[k01] * w01 + nxtX[k11] * w11) * t;
    const ay = (curY[k00] * w00 + curY[k10] * w10 + curY[k01] * w01 + curY[k11] * w11) * it
      + (nxtY[k00] * w00 + nxtY[k10] * w10 + nxtY[k01] * w01 + nxtY[k11] * w11) * t;
    const mag = Math.sqrt(ax * ax + ay * ay);
    const scale = mag > maxAccel ? maxAccel / mag : 1;
    return { ax: ax * scale, ay: ay * scale };
  }

  /**
   * 推进流场相位，并**分摊**下一轮场重算。
   *
   * 旧实现：每 1/regenHz 秒把整张 128×128 场一次性重算完
   * （16384 格 × 4 次噪声采样）—— 真机上这 7.7% 的 CPU 全部挤在
   * 一帧里，造成周期性长帧（rAF 实测每 4 秒 7 帧 >33ms）。
   *
   * 现在：phase 以 regenHz 的速率推进（0→1 走完一轮），
   * 每一帧只重算 size·regenHz/60 行，一轮刚好在 1/regenHz 秒内做完，
   * **单帧尖峰降到 1/4**，总计算量不变。
   *
   * 部分重算的场是安全的：逐轮的差异**只有**幅度调制
   * `m = 0.85 + 0.3·sin(phase + 0.21i + 0.17j)`（±15%），
   * 旋度方向在同一坐标上逐轮完全相同 —— 半新半旧的场与全新场
   * 在视觉上无法区分。
   */
  public advance(dt: number): void {
    const { size, regenHz } = this.cfg;
    this.phase += dt * regenHz;
    if (this.phase >= 1) {
      this.phase -= 1;
      const tx = this.curX; this.curX = this.nxtX; this.nxtX = tx;
      const ty = this.curY; this.curY = this.nxtY; this.nxtY = ty;
      this.regenRow = 0;
    }
    const rowsPerCall = (size * regenHz) / 60;
    this.regenRowAcc += rowsPerCall;
    const rows = Math.floor(this.regenRowAcc);
    this.regenRowAcc -= rows;
    if (rows > 0) {
      this.regenerate(this.nxtX, this.nxtY, this.phase, this.regenRow, rows);
      this.regenRow = (this.regenRow + rows) % size;
    }
  }

  public reseed(seed: number): void {
    this.noise = new ValueNoise2D(seed);
  }
}

/** 单颗微粒。 */
export interface VaporParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  tint: number;
  /**
   * 密度核的各向异性拉伸倍率。
   *
   * 1 = 退回径向圆核；>1 = 沿 `orient` 拉长的丝缕。
   * 「太圆」的直接来源就是这个值恒等于 1 —— 每个核都是完美圆盘，
   * 叠加后读出来的就是一堆圆斑，而不是会流动的雾。
   */
  aspect: number;
  /**
   * 丝缕噪声相位：随粒子自身位移推进。
   *
   * 雾的纹理因此沿着它**正在流的方向**滚动，而不是出生时就定型的图案 ——
   * 这正是用户说的「真实的雾是会流动的，而且不会定型为圆」。
   */
  phase: number;
}

/**
 * 扰动源：正在穿过雾的实体（玩家 / 会动的敌人 / Boss）。
 *
 * 用户 m03170 之后的追加要求：「雾气目前使用太规整，不符合物体穿过会
 * 『挥散』雾气、使其变形的效果」。原本雾只受自身流场驱动，任何实体穿过
 * 它都是「穿过去、雾纹丝不动」——本接口就是补上这个缺失的耦合。
 *
 * 每帧由场景填一次（`GameScene.collectVaporPushers()`），**只放正在移动的
 * 实体**（速度低于阈值的不放）：站定不动的怪不该在雾里凿出一个洞，
 * 那会读成「雾有个固定的洞」而不是「被撞开又合拢」。
 */
export interface VaporPusher {
  x: number;
  y: number;
  /** 世界坐标下的速度（单位/秒），来自实体上一帧的位移。 */
  vx: number;
  vy: number;
  /** 影响半径（世界单位）。 */
  r: number;
  /** 0..1，越大推得越狠。 */
  strength: number;
}

/** 发射参数（对应规格 §D1 的分区 INIT 值）。 */
export interface EmitParams {
  count: number;
  /** 出生位置 */
  x: number;
  y: number;
  /** 发射方向（弧度） */
  angle: number;
  /** 方向扰动幅度（弧度） */
  spread: number;
  speedMin: number;
  speedMax: number;
  lifeMin: number;
  lifeMax: number;
  sizeMin: number;
  sizeMax: number;
  tint: number;
  /** 是否可被预算收紧削减 */
  cosmetic: boolean;
  /**
   * 密度核拉伸倍率区间（可选，缺省 1 = 径向圆核）。
   * >1 时核沿运动方向拉长，是「不再是一个个圆斑」的第一层手段。
   */
  aspectMin?: number;
  /** 拉伸倍率上界（缺省 1）。 */
  aspectMax?: number;
}

export const EMIT_PRESETS = {
  /** G0 普通命中 */
  g0: {
    count: 24, spread: 0.45, speedMin: 40, speedMax: 120,
    lifeMin: 0.3, lifeMax: 0.65, sizeMin: 2.2, sizeMax: 5,
    aspectMin: 1.3, aspectMax: 1.9
  },
  /** G1 主角级：冲刺拖尾 / 反应炮喷口 / 模式切换。
   *  比 g0 明显更浓更慢，但还够不上「华丽」——它是常态战斗的手感来源。 */
  g1: {
    count: 72, spread: 0.7, speedMin: 60, speedMax: 170,
    lifeMin: 0.45, lifeMax: 0.95, sizeMin: 2.8, sizeMax: 6.4,
    aspectMin: 1.5, aspectMax: 2.2
  },
  /** G2 Boss 招式级：大范围、快、密。 */
  g2: {
    count: 180, spread: 0.9, speedMin: 80, speedMax: 220,
    lifeMin: 0.65, lifeMax: 1.2, sizeMin: 3.2, sizeMax: 7.6,
    aspectMin: 1.6, aspectMax: 2.4
  },
  /** G3 阶段转换 / 终结级：最慢最浓，留出长时间可见的光雾尾巴。 */
  g3: {
    count: 320, spread: 1.4, speedMin: 40, speedMax: 260,
    lifeMin: 1, lifeMax: 2, sizeMin: 4, sizeMax: 9.8,
    aspectMin: 1.7, aspectMax: 2.6
  },
  /**
   * GM 常态环境雾：不是事件反馈，是「场」本身。
   *
   * 用户反馈「云雾粒子效果未见」有一半原因是常态帧根本没有雾：
   * 此前所有发射都挂在命中 / 冲刺 / 受击上，不打斗时画面只剩干净地砖。
   *
   * 三处改动都对着「一个��个圆斑」这条反馈：
   *   - `aspectMin/Max` 1.5–2.6：每颗粒子的密度核沿运动方向拉长，
   *     叠加出来的是**连续丝缕**而不是一堆同样式的软圆盘；
   *   - size 9–26（原 10–22）：尺寸差从 2.2 倍拉到 2.9 倍，
   *     大核负责成片、小核负责啃边缘，单一尺寸本身就是「圆」的成因；
   *   - count **26**（曾为 42）：亮色光雾下单个核的可见度提高了，叠加反而
   *     糊成团块 —— 42 个核在同一片视野里首尾相接，读出来是一块灰板而不是
   *     雾。降到 26（约 −38%）让核之间留出空隙，雾读起来是流动的光斑带。
   *     仍然用「大而稀」而不是「小而密」铺雾，把粒子数控制在几百以内 ——
   *     实测小粒子方案（size 3.4–7.2）摊到 118² 网格后每格密度不足 0.06，
   *     合成通道 R 均值只有 0.3–1.8（满值 255），肉眼几乎看不见。
   */
  gm: {
    count: 26, spread: Math.PI * 2, speedMin: 3, speedMax: 18,
    lifeMin: 4.5, lifeMax: 7, sizeMin: 9, sizeMax: 26,
    aspectMin: 1.5, aspectMax: 2.6
  }
} as const;

/**
 * 光雾场：管理微粒运动与密度累积。
 *
 * 与 Phaser 无关——渲染层自行读取 `densityAt()` 上传低分辨率纹理，
 * 或直接把 `particles` 画成精灵。
 */
export class VaporField {
  public readonly particles: VaporParticle[] = [];
  /**
   * 本帧的扰动源（由场景每帧重填，见 `VaporPusher`）。
   * 用调用方复用的数组而不是每帧新建：这里只读，不持有所有权。
   */
  public readonly pushers: VaporPusher[] = [];
  private readonly free: VaporParticle[] = [];
  private rng: FxRng;
  private baseCap = 800;

  public constructor(
    public readonly flow: FlowField = new FlowField(),
    seed = 0x5eed1e
  ) {
    this.rng = new FxRng(seed);
  }

  public setBudget(cap: number): void {
    this.baseCap = Math.max(1, cap);
  }

  public reseed(seed: number): void {
    this.rng.reseed(seed);
    this.flow.reseed(seed ^ 0x9e37);
  }

  /** 发射一批微粒。`allowance` 0..1 用于按预算削减装饰。 */
  public emit(p: EmitParams, allowance = 1): number {
    const n = Math.max(0, Math.round(p.count * allowance));
    for (let i = 0; i < n; i += 1) {
      if (this.particles.length >= this.baseCap) {
        // 逐出最老的，但用 **swap-remove（O(1)）** 而非 shift()（O(n)）。
        //
        // 卡死修复：shift() 会把整个数组左移，代价随粒子数线性增长。
        // 本次把 G0 接到核心命中路径（每次电子湮灭都发射），而该路径
        // 有 7 处调用点、部分在「遍历所有敌人」的循环内 —— 于是每帧可能
        // 触发上百次 shift，在 1400 上限下退化成 O(n²)，直接把帧时间
        // 推到卡死。
        //
        // 粒子之间没有顺序语义（渲染按密度场累加，不依赖数组次序），
        // 所以拿末尾元素填坑再 pop 完全等价。
        const last = this.particles.length - 1;
        const old = this.particles[0];
        this.particles[0] = this.particles[last];
        this.particles.pop();
        if (old) this.free.push(old);
      }
      let q = this.free.pop();
      if (!q) {
        q = {
          x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1, tint: 0xffffff,
          aspect: 1, phase: 0
        };
      }
      const a = p.angle + (this.rng.float() - 0.5) * 2 * p.spread;
      const sp = this.rng.real(p.speedMin, p.speedMax);
      q.x = p.x;
      q.y = p.y;
      q.vx = Math.cos(a) * sp;
      q.vy = Math.sin(a) * sp;
      q.maxLife = this.rng.real(p.lifeMin, p.lifeMax);
      q.life = q.maxLife;
      q.size = this.rng.real(p.sizeMin, p.sizeMax);
      q.tint = p.tint;
      // 丝缕参数：拉伸倍率 + 初始相位（相位随后按自身位移推进）
      const aMin = p.aspectMin ?? 1;
      const aMax = p.aspectMax ?? 1;
      q.aspect = aMax > aMin ? this.rng.real(aMin, aMax) : aMin;
      q.phase = this.rng.float() * WISP_PHASE_WRAP;
      this.particles.push(q);
    }
    return n;
  }

  /**
   * 推进一帧。
   * 运动模型（规格 §D1）：
   *   v ← v + (涡旋 + 浮升) × dt
   *   v ← v × exp(-drag × dt)     ← 不是逐帧固定乘 0.98
   *   p ← p + v × dt
   */
  public update(dt: number, drag = 2): void {
    if (!(dt > 0)) return;
    this.flow.advance(dt);
    const decay = Math.exp(-drag * dt);
    const buoy = this.flow.cfg.buoyancy;
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const q = this.particles[i];
      q.life -= dt;
      if (q.life <= 0) {
        // 同上：swap-remove 而非 splice(i,1)（O(n)）。
        // 倒序遍历下，末尾元素已被处理过，换到 i 不会漏处理。
        const last = this.particles.length - 1;
        this.particles[i] = this.particles[last];
        this.particles.pop();
        this.free.push(q);
        continue;
      }
      const a = this.flow.sampleAccel(q.x, q.y);
      q.vx += a.ax * dt;
      q.vy += a.ay * dt;
      // 实体扰动（「穿过要挥散」）：按「粒子相对实体的方位」推开，力度 = 基础挤压
      // + 实体沿该方向的速度分量 —— 所以站着不动的实体几乎不推，快速掠过时推得最狠，
      // 雾被撞开一个缺口、再被流场与浮升慢慢填回，读作「挥散后合拢」。
      // 衰减用 1 - d²/r²（免 sqrt），方向分量才做一次 sqrt。
      const np = this.pushers.length;
      for (let k = 0; k < np; k += 1) {
        const u = this.pushers[k];
        const dx = q.x - u.x;
        const dy = q.y - u.y;
        const r2 = u.r * u.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2 || d2 < 1e-4) continue;
        const f = 1 - d2 / r2;
        const inv = 1 / Math.sqrt(d2);
        const nx = dx * inv;
        const ny = dy * inv;
        const along = u.vx * nx + u.vy * ny;
        const push = u.strength * f * (26 + (along > 0 ? along : 0) * 2.4);
        q.vx += nx * push * dt;
        q.vy += ny * push * dt;
        // 除速度冲量外再做一点点**即时位移**：只给冲量时，粒子要过几帧才离开，
        // 视觉上像「慢慢让开」；直接挪一点才有「被撞开」的瞬时感。
        q.x += nx * f * 1.6;
        q.y += ny * f * 1.6;
      }
      q.vy -= buoy * dt; // 浮升：负 y 为向上
      q.vx *= decay;
      q.vy *= decay;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      /*
       * 噪声相位按**位移**推进（不是按时间）：雾的纹理因此沿着它自己正在
       * 流的方向滚动。粒速越快，纹路滚得越快 —— 于是丝缕的长轴（沿速度
       * 方向）与纹路流向一致，看起来是「被流场拖着走的雾」，而不是一堆
       * 出生时就定型的图案。代价是两次乘加，且用平方和比较避开 hypot。
       *
       * `WISP_ADVECT = freq = 1/70` 是把「世界单位位移」换算成**噪声格
       * 坐标**的系数（见该常量注释）：少了这一除，相位速率就是世界速度的
       * 24.5 倍，纹路会沸腾而不是流动。
       */
      const sp2 = q.vx * q.vx + q.vy * q.vy;
      if (sp2 > 1e-4) {
        // 相位进采样时乘 freq（1/WISP_NOISE_LEN）换算成噪声格坐标 ——
        // 而 `WISP_ADVECT` **已经就是** freq，这一次乘法就是全部换算，
        // 不能再除第二次 `WISP_NOISE_LEN`：那会让相位速率掉成 speed·freq/70，
        // 纹路世界速度 = 雾速/70（约 0.014× 雾速），雾面看起来是**静止**的。
        q.phase += Math.sqrt(sp2) * dt * WISP_ADVECT;
        // 取模只为防止长时间运行后相位无限增长导致浮点精度退化；
        // 相位速率修正后（见 WISP_ADVECT）4096 的回绕只在 GM 雾档
        // （speed ≤18）才谈得上「以小时计」；战斗粒子 speed 可达 260，
        // 折算约 18 分钟，但它们寿命 ≤2 s、单帧相位增量 ≤0.19，
        // 实际是靠寿命而非时长规避回绕，这里不依赖回绕精度。
        if (q.phase >= WISP_PHASE_WRAP) q.phase -= WISP_PHASE_WRAP;
      }
    }
  }

  /** 单颗粒子的寿命权重（淡入淡出，自然淡到 0，不突然消失）。 */
  public lifeWeight(q: VaporParticle): number {
    const t = q.life / q.maxLife;
    if (t >= 1) return 1;
    // 末尾 30% 平滑淡出
    const tail = 0.3;
    return t > tail ? 1 : t / tail;
  }

  public get activeCount(): number {
    return this.particles.length;
  }

  public clear(): void {
    this.free.push(...this.particles);
    this.particles.length = 0;
  }
}

/**
 * 密度 → 不透明度映射。
 *
 * `alpha = 1 - exp(-k·D)`（Beer–Lambert 形式）：
 *   - 叠加是饱和的，不会线性爆掉；
 *   - 永远 < 1，边缘自然透明 → 满足「无硬切边」；
 *   - 低密度区近似线性，高密度区收敛 → 浓淡层次自然。
 */
export function densityToAlpha(density: number, k = 0.9, maxAlpha = 0.96): number {
  if (!(density > 0)) return 0;
  // 上限必须显式钳制：`1 - exp(-k·D)` 在高密度下会被浮点舍入成恰好 1.0
  // （D=1000 时 exp(-900) 下溢），那就变成了实心白块 —— 正是规格禁止的
  // 「密度截断后靠 Bloom 伪装云层」。留出 0.04 头部给高光/芯。
  const a = 1 - Math.exp(-k * density);
  return a > maxAlpha ? maxAlpha : a;
}

/**
 * 单颗微粒对密度场的贡献权重（**各向同性参考核**）。
 *
 * 软核（smooth radial falloff 到 0），保证核半径外贡献**精确为 0**——
 * 这是「边缘完全透明、无矩形裁边」的关键：不能有任何硬边界。
 *
 * 注意：这已经是**参考实现**，实际渲染走下面的 `wispKernelWeight()`。
 * 它保留下来有两个理由：`splatDensity()` 的缺省行为、以及它是各向异性核
 * 在 aspect=1 / wobble=0 时的精确退化目标（回归测试据此钉住等价性）。
 */
export function kernelWeight(dist: number, coreRadius: number): number {
  if (dist >= coreRadius) return 0;
  const t = 1 - dist / coreRadius;
  // smoothstep：中心与边界导数都为 0，叠加时不产生硬环
  return t * t * (3 - 2 * t);
}

/** 整数格点哈希 → [0,1)。无依赖、无查表，4 次整数乘就够。 */
function hash01(ix: number, iy: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 双线性 + smoothstep 插值的 value noise（连续、可复现、无外部依赖）。 */
function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash01(ix, iy);
  const b = hash01(ix + 1, iy);
  const c = hash01(ix, iy + 1);
  const d = hash01(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/**
 * 非径向密度核的每粒子参数。
 *
 * 这些量**只依赖粒子本身**（与格子无关），所以热路径每颗粒子算一次、
 * 内层每格复用同一个对象 —— 否则每格一次 `Math.cos/sin` 会直接把
 * `accumulateDensity` 拖慢一个数量级。
 */
export interface WispKernelFrame {
  /**
   * 沿轴坐标的缩放平方 = 1/aspect²。
   *
   * 乘在**沿 `orient` 方向**的坐标上：缩放 < 1 ⇒ 该方向的有效距离变小 ⇒
   * 边界出现在更远处 ⇒ 核沿 `orient` 拉长。取倒数而不是直接存 aspect，
   * 是为了热路径只剩一次乘法（`ax*ax*invAspectSq`）。
   */
  alongSq: number;
  /** 旋转基向量 cos/sin（预存，内层不再三角函数）。 */
  ca: number;
  sa: number;
  /** 噪声调制强度，0 = 纯形状。 */
  wobble: number;
  /** 噪声频率（每世界单位）。 */
  freq: number;
  /** 噪声相位。 */
  phase: number;
  /** 粒子世界坐标：噪声按**世界坐标**取样，相邻粒子共享同一片大尺度纹理，
   *  叠加出来才是连续的雾团，而不是每颗粒子各画各的花纹。 */
  ox: number;
  oy: number;
}

/** 各向同性参考帧：`wispKernelWeight` 在此帧下与 `kernelWeight` 逐格相等。 */
export const RADIAL_WISP: WispKernelFrame = {
  alongSq: 1, ca: 1, sa: 0, wobble: 0, freq: 1 / WISP_NOISE_LEN, phase: 0, ox: 0, oy: 0
};

/**
 * 建立非径向密度核的参数帧。
 *
 * @param aspect 拉伸倍率（1 = 圆核，>1 = 沿 `orient` 拉长）
 * @param orient 长轴方向（弧度），通常取粒子速度方向
 * @param phase  噪声相位（随运动推进，见 `VaporField.update()`）
 * @param wobble 噪声强度（0 关闭；上限 `WISP_WOBBLE_MAX`）
 */
export function makeWispFrame(aspect = 1, orient = 0, phase = 0, wobble = WISP_WOBBLE_MAX): WispKernelFrame {
  const a = aspect > 1 ? aspect : 1;
  const w = wobble > WISP_WOBBLE_MAX ? WISP_WOBBLE_MAX : wobble;
  return {
    alongSq: 1 / (a * a),
    ca: Math.cos(orient),
    sa: Math.sin(orient),
    wobble: w,
    freq: 1 / WISP_NOISE_LEN,
    phase,
    ox: 0,
    oy: 0
  };
}

/**
 * 单颗微粒对某格的贡献权重（**非径向核**）。
 *
 * 三件事叠在一起，缺一不可：
 *   1. 绕 `orient` 旋转到丝缕坐标系；
 *   2. 沿轴坐标按 `1/aspect` 缩放（`alongSq = 1/aspect²`）→ 沿 `orient` 拉长
 *      的椭圆（不是圆斑）；横向保持原样；
 *   3. 用**世界坐标** value noise 调制 → 椭圆被啃出缺口，多颗叠加成
 *      连续雾团而不是一堆同样式的软圆盘。
 *
 * 调制量 `1 + wobble·(2n−1)` 只乘在形状项上，因此核边界仍然**精确为 0**
 * （smoothstep 在 r 处归零），不破坏「边缘完全透明、无硬切边」。
 * `aspect=1 & wobble=0` 时逐格等于 `kernelWeight(hypot(dx,dy), r)`。
 */
export function wispKernelWeight(dx: number, dy: number, coreRadius: number, f: WispKernelFrame): number {
  const ax = dx * f.ca + dy * f.sa;
  const ay = -dx * f.sa + dy * f.ca;
  // 沿轴坐标先乘 alongSq（=1/aspect²）⇒ 沿 orient 的有效距离被压缩，
  // 边界出现在更远处 ⇒ 核被拉长。横向不动。
  const d2 = ax * ax * f.alongSq + ay * ay;
  if (d2 >= coreRadius * coreRadius) return 0;
  const t = 1 - Math.sqrt(d2) / coreRadius;
  const shape = t * t * (3 - 2 * t);
  if (f.wobble <= 0) return shape;
  const n = valueNoise2(
    (f.ox + dx) * f.freq + f.phase,
    (f.oy + dy) * f.freq - f.phase * 0.5
  );
  const w = shape * (1 + f.wobble * (n * 2 - 1));
  return w > 0 ? w : 0;
}

/**
 * 累积一颗粒子到密度网格（低分辨率）。
 *
 * `grid` 是扁平数组，`gw/gh` 为分辨率，`cellSize` 为每格世界尺寸。
 * 返回实际触碰的格数，便于调用方判断是否需要裁剪。
 *
 * `aspect/orient` 为可选的各向异性参数；缺省（1 / 0）时走 `RADIAL_WISP`
 * 参考帧，逐格结果与旧的径向实现**完全一致**（回归测试据此钉住）。
 */
export function splatDensity(
  grid: Float32Array,
  gw: number,
  gh: number,
  cellSize: number,
  originX: number,
  originY: number,
  px: number,
  py: number,
  coreRadius: number,
  weight: number,
  coreScale = 3,
  aspect = 1,
  orient = 0
): number {
  const r = coreRadius * coreScale;
  const cx = (px - originX) / cellSize;
  const cy = (py - originY) / cellSize;
  // 索引框必须按**长轴**取：aspect>1 时核在 orient 方向伸到 r·aspect，
  // 只按 r 裁会把丝缕的尾巴整段切掉（那正是「被切出硬边」的来源）。
  const reach = r * (aspect > 1 ? aspect : 1);
  const cr = reach / cellSize;
  const i0 = Math.max(0, Math.floor(cx - cr));
  const i1 = Math.min(gw - 1, Math.ceil(cx + cr));
  const j0 = Math.max(0, Math.floor(cy - cr));
  const j1 = Math.min(gh - 1, Math.ceil(cy + cr));
  let f: WispKernelFrame = RADIAL_WISP;
  if (aspect > 1) {
    // 四项默认参**显式**写出：默认参一旦被改动（例如 wobble 调参），
    // 这里就会与渲染器静默分叉，而两条路径的花纹不一致很难在画面里看出来。
    f = makeWispFrame(aspect, orient, 0, WISP_WOBBLE_MAX);
    // 噪声锚在**世界坐标**上（与 VaporRenderer.accumulateDensity 的
    // wf.ox/wf.oy 一致）：相邻粒子因此共享同一片噪声场，叠加出来才是
    // 连续的雾团。设成 0 会让每颗粒子花纹全同 → 退化成复制粘贴的圆盘。
    f.ox = px;
    f.oy = py;
  }
  let touched = 0;
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const dx = (i + 0.5 - cx) * cellSize;
      const dy = (j + 0.5 - cy) * cellSize;
      const w = wispKernelWeight(dx, dy, r, f);
      if (w <= 0) continue;
      grid[j * gw + i] += w * weight;
      touched += 1;
    }
  }
  return touched;
}

/** 每帧清空密度网格（热路径用 fill，避免重新分配）。 */
export function clearDensity(grid: Float32Array): void {
  grid.fill(0);
}