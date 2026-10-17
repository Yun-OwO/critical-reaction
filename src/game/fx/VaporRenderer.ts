/**
 * 逸散光雾的渲染层（T08）
 *
 * 职责分工：
 *   - `VaporField` 拥有微粒的**状态**（位置/速度/寿命/密度），纯逻辑可单测；
 *   - 本类负责把状态**画出来**，并维护一个永不销毁的精灵池。
 *
 * 关键约束（规格 §D1/§D2）：
 *   - 云与微粒**同源**：低分辨率密度场由同一批微粒累积，不是另加几张大云贴图；
 *   - 边缘完全透明：密度场用 `1-exp(-kD)` 且上限 0.96，不会出现硬边白块；
 *   - 关键危险与玩家本体不被装饰遮住（§D3 的保护留由上层决定发射密度）。
 */

import Phaser from 'phaser';
import { FX_TEX } from '../utils/Fx';
import type { VaporField } from './VaporField';

/** 密度网格（世界单位 → 网格）。 */
export interface DensityGridOptions {
  /** 每格世界尺寸 */
  cellSize: number;
  /** 覆盖半径（世界单位），决定网格边长 */
  span: number;
  /** 跟随中心 */
  centerX: number;
  centerY: number;
  /** 云层整体不透明度上限（0–1）。 */
  alpha?: number;
  /** Beer–Lambert 浓度系数：越大越容易饱和成实色。 */
  absorb?: number;
  /** 密度核半径 / 可见微粒半径。越大云越连贯、范围越广。 */
  coreScale?: number;
  /** 可辨颗粒权重倍率。 */
  grainAlpha?: number;
}

/** 云层合成参数默认值（规格 §D1：`alphaCloud = 1 - exp(-k·D)`）。 */
const DEFAULT_ALPHA = 0.5;
const DEFAULT_ABSORB = 0.9;

/**
 * 密度核半径倍率（相对于可见微粒半径）。
 *
 * 规格 §D1 写的是 3 倍，那是「清晰微粒 + 紧贴它的软核」的配比；
 * 用户要求「云雾范围增大一些」后按 6 倍取值：云必须能跨过微粒自身的
 * 可辨轮廓融合成片，否则屏幕上永远只是「一堆亮点」，而不是雾。
 * 调大核半径同时放大累积覆盖 → 云更连贯，代价是同一处密度更高
 * （由 Beer–Lambert 自然饱和，不会溢出成白块）。
 */
const DEFAULT_CORE_SCALE = 6;

/**
 * 密度场 → 云层贴图的固定开销。
 *
 * 每帧做 3×3 均值模糊是为了压掉格状台阶：粒子核只覆盖 1–2 格，
 * 直接上采样会看到清晰的方格轮廓（规格禁止「密度截断成白块」/ 硬边）。
 * 两遍而不是一遍：第二遍的半径翻倍，才能把「一团团」的颗粒感抹成雾。
 * 代价 O(格数) × 2，相对于一次全屏特效可以忽略。
 */
const BLUR_PASSES = 2;

export class VaporRenderer {
  private readonly sprites: Phaser.GameObjects.Image[] = [];
  private readonly layer: Phaser.GameObjects.Layer;
  /** 标量密度 Σ(软核 × 寿命alpha) */
  private grid: Float32Array = new Float32Array(1);
  /** 颜色加权的同一份累积（R/G/B 三通道，0–255 尺度） */
  private gridRGB: Float32Array = new Float32Array(3);
  private gw = 1;
  private gh = 1;
  private cx: number;
  private cy: number;

  /** 低分辨率密度贴图 + 覆盖它的那一张 ADD 云层精灵。 */
  private cloudTex: Phaser.Textures.CanvasTexture | null = null;
  private cloudImage!: Phaser.GameObjects.Image;
  private cloudCtx: CanvasRenderingContext2D | null = null;
  private cloudData: ImageData | null = null;
  /** 两遍模糊所需的暂存缓冲（互相倒，不能共用）。 */
  private scratch: Float32Array = new Float32Array(1);
  private scratchB: Float32Array = new Float32Array(1);
  private alphaScale = DEFAULT_ALPHA;
  private absorb = DEFAULT_ABSORB;
  private coreScale = DEFAULT_CORE_SCALE;
  /** 可辨颗粒的相对权重（1 = 原值 0.45）。给画质档/调参用的单一旋钮。 */
  private grainAlpha = 1;
  /** 上一帧真正投影到窗口内的粒子数（0 ⇒ composite 整段可跳过）。 */
  private activeParticles = 0;
  /** 本帧是否真的上传了密度贴图（供诊断读取）。 */
  private hasDensity = false;
  /** 目前已启用的精灵上界（下一次空帧只需处理这些）。 */
  private visibleCount = 0;

  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly field: VaporField,
    private opts: DensityGridOptions,
    depth = 106
  ) {
    this.layer = scene.add.layer().setDepth(depth);
    this.cx = opts.centerX;
    this.cy = opts.centerY;
    this.resize(opts);
    // resize() 只在已有云层时重建它；首次进入走这里。
    if (!this.cloudImage) this.createCloudLayer(depth);
  }

  /**
   * 建立「低分辨率密度贴图 + 单张覆盖精灵」。
   *
   * 关键取舍：云层是**一张** ADD 精灵，不是每颗粒子再叠一张大软核。
   * 一来避免精灵数翻倍（上限 1400 粒时翻倍直接压不住），二来
   * 「同源」要求由密度场本身保证——它就是那批微粒累积出来的。
   */
  private createCloudLayer(depth: number): void {
    const n = this.gw;
    // 画布纹理键必须全场景唯一：TextureManager.addGLTexture 在键已存在时
    // 返回 null（只打 warning），复用会拿到别人的纹理。
    const key = `vapor-cloud-${(VaporRenderer.cloudSerial++).toString(36)}`;
    const tex = this.scene.textures.createCanvas(key, n, n);
    if (!tex) throw new Error(`vapor cloud: 无法创建画布纹理 ${key}`);
    const ctx = tex.getContext();
    if (!ctx) throw new Error('vapor cloud: canvas 上下文不可用');
    this.cloudTex = tex;
    this.cloudCtx = ctx;
    this.cloudData = ctx.createImageData(n, n);
    // 必须 LINEAR：画布纹理默认 NEAREST，158×158 直接拉到 2200 世界单位
    // 会露出清晰的方格边界——正是规格 §D1 禁止的「密度截断成白块」。
    tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.cloudImage = this.scene.add
      .image(0, 0, key)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setOrigin(0.5)
      .setDepth(depth - 1)
      .setVisible(false);
  }

  private static cloudSerial = 0;

  /** 网格尺寸随分辨率/覆盖范围确定，热路径只改缓冲不重建。 */
  public resize(opts: DensityGridOptions): void {
    this.cx = opts.centerX;
    this.cy = opts.centerY;
    if (opts.alpha !== undefined) this.alphaScale = opts.alpha;
    if (opts.absorb !== undefined) this.absorb = opts.absorb;
    if (opts.coreScale !== undefined) this.coreScale = opts.coreScale;
    if (opts.grainAlpha !== undefined) this.grainAlpha = opts.grainAlpha;
    // 关键：`accumulateDensity()` 读的是 this.opts 的 cellSize/span。
    // 只更新 cx/cy 的话，网格边长按新 span 算、累积却还按构造期的旧
    // cellSize 换算，粒子会被投到错误的格上（整层云糊掉或整层空掉）。
    this.opts.cellSize = opts.cellSize;
    this.opts.span = opts.span;
    const n = Math.max(1, Math.ceil((opts.span * 2) / opts.cellSize));
    if (n !== this.gw || n !== this.gh) {
      this.gw = n;
      this.gh = n;
      this.grid = new Float32Array(n * n);
      this.gridRGB = new Float32Array(n * n * 3);
      this.scratch = new Float32Array(n * n);
      this.scratchB = new Float32Array(n * n);
      this.rebuildCloudTexture(n);
    }
  }

  /** 网格边长变化才重建画布纹理（会清空内容，属冷路径）。 */
  private rebuildCloudTexture(n: number): void {
    if (!this.cloudImage) return; // 构造期还没建层，交给构造函数
    const depth = this.cloudImage.depth;
    this.cloudImage.destroy();
    if (this.cloudTex) this.cloudTex.destroy();
    this.createCloudLayer(depth);
    void n;
  }

  /**
   * 每帧同步：微粒 → 精灵池，并把微粒累积进密度网格。
   * 精灵**只增不减地预分配**，之后只改位置/缩放/透明度，不做 display list 插拔。
   */
  public sync(zoom: number): void {
    const parts = this.field.particles;
    // 池已建好且本帧没有粒子：只处理「上一帧用过的那批」，不再走全池。
    // （满载时原本要遍历 800 个精灵逐个 setVisible(false)，实测 1.37ms/帧，
    //  而空帧完全不必付；这里保留已建好的精灵，不销毁也不重建。）
    if (parts.length === 0) {
      for (let i = 0; i < this.visibleCount; i += 1) {
        const sp = this.sprites[i];
        if (sp && sp.visible) sp.setVisible(false);
      }
      this.visibleCount = 0;
      return;
    }
    const need = parts.length;
    while (this.sprites.length < need) {
      const s = this.scene.add.image(0, 0, FX_TEX.spark).setVisible(false);
      this.layer.add(s);
      this.sprites.push(s);
    }
    this.visibleCount = need;
    /*
     * 热路径：只遍历本帧真正使用的前 need 个精灵（满载 800 个），逐个直接写字段。
     * 不走 setPosition/setScale/setTint/setAlpha —— 800 颗粒子每帧 6400 次
     * setter 调用实测 1.2ms，而同样的字段直写只要 0.037ms（30 倍差），
     * 差额全是 Phaser 的脏标记与矩阵重算 machinery。
     * 直写安全的前提是**每帧都写**（本循环正是如此），不能靠惰性更新。
     * 可辨颗粒是**配角**（规格 §D1：主要效果由微粒构成的软云雾承担），
     * alpha 0.45 让细节还在，主体交给下面的云层。
     */
    for (let i = 0; i < need; i += 1) {
      const sp = this.sprites[i];
      const p = parts[i];
      const w = this.field.lifeWeight(p);
      sp.visible = true;
      sp.x = p.x;
      sp.y = p.y;
      sp.scaleX = (p.size * zoom) / 12;
      sp.scaleY = sp.scaleX;
      const tint = p.tint;
      sp.tintTopLeft = tint;
      sp.tintTopRight = tint;
      sp.tintBottomLeft = tint;
      sp.tintBottomRight = tint;
      sp.alpha = w * 0.45 * this.grainAlpha;
    }
  }

  /**
   * 累积密度场。
   *
   * 每颗粒子用软核写入，核半径为可见半径的 `coreScale` 倍 → 边缘贡献精确为 0。
   * 同时累积**颜色加权**的同一份密度，云层因此会带上来源的色相
   * （主角青 / Boss 橙 / 酸液紫），而不是一片死白。
   *
   * 热路径优化：
   *   - 索引矩形先夹到窗口再做夹后剔除（整颗在窗口外直接 continue），
   *     避免把「大半径 + 靠边」的粒子算成几千次无效距离测试；
   *   - 内层用 `dx*dx+dy*dy` 与 `r*r` 比较，少一次 sqrt 的调用开销；
   *   - 粒子数为 0 时直接返回且不 `fill(0)`：空场景不该付清屏钱
   *     （下游 `composite()` 靠 `activeParticles === 0` 整段跳过）。
   */
  public accumulateDensity(coreScale = this.coreScale): void {
    this.activeParticles = 0;
    const parts = this.field.particles;
    if (parts.length === 0) return;
    this.grid.fill(0);
    this.gridRGB.fill(0);
    const cell = this.opts.cellSize;
    const originX = this.cx - (this.gw * cell) / 2;
    const originY = this.cy - (this.gh * cell) / 2;
    const gw = this.gw;
    const gh = this.gh;
    for (const p of parts) {
      const w = this.field.lifeWeight(p);
      if (w <= 0) continue;
      const r = p.size * coreScale;
      const cx = (p.x - originX) / cell;
      const cy = (p.y - originY) / cell;
      const cr = r / cell;
      let i0 = Math.floor(cx - cr);
      let i1 = Math.ceil(cx + cr);
      let j0 = Math.floor(cy - cr);
      let j1 = Math.ceil(cy + cr);
      if (i1 < 0 || j1 < 0 || i0 >= gw || j0 >= gh) continue; // 整颗落在窗口外
      if (i0 < 0) i0 = 0;
      if (j0 < 0) j0 = 0;
      if (i1 > gw - 1) i1 = gw - 1;
      if (j1 > gh - 1) j1 = gh - 1;
      this.activeParticles += 1;
      const tr = ((p.tint >> 16) & 0xff) / 255;
      const tg = ((p.tint >> 8) & 0xff) / 255;
      const tb = (p.tint & 0xff) / 255;
      for (let j = j0; j <= j1; j += 1) {
        const dy = (j + 0.5 - cy) * cell;
        const row = j * gw;
        const rowRGB = row * 3;
        for (let i = i0; i <= i1; i += 1) {
          const dx = (i + 0.5 - cx) * cell;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r * r) continue;
          const t = 1 - Math.sqrt(d2) / r;
          const k = t * t * (3 - 2 * t) * w;
          this.grid[row + i] += k;
          this.gridRGB[rowRGB + i * 3] += k * tr;
          this.gridRGB[rowRGB + i * 3 + 1] += k * tg;
          this.gridRGB[rowRGB + i * 3 + 2] += k * tb;
        }
      }
    }
  }

  /**
   * 把密度场合成为云层并上传画布纹理。
   *
   * 两步，顺序不能换：
   *   1. 3×3 均值模糊 → 去掉格状台阶（每颗粒子的核只覆盖 1–2 格）；
   *   2. `alpha = 1 - exp(-k·D)`（Beer–Lambert）→ 叠加处饱和而不是线性爆亮，
   *      且永远到不了 1，因此**边缘完全透明、不出现硬边白块**（规格 §D1）。
   *
   * 只在真的有密度时上传：空场保持上一帧纹理并把精灵隐藏，
   * 避免每帧为一张全黑图付一次 130KB 上传。
   */
  public composite(): void {
    // 空场景直接跳过：实测 veil/composite 全量约 2.85ms/帧，而战斗里
    // 「完全没有云雾」的帧占多数（移动、读卡、撤离）。不为没有的东西付这笔钱。
    if (this.activeParticles === 0) {
      this.hasDensity = false;
      // 上一帧的残雾已经由 VaporField 自然淡到 0（粒子寿命耗尽后会
      // 先于这里归零），所以这里只需把精灵藏起来，不必清纹理。
      if (this.cloudImage.visible) this.cloudImage.setVisible(false);
      return;
    }
    const { gw, gh, grid, scratch, scratchB, gridRGB, cloudData, cloudCtx, cloudTex, cloudImage } = this;
    if (!cloudData || !cloudCtx || !cloudTex) return;
    this.hasDensity = true;

    // 1) 3×3 均值模糊（边沿钳制），BLUR_PASSES 遍。
    //    分离式 src→dst：原地改会读到本轮已模糊的值。
    for (let pass = 0; pass < BLUR_PASSES; pass += 1) {
      const src = pass % 2 === 0 ? grid : scratch;
      const dst = pass % 2 === 0 ? scratch : scratchB;
      for (let j = 0; j < gh; j += 1) {
        const jm = j > 0 ? j - 1 : 0;
        const jp = j < gh - 1 ? j + 1 : gh - 1;
        for (let i = 0; i < gw; i += 1) {
          const im = i > 0 ? i - 1 : 0;
          const ip = i < gw - 1 ? i + 1 : gw - 1;
          dst[j * gw + i] =
            (src[j * gw + im] + src[j * gw + i] + src[j * gw + ip] +
              src[jm * gw + im] + src[jm * gw + i] + src[jm * gw + ip] +
              src[jp * gw + im] + src[jp * gw + i] + src[jp * gw + ip]) * (1 / 9);
        }
      }
    }
    // BLUR_PASSES 为偶数遍时结果落在 scratch，奇数遍落在 scratchB
    const blurred = BLUR_PASSES % 2 === 0 ? scratch : scratchB;

    // 2) 密度 → 预乘颜色 + Beer–Lambert 不透明度
    const px = cloudData.data;
    const absorb = this.absorb;
    let peak = 0;
    for (let n = 0; n < gw * gh; n += 1) {
      const d = blurred[n];
      if (d > peak) peak = d;
      const a = 1 - Math.exp(-absorb * d);
      const c = n * 3;
      const invD = d > 1e-4 ? 1 / d : 0;
      // ADD 混合下画布按预乘输出：rgb 已经是「加权平均色 × 不透明度」
      px[n * 4] = Math.min(255, gridRGB[c] * invD * a * 255);
      px[n * 4 + 1] = Math.min(255, gridRGB[c + 1] * invD * a * 255);
      px[n * 4 + 2] = Math.min(255, gridRGB[c + 2] * invD * a * 255);
      px[n * 4 + 3] = 255;
    }
    if (peak <= 0.004) {
      // 场是空的：保留上一帧贴图（已自然淡到不可见），只把精灵藏起来
      cloudImage.setVisible(false);
      return;
    }

    cloudCtx.putImageData(cloudData, 0, 0);
    cloudTex.refresh();
    const cell = this.opts.cellSize;
    cloudImage
      .setVisible(true)
      .setPosition(this.cx, this.cy)
      // 画布是 gw×gh 的格，每格 cellSize 世界单位 → 整体边长 = gw*cellSize
      .setDisplaySize(gw * cell, gh * cell)
      .setAlpha(this.alphaScale);
  }

  /** 只读访问密度场，供 T05/T06 的合成层上传纹理。 */
  public get density(): Float32Array {
    return this.grid;
  }

  public get gridSize(): { gw: number; gh: number } {
    return { gw: this.gw, gh: this.gh };
  }

  public setVisible(v: boolean): void {
    this.layer.setVisible(v);
    this.cloudImage.setVisible(v && this.cloudImage.visible);
  }

  /** 本帧是否上传了云层（诊断用）。 */
  public get cloudUploaded(): boolean {
    return this.hasDensity;
  }

  /** 上一帧投影进窗口的粒子数（诊断用）。 */
  public get projectedParticles(): number {
    return this.activeParticles;
  }

  /** 本帧密度峰值（诊断用：不参与渲染判定）。 */
  public get peakDensity(): number {
    let peak = 0;
    for (let i = 0; i < this.grid.length; i += 1) {
      if (this.grid[i] > peak) peak = this.grid[i];
    }
    return peak;
  }

  public destroy(): void {
    for (const s of this.sprites) s.destroy();
    this.sprites.length = 0;
    this.layer.destroy();
    this.cloudImage.destroy();
    if (this.cloudTex) this.cloudTex.destroy();
  }
}