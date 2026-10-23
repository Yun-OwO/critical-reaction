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
 *   - 云层是 **NORMAL 半透明遮挡体**（不是 ADD 发光片）：ADD 只能加亮、
 *     **没有遮蔽能力**，密度再高也只是一团更白的圆斑 —— 那是「太亮」的根因。
 *     NORMAL 下 alpha 才是真正起作用的通道，雾因此能「挡住」背景；
 *   - 整层深度 `VAPOR_FOG_DEPTH`（96）压在实体层（≥100）之下：遮挡体能挡
 *     地面，但永远挡不住角色 —— 玩家可读性不可妥协；
 *   - 密度核**非径向**（`VaporField.wispKernelWeight`：旋转 + 拉伸 + 世界坐标
 *     噪声调制），叠加出来是连续丝缕而不是一堆圆盘 —— 那是「太圆」的根因；
 *   - 关键危险与玩家本体不被装饰遮住（§D3 的保护留由上层决定发射密度）。
 */

import Phaser from 'phaser';
import { FOG_CLUSTER_PX, fogClusterFor } from './fogClusters';
import {
  makeWispFrame,
  wispKernelWeight,
  WISP_WOBBLE_MAX,
  type VaporField,
  type WispKernelFrame
} from './VaporField';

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
 * 生产用的 Beer–Lambert 吸收系数（真机标定，2026-10 真机 Adreno 650）。
 *
 * 导出成常量，是为了让测试引用**同一份真值**去跑真实的
 * `accumulateDensity() → composite()`，而不是把数字抄进测试里变成两份、
 * 慢慢漂成两套（上一轮「雾看不见」的根因就是两处数字各自漂走）。
 */
export const VAPOR_ABSORB = 0.32;

/**
 * 生产用的密度核半径倍率（真机标定）。
 *
 * 3.4 → 4.0：核覆盖半径略放大，让单颗丝缕在 24px 格里铺到 1–3 格，
 * 密度场不再只靠少数格子承载。
 */
export const VAPOR_CORE_SCALE = 4.0;

/**
 * 颗粒贴图的放大系数（相对 `p.size`）。
 *
 * 用户 m03170：「雾气粒子可以做的比现在粗糙很多，甚至单粒子 > 2px 程度」。
 * 1.7 让 GM 档（size 9–26）的显示尺寸落在 15–44 px —— 颗粒本身就是一块
 * 有轮廓的雾，而不是一堆需要叠起来才看得见的小点。
 */
const FOG_GRAIN_SPREAD = 1.7;

/**
 * 密度核半径倍率（相对于可见微粒半径）。
 *
 * 规格 §D1 写的是 3 倍，那是「清晰微粒 + 紧贴它的软核」的配比；
 * 用户要求「云雾范围增大一些」后曾取到 6 倍。**现在回调到 4.6**：
 * 核的**形状**交��新核负责（各向异性 + 噪声调制），就不再需要靠加大核
 * 半径来伪造连贯性了。6 倍时单个 GM 核半径 60–132 世界单位、跨 3–7 个
 * 18px 格，任何噪声起伏都填不满它 —— 结果仍然是一个大圆盘；
 * 4.6 倍（41–120 单位）配 1.5–2.6 倍拉伸，尺度正好落在噪声能雕刻的范围内。
 */
const DEFAULT_CORE_SCALE = 4.6;

/**
 * 密度场 → 云层贴图的固定开销。
 *
 * 每帧做 3×3 均值模糊是为了压掉格状台阶：粒子核只覆盖 1–2 格，
 * 直接上采样会看到清晰的方格轮廓（规格禁止「密度截断成白块」/ 硬边）。
 * 两遍而不是一遍：第二遍的半径翻倍，才能把「一团团」的颗粒感抹成雾。
 * 代价 O(格数) × 2，相对于一次全屏特效可以忽略。
 */
const BLUR_PASSES = 2;

/**
 * 云雾层的绘制深度。
 *
 * ## 为什么必须低于 100
 *
 * 雾从 ADD 发光改成 NORMAL 遮挡体之后，它就真的能「挡住」东西了 —— 于是
 * 深度不再是无关紧要的事。事实（本仓库）：
 *   - 实体（玩家 / 敌人 / 武器容器）: `depthFromXZ(y, 100+)`，
 *     即 `round(y·0.01) + layer`，玩家 y≈1600 时 depth≈116；
 *   - 玩家外发光 97 / 98，屏幕级叠加 98 / 99；
 *   - 地面与地面贴花: 0 ~ 13，AO 层 −1。
 * 旧值 104–105 恰好**骑在实体上**：玩家走到地图下部（y>500，depth>105）时
 * 就会把角色糊掉。玩家可读性不可妥协，所以整层下沉到 96：
 *   - 仍高于全部地面与贴花（≤13）→ 雾**遮得住地面**，这是遮挡体的意义；
 *   - 低于玩家本体与外发光（97/98）、屏幕级叠加（98/99）→ 玩家与调色层
 *     永远压在雾之上。
 *
 * 诚实标注：**敌人**的光晕层（aura 90 / glow 89 / innerHalo 88 / outerHalo 87，
 * 见 GameScene 里 `applyDepthLayer(enemy.*, …)`）在 96 **之下**，也就是会被雾
 * 盖住一部分。这是本层下沉时保留的历史分层，本轮不改动数值——只把注释
 * 改成与事实一致，别再声称「低于全部实体/辉光」。
 */
export const VAPOR_FOG_DEPTH = 96;

/**
 * 雾体颜色（NORMAL 混合下的 straight RGB）。
 *
 * ## 现在是「亮色光雾」，因为全屏 bloom 链已被移除
 *
 * 用户 m03170 定了新方向：体积雾/体积光**改成亮色**，并且**只做预烘焙** ——
 * 运行时的全屏 bloom（threshold / blur / blend 整条链）去掉，辉光一律由烘焙
 * 贴图承担。依据是真机 120Hz 实测：bloom 是全场景最大单项成本（关掉它
 * 40.5Hz → 52.5Hz，p90 24.8ms → 16.6ms），且是周期性长帧的主因。
 *
 * 于是历史上的两个约束一起作废：
 *   - 「雾色 luma 必须低于 bloom 阈值 0.4」—— 没有 bloom 了，无需再躲；
 *   - 「压暗退出阈值」（0x29/0x2d/0x30，luma 0.174）—— 那是旧路线的产物，
 *     代价是雾与网格背景的对比度只剩 −0.004，在网格上几乎看不见。
 *
 * 取值 `0xc9/0xd8/0xe6`（201/216/230）：
 *   0.2126·201/255 + 0.7152·216/255 + 0.0722·230/255 = 0.8423
 *
 * 偏蓝的冷白，介于真雾的反散射灰白与实验室冷光之间：足够亮，能在网格
 * （luma 0.185）上读作「光」，又保留 B>G>R 的冷色相，不会读成暖白的烟。
 *
 * ## 混合与不透明度的分工
 *
 * `mixFogTint` 仍然只借**色相**不借亮度，因此整层雾的亮度**恒定**为
 * FOG_LUMA：密度只改变**不透明度**，不改变颜色 —— 稀处是薄薄一层亮雾，
 * 密处是更实的亮雾，不会出现「越密越白到发光」的旧病。
 */
const FOG_R = 0xc9; // 201
const FOG_G = 0xd8; // 216
const FOG_B = 0xe6; // 230

/** 雾色常量自身的 luma（0–1）。混合来源色相时用它把亮度钉住。 */
const FOG_LUMA = (0.2126 * FOG_R + 0.7152 * FOG_G + 0.0722 * FOG_B) / 255;

/**
 * 来源色相在雾色里的占比。
 *
 * 保留一点来源色（主角青 / Boss 橙 / 酸液紫）是规格 §D1 的要求，
 * 但在 NORMAL 下不能给足：满分的饱和青会被读成「这里在发光」。
 * 0.3 只留下足以辨认倾向的色偏。
 */
const FOG_TINT_MIX = 0.3;

/**
 * 把来源色（0–255）归一到雾色亮度后，再按 `FOG_TINT_MIX` 混进雾色。
 *
 * ## 为什么不能只压暗 FOG_R/G/B
 *
 * `composite()` 的 straight-alpha 语义下，雾格 rgb 是
 * `雾色 + (来源色 − 雾色)·0.3`，luma 因此是
 * `0.7·雾luma + 0.3·来源luma`。来源色并不统一：MIST_TINTS 族
 * luma 0.55–0.65，Boss 橙 `0xff8a4c` 0.66、主角青 `0x67e8f9` 0.83、
 * 酸液紫更低。只按固定比例混、不做亮度归一时，**同一层雾会因为来源不同
 * 而亮暗不一**：亮青的雾比暗紫的雾亮一大截，读法就从「雾」变成「发光」。
 *
 * 所以这里只借**色相**、不借亮度：先把来源色按比例缩到雾色 luma
 * （`k = FOG_LUMA·255 / 来源luma`），混合结果的 luma 就恒等于 `FOG_LUMA`，
 * 与来源色多亮无关。色偏（r/g/b 的相对比例）完全保留 —— 这正好实现用户要的
 * 「毒雾等特效改成雾气粒子」：绿染的雾是亮绿的雾，而不是一块绿光。
 *
 * 极端饱和色（如纯蓝 `0x0000ff`）缩放后单通道会超过 255，先夹再混；
 * 夹取只会让结果更暗，不会让某个通道单独冲出去。
 */
function mixFogTint(sr: number, sg: number, sb: number): [number, number, number] {
  const l = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb; // 0–255 尺度
  const k = l > 1e-3 ? (FOG_LUMA * 255) / l : 0;
  const r = Math.min(255, sr * k);
  const g = Math.min(255, sg * k);
  const b = Math.min(255, sb * k);
  return [
    FOG_R + (r - FOG_R) * FOG_TINT_MIX,
    FOG_G + (g - FOG_G) * FOG_TINT_MIX,
    FOG_B + (b - FOG_B) * FOG_TINT_MIX
  ];
}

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

  /** 低分辨率密度贴图 + 覆盖它的那一张 NORMAL 雾层精灵。 */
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
  /**
   * 每颗粒子复用同一个非径向核参数帧。
   *
   * 复用而非每帧新建：`accumulateDensity` 每帧要处理几百颗粒子，
   * 新建几百个 8 字段对象会在 young-gen 上制造不必要的 GC 压力，
   * 而这个对象在热路径里是**只读**的（每颗粒子写一遍再内层用完）。
   */
  private readonly wisp: WispKernelFrame = makeWispFrame(1, 0, 0, 0);
  /** 可辨颗粒的相对权重（1 = 原值 0.26）。给画质档/调参用的单一旋钮。 */
  private grainAlpha = 1;
  /** 上一帧真正投影到窗口内的粒子数（0 ⇒ composite 整段可跳过）。 */
  private activeParticles = 0;
  /** 本帧是否真的上传了密度贴图（供诊断读取）。 */
  private hasDensity = false;
  /** 目前已启用的精灵上界（下一次空帧只需处理这些）。 */
  private visibleCount = 0;

  /**
   * 云层精灵的**固定**基准深度（构造时定死，重建时复用）。
   *
   * 它必须与网格边长无关：`rebuildCloudTexture()` 会反复重建这张精灵，
   * 深度若写成 `当前深度 - 1` 就会每次 −1 —— punchZoom 把 zoom 连续补间
   * （1.014–1.07）时 worldView 尺寸一路变，`n` 每变一次重建一次，
   * 实测一次 punch 扫过约 8 个 n 值、约 13 次 punch 后云层就沉到
   * 地面贴花（≤13）之下，整层雾**永久消失**。
   */
  private readonly cloudImageDepth: number;

  public constructor(
    private readonly scene: Phaser.Scene,
    private readonly field: VaporField,
    private opts: DensityGridOptions,
    depth = VAPOR_FOG_DEPTH
  ) {
    // 云层精灵压在其 Layer 之下一层（构造参数是 Layer 的深度）。
    // 必须在 resize() 之前定死：resize 可能触发重建。
    this.cloudImageDepth = depth - 1;
    this.layer = scene.add.layer().setDepth(depth);
    this.cx = opts.centerX;
    this.cy = opts.centerY;
    this.resize(opts);
    // resize() 只在已有云层时重建它；首次进入走这里。
    if (!this.cloudImage) this.createCloudLayer();
  }

  /**
   * 建立「低分辨率密度贴图 + 单张覆盖精灵」。
   *
   * 关键取舍：云层是**一张**精灵，不是每颗粒子再叠一张大软核。
   * 一来避免精灵数翻倍（上限 1400 粒时翻倍直接压不住），二来
   * 「同源」要求由密度场本身保证——它就是那批微粒累积出来的。
   *
   * 深度改为读构造期定死的 `this.cloudImageDepth`，不再接受参数：
   * 重建时要把同一个数再写一遍，相对写法会逐次下移（见 `rebuildCloudTexture`）。
   *
   * 混合模式从 ADD 改为 **NORMAL**：这是「太亮」的根因修复。
   * ADD 只能把屏幕变亮，**没有遮蔽能力** —— 密度再高也只是更白，
   * 于是用户看到的是「一团发亮的圆斑」而不是雾。真雾是**挡住**背景的：
   * 半透明的灰白覆盖层。改成 NORMAL 后 alpha 通道才真正起作用。
   */
  private createCloudLayer(): void {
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
    // 必须 LINEAR：画布纹理默认 NEAREST，118×118 直接拉到 2100 世界单位
    // 会露出清晰的方格边界——正是规格 §D1 禁止的「密度截断成白块」。
    tex.setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.cloudImage = this.scene.add
      .image(0, 0, key)
      .setBlendMode(Phaser.BlendModes.NORMAL)
      .setOrigin(0.5)
      .setDepth(this.cloudImageDepth)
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
    this.cloudImage.destroy();
    if (this.cloudTex) this.cloudTex.destroy();
    // 深度取**构造期定死的基准值**，而不是当前精灵的深度：
    // 旧写法 `const depth = this.cloudImage.depth; createCloudLayer(depth)`
    // 里 createCloudLayer 又做了 `depth - 1` —— 每重建一次云层就下沉 1，
    // 且永不恢复（punchZoom 连续补间 zoom 会反复换网格边长触发重建，
    // 十几次之后雾就沉到地面贴花之下，整层消失）。
    this.createCloudLayer();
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
      // 每颗粒子是一张**多团合并**的簇纹理（见 fogClusters.ts）：一颗粒子
      // 自带 3–6 个小团 + 硬点，因此同样的观感只需约 1/3 的粒子数。
      // 池内序号决定变体，保证稳定映射（每帧换纹理会打断批处理）。
      const s = this.scene.add.image(0, 0, fogClusterFor(this.sprites.length)).setVisible(false);
      this.layer.add(s);
      this.sprites.push(s);
    }
    /*
     * 精灵池**只增不减**（见上方注释：不做 display list 插拔），
     * 所以粒子数回落时，多出来的那批精灵必须显式收回。
     *
     * 修复前的漏洞：只有「本帧粒子数为 0」的空帧分支会隐藏旧精灵，
     * 而粒子数从 174 掉到 108 这种**部分回落**没人管 —— 于是
     * sprites[108..173] 保持着 visible=true 和**冻结的旧坐标**，
     * 每帧照常提交渲染。真机实测：场里只有 108 颗粒子时，
     * 池里有 454 个可见精灵 ⇒ 346 个鬼影。
     *
     * 代价有两块：① 画面上多出一层不会动的旧雾点（用户看到的是
     * 「雾糊成一片死点」，且真正的流动雾被稀释）；② 每帧多提交
     * 346 个 quad 进 WebGL 批处理 —— 那是真机上「帧率与画质档无关」
     * 的一部分固定成本（批处理占 self time 10.9%、native 24.6%）。
     */
    for (let i = need; i < this.visibleCount; i += 1) {
      const sp = this.sprites[i];
      if (sp && sp.visible) sp.setVisible(false);
    }
    this.visibleCount = need;
    /*
     * 热路径：只遍历本帧真正使用的前 need 个精灵（满载 800 个），逐个直接写字段。
     * 不走 setPosition/setScale/setTint/setAlpha —— 800 颗粒子每帧 6400 次
     * setter 调用实测 1.2ms，而同样的字段直写只要 0.037ms（30 倍差），
     * 差额全是 Phaser 的脏标记与矩阵重算 machinery。
     * 直写安全的前提是**每帧都写**（本循环正是如此），不能靠惰性更新。
     * 可辨颗粒是**配角**（规格 §D1：主要效果由微粒构成的软云雾承担），
     * alpha 0.26 让细节还在，主体交给下面的云层。
     */
    for (let i = 0; i < need; i += 1) {
      const sp = this.sprites[i];
      const p = parts[i];
      const w = this.field.lifeWeight(p);
      sp.visible = true;
      sp.x = p.x;
      sp.y = p.y;
      // 簇纹理边长 64，但雾团只占贴图约 0.78 —— 除数取 64 再乘 1.7，使
      // 显示尺寸约为 `p.size × 1.7`：GM 档 size 9–26 ⇒ 屏幕 15–44 px，
      // 单颗粒子远超用户要求的「> 2px」，而且这不是靠叠数量堆出来的。
      sp.scaleX = (p.size * zoom * FOG_GRAIN_SPREAD) / FOG_CLUSTER_PX;
      sp.scaleY = sp.scaleX;
      // 静态旋转（按池序号）：同一张簇纹理在屏幕上不会朝同一个方向，
      // 又不需要每帧随机（每帧随机会让雾「抖动」而不是「流动」）。
      sp.rotation = (i % 7) * 0.897;
      // 颗粒也按同一套「雾色 + 少量来源色相」上色。直接用 p.tint 的话，
      // 0x67e8f9 这样的亮青在小尺寸点上会读成火星 —— 正是「太亮」的另一半。
      // 亮度归一与云层共用 `mixFogTint`：颗粒与云是同一层雾的两种表现，
      // 两处若用不同的亮度口径，颗粒会重新成为超阈亮核。
      //
      // 【实机观察项】颗粒亮度现在也随雾色降到 FOG_LUMA（0.174），低于 bloom
      // 阈值 0.4，因此在暗背景上可能显得偏淡。若实机发现「离散微粒」不可见，
      // **唯一指定的回补旋钮是 `grainAlpha`**（`src/game/visual/quality.ts` 的
      // `vaporGrainAlpha`，现 low/medium/high = 1.1 / 0.9 / 0.75，乘在下面
      // 那个 0.26 上）。**不许**改成提亮 tint —— 提亮会破坏「同一层雾只有
      // 一种亮度口径」这个不变量（见上方 FOG_LUMA 注释），让颗粒重新成为
      // bloom 超阈亮核，正是这一轮修掉的问题。
      const [mr, mg, mb] = mixFogTint((p.tint >> 16) & 0xff, (p.tint >> 8) & 0xff, p.tint & 0xff);
      const tint = ((mr & 0xff) << 16) | ((mg & 0xff) << 8) | (mb & 0xff);
      sp.tintTopLeft = tint;
      sp.tintTopRight = tint;
      sp.tintBottomLeft = tint;
      sp.tintBottomRight = tint;
      sp.alpha = w * 0.26 * this.grainAlpha;
    }
  }

  /**
   * 累积密度场。
   *
   * 每颗粒子用**非径向软核**写入（`wispKernelWeight`，见 VaporField），
   * 核半径为可见半径的 `coreScale` 倍 → 边缘贡献精确为 0。
   * 同时累积**颜色加权**的同一份密度，云层因此会带上来源的色相
   * （主角青 / Boss 橙 / 酸液紫），而不是一片死白。
   *
   * 热路径优化：
   *   - 索引矩形先夹到窗口再做夹后剔除（整颗在窗口外直接 continue），
   *     避免把「大半径 + 靠边」的粒子算成几千次无效距离测试；
   *   - 内层用 `dx*dx+dy*dy` 与 `r*r` 比较，少一次 sqrt 的调用开销；
   *   - **每颗粒子**（不是每格）算一次 `Math.atan2` / `Math.cos` / `Math.sin`，
   *     结果写进复用的 `this.wisp` 帧供内层只读取用；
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
    // 复用帧：内层只读它的字段，避免每格一次三角函数。
    const wf = this.wisp;
    for (const p of parts) {
      const w = this.field.lifeWeight(p);
      if (w <= 0) continue;
      const r = p.size * coreScale;
      const cx = (p.x - originX) / cell;
      const cy = (p.y - originY) / cell;
      /*
       * 长轴方向 = 运动方向。雾丝因此顺着流场躺下，叠加时首尾相接成
       * 连续的一层，而不是一堆各自为政的圆。速度过小时退回相位角
       * （atan2(0,0) 会让方向抖成高频噪声）。
       */
      const sp2 = p.vx * p.vx + p.vy * p.vy;
      const orient = sp2 > 1e-3 ? Math.atan2(p.vy, p.vx) : p.phase;
      const aspect = p.aspect > 1 ? p.aspect : 1;
      const invAspectSq = 1 / (aspect * aspect);
      wf.alongSq = invAspectSq;
      wf.ca = Math.cos(orient);
      wf.sa = Math.sin(orient);
      wf.wobble = WISP_WOBBLE_MAX;
      wf.phase = p.phase;
      wf.ox = p.x;
      wf.oy = p.y;
      // 索引框按**长轴**取（r·aspect），否则丝缕的尾巴会被裁成硬边。
      // 注意 cr 是**格**单位（用于夹 i0..i1），reach 是**世界**单位
      // （用于内层剔除）—— 两者差一个 cell，早期版本把它们当成同一个量，
      // 于是剔除半径只有真实长轴的 1/cell（cell=10 时 90% 的核被丢掉，
      // 雾重新退化成一堆小圆斑，正是用户说的「太圆」）。
      const reach = r * aspect;
      /*
       * 索引框取**旋转椭圆的轴对齐包围盒**，而不是以 reach 为边长的正方形。
       *
       * 椭圆半轴：沿 orient = r·aspect（长），横向 = r（短）。把半轴投影到
       * x/y 上再开方，得到紧贴的包围盒。若两边都取 r·aspect，当 orient≈0 时
       * 纵向会多出 aspect 倍的行 —— aspect=2 时评测数直接翻倍，而圆剔除
       * （下面 rd >= cr2）只削角，补不回来。这是本核最大的纯浪费。
       */
      const aLong = reach;
      const aShort = r;
      const xHalf = Math.sqrt(aLong * aLong * wf.ca * wf.ca + aShort * aShort * wf.sa * wf.sa);
      const yHalf = Math.sqrt(aLong * aLong * wf.sa * wf.sa + aShort * aShort * wf.ca * wf.ca);
      const cr2 = reach * reach; // 外接圆：保守剔除用，仍是正确上界
      let i0 = Math.floor(cx - xHalf / cell);
      let i1 = Math.ceil(cx + xHalf / cell);
      let j0 = Math.floor(cy - yHalf / cell);
      let j1 = Math.ceil(cy + yHalf / cell);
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
          // 内层快速剔除：椭圆必然含于半径 r·aspect 的圆内，用它先剔一层，
          // 避免把三角函数与噪声算在完全无关的格上。
          const rd = dx * dx + dy * dy;
          if (rd >= cr2) continue;
          const k = wispKernelWeight(dx, dy, r, wf) * w;
          if (k <= 0) continue;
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
   * ## 输出编码随混合模式一起改
   *
   * ADD 下画布按**预乘**输出（rgb = 平均色 × 不透明度，a 恒 255），
   * 因为加色混合根本不看 alpha。NORMAL 是 `SRC_ALPHA / ONE_MINUS_SRC_ALPHA`，
   * 必须写成 **straight alpha**：rgb = 雾色（与遮挡度无关的常量），
   * a = 遮挡度。写错的后果是雾在低密度处近乎全透、高密度处发灰，
   * 正好反过来 —— 所以这两处是一个整体，不能只改一边。
   * 这条语义**保持不变**：rgb 只由「来源色相的加权平均」决定，与
   * alpha 的数值无关；alpha 为 0 的格子恒为纯雾色常量（见下面的 d<=1e-4 分支）。
   * 但**亮度**不跟随来源色：来源色先归一到 `FOG_LUMA` 再混合（见 `mixFogTint`），
   * 否则亮来源（主角青 / Boss 橙）会把雾顶到 0.3 以上、重新成为超阈亮核。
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

    // 2) 密度 → straight-alpha 遮挡层
    const px = cloudData.data;
    const absorb = this.absorb;
    let peak = 0;
    for (let n = 0; n < gw * gh; n += 1) {
      const d = blurred[n];
      if (d > peak) peak = d;
      const c = n * 3;
      if (d <= 1e-4) {
        px[n * 4] = FOG_R;
        px[n * 4 + 1] = FOG_G;
        px[n * 4 + 2] = FOG_B;
        px[n * 4 + 3] = 0;
        continue;
      }
      const a = 1 - Math.exp(-absorb * d);
      /*
       * 雾色 + 少量来源色相：NORMAL 下不能给满额饱和色，否则读成彩光。
       *
       * 归一化的分母必须是**未被模糊的** `grid[n]` —— 它和分子 `gridRGB[c]`
       * 是同一组权重（Σ k·tr / Σ k）累出来的，只有同分母才等于「来源色的
       * 加权平均」。旧代码拿模糊后的 d 当分母，于是：
       *   ① 色偏被局部密度放大/压缩（blur 把密度压到 0.7 → 色偏放大 1.4 倍）；
       *   ② blur 溢出格（自身无粒子、只有邻域扩散来的密度）分子为 0，
       *      被读成「黑色来源」→ 颜色落到 0.7×雾色，雾团**外沿一圈暗边**。
       * 两者同源（分子分母权重不一致），统一到 `grid[n]` 即可，不必额外给
       * 3 个颜色通道再跑两遍模糊（118² 网格上多出 8 万次浮点运算/帧）。
       *
       * 溢出格退回纯雾色：没有粒子就没有来源色相，这同时让「rgb 与 alpha
       * 无关」的 straight-alpha 语义更干净（alpha 仍只由 d 决定）。
       */
      const raw = grid[n];
      const invRaw = raw > 1e-4 ? 1 / raw : 0;
      // 溢出格（无来源粒子）直接退回纯雾色；有来源时走 `mixFogTint`，
      // 亮度钉在 FOG_LUMA、色相跟随来源 —— 理由见该函数的注释。
      const [pr, pg, pb] =
        invRaw > 0
          ? mixFogTint(
              gridRGB[c] * invRaw * 255,
              gridRGB[c + 1] * invRaw * 255,
              gridRGB[c + 2] * invRaw * 255
            )
          : [FOG_R, FOG_G, FOG_B];
      px[n * 4] = pr;
      px[n * 4 + 1] = pg;
      px[n * 4 + 2] = pb;
      px[n * 4 + 3] = a * 255;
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