import Phaser from 'phaser';
import {
  aoToAlpha,
  bakeAoGrid,
  shouldOccludeEmissive,
  type AoProfile
} from './AoBaker';
import {
  LIGHT_PLANE,
  specularIntensity,
  specularWidth,
  resolveMaterial,
  type MaterialDef
} from './materialCatalog';

/**
 * 共享 AO 合成层（全局升级执行规格 T07 / §C3 / §E3）
 *
 * ## 为什么是「共享」而不是每个物体一个 filter
 *
 * 规格明确禁止「给每个 sprite 独立高成本 filter」。本作一屏有
 * 上千个精灵（敌人、弹体、地砖、微粒），逐物体 filter 会让
 * 每一帧的 draw call 与状态切换都按物体数线性增长。
 *
 * 这里的做法：把所有遮蔽（静态烘焙 + 动态接触）累积进**一张低分辨率网格**，
 * 上传成一张纹理，用**一张** MULTIPLY 精灵盖在地面上。
 * 一帧的开销 = 1 次纹理上传 + 1 个 draw call，与场上物体数无关。
 *
 * ## 两层，职责分开（曾经踩过的坑）
 *
 * 初版把「AO 遮蔽」和「材质高光带」塞进了同一个精灵：AO 每帧往
 * `cloudTex` 写 alpha，而 `setMaterial()` 又把精灵的纹理换成静态高光贴图——
 * 结果 AO 永远显示不出来（数据写进了没人画的纹理）。现在分成两个精灵：
 *
 *   - `aoSprite`   —— MULTIPLY，每帧上传遮蔽网格（本类的核心职责）；
 *   - `sheenSprite` —— ADD，按材质烘一次静态高光带（材质响应，不每帧重算）。
 *
 * ## 「灯芯不被 AO 压黑」是结构保证，不是逐像素判断
 *
 * AO 精灵固定画在 **depth = AO_DEPTH（0.5）**：
 *   - 地面网格 TileSprite 在 depth 0 → AO 压得到地面 ✓
 *   - 地面光池 / 一切 ADD 发光层在 depth ≥ 1 → AO 压不到灯芯 ✓
 *   - 实体在 layer 80+ → 接触阴影落在身下，但不会把主体压黑 ✓
 *
 * 发光核心在**绘制顺序上位于 AO 之上**，
 * 不依赖「运行时判断这个精灵是不是发光体」——那种判断迟早会漏。
 */

/** AO 层深度：地面(0)之上、地面光池(1)之下。见文件头说明。 */
export const AO_DEPTH = 0.5;
/** 高光带深度：与 AO 同层之上一点，发光层之下。 */
export const SHEEN_DEPTH = 0.6;

/** 遮蔽体：屏幕平面坐标 + 接触半径。 */
export interface Occluder {
  x: number;
  y: number;
  radius: number;
  strength: number;
  /** true 时不参与 AO（发光体）。 */
  emissive?: boolean;
}

export interface OcclusionComposerOptions {
  /** 网格边长（世界单位）。太大块、太小细。 */
  cellSize?: number;
  profile?: AoProfile;
  depth?: number;
  sheenDepth?: number;
}

const DEFAULT_CELL = 22;

export class OcclusionComposer {
  /** 当前帧窗口（跟随相机） */
  private originX = 0;
  private originY = 0;
  private gw = 1;
  private gh = 1;
  private cell: number;
  private grid = new Float32Array(1);

  /** 房间级静态烘焙（覆盖整个房间，不随相机移动） */
  private staticGrid = new Float32Array(0);
  private staticGw = 0;
  private staticGh = 0;
  private staticOriginX = 0;
  private staticOriginY = 0;
  private staticCell: number;

  private aoTex: Phaser.Textures.CanvasTexture | null = null;
  private aoCtx: CanvasRenderingContext2D | null = null;
  private aoData: ImageData | null = null;
  private readonly aoSprite: Phaser.GameObjects.Image;
  private readonly sheenSprite: Phaser.GameObjects.Image;
  private profile: AoProfile;
  private material: MaterialDef;
  private peak = 0;
  /** A/B 与画质档用的总开关：关闭时每帧都会把精灵藏起来（不是只藏一帧）。 */
  private enabled = true;
  private static serial = 0;

  public constructor(
    private readonly scene: Phaser.Scene,
    opts: OcclusionComposerOptions = {}
  ) {
    this.cell = opts.cellSize ?? DEFAULT_CELL;
    this.staticCell = this.cell;
    this.profile = opts.profile ?? { radius: 26, strength: 0.34, contactAlpha: 0.3 };
    this.material = resolveMaterial('floorMetal');

    this.aoSprite = this.scene.add
      .image(0, 0, '__AO_PENDING')
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setOrigin(0.5)
      .setDepth(opts.depth ?? AO_DEPTH)
      .setVisible(false);
    this.sheenSprite = this.scene.add
      .image(0, 0, '__SHEEN_PENDING')
      .setBlendMode(Phaser.BlendModes.ADD)
      .setOrigin(0.5)
      .setDepth(opts.sheenDepth ?? SHEEN_DEPTH)
      .setVisible(false);

    this.rebuildAoTexture(this.gw, this.gh);
    this.setMaterial('floorMetal');
  }

  /** AO 精灵（供 A/B 与诊断访问）。 */
  public get sprite(): Phaser.GameObjects.Image {
    return this.aoSprite;
  }

  /**
   * 按材质烘一张高光带纹理（共享合成，不逐 sprite 加 filter）。
   *
   * 宽度与强度直接来自 `specularWidth/specularIntensity`，
   * 因此切换材质参数确实会改变成像——这是 §C3 MUST「法线与粗糙度确实
   * 改变受光/高光响应」的落点，也留出了可对比的 A/B。
   *
   * 注意：这里**不碰** aoSprite 的纹理，两者各画各的。
   */
  public setMaterial(id: string): MaterialDef {
    this.material = resolveMaterial(id);
    const m = this.material;
    const w = 128;
    const h = 128;
    const key = `occlusion-sheen-${m.id}-${(OcclusionComposer.serial++).toString(36)}`;
    const canvas = this.scene.textures.createCanvas(key, w, h);
    const ctx = canvas?.getContext();
    if (!canvas || !ctx) return this.material;

    const img = ctx.createImageData(w, h);
    const px = img.data;
    const half = specularWidth(m) / 2;
    // 高光带：沿光照方向（左上）偏移的一条软带；金属度把强度推上去
    const col = m.baseColor;
    const r = (col >> 16) & 0xff;
    const g = (col >> 8) & 0xff;
    const b = col & 0xff;
    const offX = LIGHT_PLANE.x * half;
    const offY = LIGHT_PLANE.y * half;
    const intensity = specularIntensity(m);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const dx = x - w / 2 - offX;
        const dy = y - h / 2 - offY;
        const d = Math.abs(dx + dy) / Math.SQRT2;
        if (d >= half) continue;
        const t = 1 - d / half;
        const a = t * t * (3 - 2 * t) * intensity;
        const i = (y * w + x) * 4;
        px[i] = r;
        px[i + 1] = g;
        px[i + 2] = b;
        px[i + 3] = Math.round(Math.min(1, a) * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    canvas.refresh();
    canvas.setFilter(Phaser.Textures.FilterMode.LINEAR);
    this.sheenSprite.setTexture(key);
    return this.material;
  }

  /** 高光带是否可见（地面材质开关）。 */
  public setSheenVisible(v: boolean): void {
    this.sheenSprite.setVisible(v);
  }

  public get currentMaterial(): MaterialDef {
    return this.material;
  }

  /**
   * 烘焙房间级静态 AO（墙脚 / 凹角）。
   *
   * `bakeAoGrid()` 是纯计算，房间生成后跑一次；运行期只做子窗口采样。
   */
  public bakeRoom(
    roomX: number,
    roomY: number,
    roomW: number,
    roomH: number,
    blockers: ReadonlyArray<{ x: number; z: number; half: number }>
  ): void {
    this.staticOriginX = roomX;
    this.staticOriginY = roomY;
    this.staticCell = this.cell;
    this.staticGw = Math.max(1, Math.ceil(roomW / this.cell));
    this.staticGh = Math.max(1, Math.ceil(roomH / this.cell));
    this.staticGrid = bakeAoGrid(
      this.staticGw, this.staticGh, this.staticCell, this.staticOriginX, this.staticOriginY,
      blockers, this.profile
    );
  }

  public get staticCells(): number {
    return this.staticGrid.length;
  }

  /** 窗口尺寸变化时重建缓冲（冷路径，只在 resize / 首帧发生）。 */
  private rebuildAoTexture(gw: number, gh: number): void {
    this.gw = Math.max(1, gw);
    this.gh = Math.max(1, gh);
    this.grid = new Float32Array(this.gw * this.gh);
    const key = `occlusion-ao-${(OcclusionComposer.serial++).toString(36)}`;
    const canvas = this.scene.textures.createCanvas(key, this.gw, this.gh);
    if (!canvas) return;
    const ctx = canvas.getContext();
    if (!ctx) return;
    canvas.setFilter(Phaser.Textures.FilterMode.LINEAR);
    const prev = this.aoTex;
    this.aoTex = canvas;
    this.aoCtx = ctx;
    this.aoData = ctx.createImageData(this.gw, this.gh);
    this.aoSprite.setTexture(key);
    if (prev) prev.destroy();
  }

  /**
   * 每帧合成。
   *
   * @param centerX 视图中心（世界坐标）
   * @param spanX   水平半覆盖半径
   * @param spanY   垂直半覆盖半径
   * @param occluders 动态接触遮蔽体（已含发光标记）
   */
  public render(centerX: number, centerY: number, spanX: number, spanY: number, occluders: ReadonlyArray<Occluder>): void {
    if (!this.enabled) {
      this.aoSprite.setVisible(false);
      return;
    }
    // 没有静态烘焙（房间未生成/无遮挡体）且没有动态遮蔽体 ⇒ 整层恒等，
    // 不必跑采样循环也不必上传。实测这一档能省下约 2.1ms/帧。
    if (this.staticGrid.length === 0 && occluders.length === 0) {
      this.peak = 0;
      this.aoSprite.setVisible(false);
      return;
    }
    const needW = Math.max(1, Math.ceil((spanX * 2) / this.cell));
    const needH = Math.max(1, Math.ceil((spanY * 2) / this.cell));
    if (needW !== this.gw || needH !== this.gh) this.rebuildAoTexture(needW, needH);
    this.originX = centerX - (this.gw * this.cell) / 2;
    this.originY = centerY - (this.gh * this.cell) / 2;

    this.grid.fill(0);

    // 1) 静态烘焙：按**窗口格子**去静态网格里采样。
    //    （初版反着来——拿静态网格的 i/j 直接写 this.grid[j*gw+i]，
    //     窗口比房间小得多时索引完全对不上，整层 AO 恒为 0。）
    if (this.staticGrid.length > 0) {
      const sGw = this.staticGw;
      const sGh = this.staticGh;
      const sGrid = this.staticGrid;
      for (let j = 0; j < this.gh; j += 1) {
        const wz = this.originY + (j + 0.5) * this.cell;
        const gz = (wz - this.staticOriginY) / this.staticCell - 0.5;
        const jj = Math.floor(gz);
        const fz = gz - jj;
        if (jj < 0 && jj + 1 < 0) continue;
        if (jj >= sGh) continue;
        // 行内的两个静态格点（jj / jj+1）只随 j 变，提到循环外取一次。
        const row0 = jj * sGw;
        const row1 = (jj + 1) * sGw;
        const r0ok = jj >= 0;
        const r1ok = jj + 1 >= 0 && jj + 1 < sGh;
        for (let i = 0; i < this.gw; i += 1) {
          const wx = this.originX + (i + 0.5) * this.cell;
          const gx = (wx - this.staticOriginX) / this.staticCell - 0.5;
          const ii = Math.floor(gx);
          const fx = gx - ii;
          if (ii + 1 < 0 || ii >= sGw) continue;
          const c0ok = ii >= 0;
          const c1ok = ii + 1 < sGw;
          // 原来这里是 `const at = (a,b) => ...` —— 箭头函数在**每个格子里**
          // 新建一次（1920×900 视口、cell 22 ⇒ 100×54 = 5400 次/帧），
          // 短命闭包是 young-gen GC 的主要来源（真机 Profiler：GC 占 2.9%）。
          // 现在直接把四个角点的取值内联展开。
          const v00 = c0ok && r0ok ? sGrid[row0 + ii] : 0;
          const v10 = c1ok && r0ok ? sGrid[row0 + ii + 1] : 0;
          const v01 = c0ok && r1ok ? sGrid[row1 + ii] : 0;
          const v11 = c1ok && r1ok ? sGrid[row1 + ii + 1] : 0;
          const v = (v00 * (1 - fx) + v10 * fx) * (1 - fz)
            + (v01 * (1 - fx) + v11 * fx) * fz;
          this.grid[j * this.gw + i] = v;
        }
      }
    }

    // 2) 动态接触遮蔽：软核 splat，与静态取 max（遮蔽只增不减）
    for (const o of occluders) {
      if (!shouldOccludeEmissive(o.emissive === true)) continue;
      this.splat(o);
    }

    // 3) 遮蔽 → MULTIPLY 贴图。
    //
    // **关键：MULTIPLY 下「不遮蔽」必须编码成白色，不能编码成「黑色 + alpha 0」。**
    // 曾经写成 rgb=0、alpha=遮蔽量，结果整屏被压暗 ~29/765：
    // Phaser 的 MULTIPLY 走 `blendFunc(ZERO, SRC_COLOR)`，
    // 输出 = dst × src.rgb，**alpha 基本不参与**——
    // 于是「黑色 + alpha 0」不是「什么都不做」，而是「把地面乘成 0」。
    // 正确编码：rgb = 1 − 遮蔽量（无遮蔽 = 纯白 = 恒等），alpha 恒 1。
    const data = this.aoData;
    const ctx = this.aoCtx;
    const tex = this.aoTex;
    if (!data || !ctx || !tex) return;
    const px = data.data;
    let peak = 0;
    for (let n = 0; n < this.gw * this.gh; n += 1) {
      const occ = this.grid[n];
      if (occ > peak) peak = occ;
      const i = n * 4;
      const keep = Math.round((1 - aoToAlpha(occ)) * 255);
      px[i] = keep; px[i + 1] = keep; px[i + 2] = keep;
      px[i + 3] = 255;
    }
    this.peak = peak;
    // 尺寸与位置无论有没有遮蔽都要设：否则下一帧「有遮蔽」时会先显示成旧尺寸
    this.aoSprite.setPosition(centerX, centerY).setDisplaySize(this.gw * this.cell, this.gh * this.cell);
    if (peak <= 0.002) {
      this.aoSprite.setVisible(false);
      return;
    }
    ctx.putImageData(data, 0, 0);
    tex.refresh();
    this.aoSprite.setVisible(true);
    this.sheenSprite.setPosition(centerX, centerY).setDisplaySize(this.gw * this.cell, this.gh * this.cell);
  }

  /** 软核 splat（smoothstep，边缘精确 0，不留硬环）。 */
  private splat(o: Occluder): void {
    const r = Math.max(this.cell, o.radius);
    const i0 = Math.max(0, Math.floor((o.x - r - this.originX) / this.cell));
    const i1 = Math.min(this.gw - 1, Math.ceil((o.x + r - this.originX) / this.cell));
    const j0 = Math.max(0, Math.floor((o.y - r - this.originY) / this.cell));
    const j1 = Math.min(this.gh - 1, Math.ceil((o.y + r - this.originY) / this.cell));
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const dx = this.originX + (i + 0.5) * this.cell - o.x;
        const dy = this.originY + (j + 0.5) * this.cell - o.y;
        const d = Math.hypot(dx, dy);
        if (d >= r) continue;
        const t = 1 - d / r;
        const k = t * t * (3 - 2 * t) * o.strength;
        const idx = j * this.gw + i;
        if (k > this.grid[idx]) this.grid[idx] = k;
      }
    }
  }

  /** 本帧遮蔽峰值（诊断用）。 */
  public get peakOcclusion(): number {
    return this.peak;
  }

  /**
   * 总开关。**必须影响 render()**：初版只改精灵可见性，而 render() 每帧
   * 又把它设回可见，于是「关掉 AO」的 A/B 两张图其实都是开着的，
   * 差值是动画噪声（曾据此得出「98% 像素被压暗、灯芯被压暗 59」的假结论）。
   */
  public setVisible(v: boolean): void {
    this.enabled = v;
    this.aoSprite.setVisible(v && this.peak > 0.002);
  }

  public get isEnabled(): boolean {
    return this.enabled;
  }

  public destroy(): void {
    this.aoSprite.destroy();
    this.sheenSprite.destroy();
    if (this.aoTex) this.aoTex.destroy();
  }
}
