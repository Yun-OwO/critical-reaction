import Phaser from 'phaser';
import { P } from '../../config/params';

/**
 * 世界实体批处理层（渲染重构方案-01 M1，路线 B 先行：掉落物 + 击杀残渣）。
 *
 * ## 为什么需要它
 *
 * 真机（Adreno 650 / high 档）实测**每个可见显示对象约 0.09–0.10 ms**，而 120Hz
 * 一帧只有 8.33 ms。自由电子掉落（每颗 2 个 Arc，可囤积）与击杀残渣（每次击杀
 * 4–6 个 Arc，上限 60）都是「一个位置 + 一个颜色 + 一个透明度」的哑对象，却各占
 * 一个显示对象、各走一遍渲染节点。本层把它们收进 `SpriteGPULayer`：一张图集 +
 * 一次 instanced draw call，无论多少实体都只占**每个带 1 个显示对象**。
 *
 * 与 `FxPool`（粒子池）同一套性能纪律，两点不同：
 *  1. **数据写入与缓冲提交分离**：`MemberSprite` 的属性 setter 只写内存（tween、
 *     磁吸、物理都能直接写）；每帧 `PRE_RENDER` 排序后只对状态或槽位变化的成员
 *     调用 `editMember`，静止成员不重复写入 GPU 缓冲；
 *  2. **带内排序**：`SpriteGPULayer` 没有成员级 depth，层级 = 写入顺序，所以每帧
 *     flush 按「depth → y → 创建序」排序后顺序写槽（残渣的焦痕 11 < 碎屑 12，
 *     焦痕永远压在碎屑下面）。ADD 带的顺序在视觉上无关紧要（加法可交换），
 *     排序只对 NORMAL 带有意义。
 *
 * ## 约束（与引擎文档对齐，不能违反）
 *
 *  - 整层只能绑**一张**纹理 ⇒ 实体烘成 `world-atlas`（`bakeWorldAtlas`）；
 *  - 混合模式是**层级级**的 ⇒ ADD 与 NORMAL 必须拆成两个带；
 *  - 成员槽在构造时一次铺满，之后只 `editMember`（按段更新），绝不 add/remove；
 *  - 「移除」一个成员 = flush 时不写它，并把尾部清成 alpha 0 + scale 0。
 *
 * ## flush 挂在 PRE_RENDER 而不是 update 末尾
 *
 * `GameScene.update` 有两条早退路径（玩家死亡 / 祝福选卡），残渣与 tween 在早退前
 * 仍在推进——挂在 `Scenes.Events.PRE_RENDER`（`Systems.render` 内、显示列表渲染
 * **之前**发射）保证任何路径下成员数据都能在本帧落盘，漏 flush = 画面定格。
 */

/** 世界图集纹理键。`WL_TEX` 里的名字是它的**帧名**，不是独立纹理键。 */
export const WORLD_ATLAS = 'world-atlas';

/**
 * 烘进 world-atlas 走成员位的敌人纹理（rooms.ts 全部非 Boss 敌人）。
 * 精英与 Boss 不在列：它们的 view 必须是真 Image（Glow 滤镜需要）。
 */
export const ENEMY_ATLAS_KEYS = [
  'free-radical', 'oxidizer', 'polymer', 'reducer',
  'acid-drop', 'photom', 'monomer', 'catalyst'
] as const;

/** 图集帧名（布局见 `bakeWorldAtlas` 顶部注释）。 */
export const WL_TEX = {
  /** 纯白硬边圆盘（64px 内 r30）：残渣碎屑/焦痕/敌人 glow 共用，颜色走成员 tint。 */
  disc: 'wl-disc',
  /** 纯白圆盘（48px 内 r22）：自由电子光晕（tint 0x67e8f9 + alpha 0.1）。 */
  halo: 'wl-halo',
  /** 自由电子主体（32px 内 r13 青色填充 + 3px 淡描边，按原 Arc 参数烘焙成色）。 */
  electron: 'wl-electron',
  /** 敌人多层电子圆点（16px 内 r4 蓝芯 + 1.5px 淡描边，按原 Arc 参数烘焙成色）。 */
  pip: 'wl-pip'
} as const;

/**
 * 各帧的整框尺寸（`MemberSprite.displayWidth` 的换算基准）。
 * 固定装饰帧在下面手写；敌人帧由 `bakeWorldAtlas` 按**源纹理尺寸**登记——
 * 必须与原 Image 的自然尺寸一致，`displayWidth` 的全部读数（轨道半径、
 * 判定盒等）才不会漂移。所以敌人帧矩形取内容原尺寸，不用统一的 112 格。
 */
const FRAME_SIZE: Record<string, { w: number; h: number }> = {
  [WL_TEX.disc]: { w: 64, h: 64 },
  [WL_TEX.halo]: { w: 48, h: 48 },
  [WL_TEX.electron]: { w: 32, h: 32 },
  [WL_TEX.pip]: { w: 16, h: 16 }
};

/** wl-disc 帧内实际圆盘的像素半径（`spawnDisc` 按它换算显示尺寸）。 */
export const DISC_FRAME_PX = P.world.discFramePx;
export const DISC_CONTENT_R = P.world.discContentRadius;

import { fieldFrame, fieldPageForFrame, fieldSheets, fieldKey } from '../visual/fieldMotion';

/** 敌人帧格：112px 内容 + 16px 侧向留白（防采样接缝），纵向再留一格。 */
const ENEMY_CELL = P.world.enemyCellPx;
const ENEMY_PITCH = P.world.enemyPitchPx;
const ENEMY_GRID_Y = P.world.enemyGridYPx;

/**
 * 烘焙世界图集：动画带沿用相同帧距，按需扩容，静态帧仍保留原始键。
 *
 * 布局：
 *   (0,0)    64×64 wl-disc     纯白 r30 硬边圆盘
 *   (0,64)   48×48 wl-halo     纯白 r22 圆盘
 *   (64,64)  32×32 wl-electron r13 青填充 α0.35 + 3px 淡描边
 *   (96,64)  16×16 wl-pip      r4 蓝芯 α0.9 + 1.5px 淡描边
 *   (x,128+) 敌人帧：源纹理原尺寸居中放进 112 格（4 列，格距 128）
 *
 * 圆盘保持纯白：颜色由成员 tint 提供（乘积语义），一套纹理覆盖所有残渣配色。
 * `wl-electron`/`wl-pip` 是例外——填充与描边是两种颜色，单个 tint 无法从白图
 * 调出来，且配色恒定，故直接按原 Arc 参数烘成色。
 * 敌人帧从已加载的 SVG 纹理 `drawImage` 进来，**帧名 = 原纹理键**，尺寸登记
 * 源尺寸（见 FRAME_SIZE 注释）。缺纹理的键跳过（降级占位逻辑在别处兜底）。
 *
 * 坑（真机踩过）：帧矩形绝不能越出画布——初版把 32px 帧放在 64 宽画布的
 * x=48 处，圆被裁成半圆。改完布局务必真机拉回图集看一眼（probe_atlas.mjs）。
 */
export function bakeWorldAtlas(scene: Phaser.Scene, enemyKeys: readonly string[] = []): void {
  if (scene.textures.exists(WORLD_ATLAS)) return;
  const count = enemyKeys.reduce((n, k) => n + (fieldSheets[k]?.frames ?? 0), 0);
  const start = ENEMY_GRID_Y + Math.ceil(enemyKeys.length / 4) * ENEMY_PITCH;
  // Keep the atlas under 4096px in both axes. Sixty-Hz enemy flipbooks contain
  // hundreds of frames, so the old 16-column layout would exceed mobile limits.
  const maxRows = Math.max(1, Math.floor((4096 - start) / ENEMY_PITCH));
  const cols = count ? Math.ceil(count / maxRows) : 4;
  const tex = scene.textures.createCanvas(WORLD_ATLAS, cols * ENEMY_PITCH,
    Math.max(512, start + Math.ceil(count / cols) * ENEMY_PITCH));
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.clearRect(0, 0, 512, 512);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(32, 32, DISC_CONTENT_R, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(24, 88, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(103, 232, 249, 0.35)';
  ctx.beginPath();
  ctx.arc(80, 80, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e0f2fe';
  ctx.lineWidth = 3;
  ctx.stroke();

  // 多层电子圆点：fill 0x5a8bff α0.9 + stroke 1.5px 0xbae6fd（原 spawnEnemy 参数）
  ctx.fillStyle = 'rgba(90, 139, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(104, 72, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (!tex.has(WL_TEX.disc)) tex.add(WL_TEX.disc, 0, 0, 0, 64, 64);
  if (!tex.has(WL_TEX.halo)) tex.add(WL_TEX.halo, 0, 0, 64, 48, 48);
  if (!tex.has(WL_TEX.electron)) tex.add(WL_TEX.electron, 0, 64, 64, 32, 32);
  if (!tex.has(WL_TEX.pip)) tex.add(WL_TEX.pip, 0, 96, 64, 16, 16);

  let slot = 0;
  const sourcePages = new Map<string, CanvasImageSource>();
  enemyKeys.forEach((key, i) => {
    if (!scene.textures.exists(key) || tex.has(key)) return;
    const img = scene.textures.get(key).getSourceImage() as CanvasImageSource & { width: number; height: number };
    if (!img || !img.width || !img.height) return;
    const w = img.width;
    const h = img.height;
    const cellX = (i % 4) * ENEMY_PITCH;
    const cellY = ENEMY_GRID_Y + Math.floor(i / 4) * ENEMY_PITCH;
    ctx.drawImage(img, cellX + (ENEMY_CELL - w) / 2, cellY + (ENEMY_CELL - h) / 2);
    tex.add(key, 0, cellX + (ENEMY_CELL - w) / 2, cellY + (ENEMY_CELL - h) / 2, w, h);
    FRAME_SIZE[key] = { w, h };
    const sheet = fieldSheets[key];
    if (!sheet || !scene.textures.exists(fieldKey(key))) return;
    for (let j = 0; j < sheet.frames; j++, slot++) {
      const page = fieldPageForFrame(sheet, j);
      const sourceKey = fieldKey(key, page.pageIndex);
      if (!scene.textures.exists(sourceKey)) continue;
      let source = sourcePages.get(sourceKey);
      if (!source) {
        source = scene.textures.get(sourceKey).getSourceImage() as CanvasImageSource;
        sourcePages.set(sourceKey, source);
      }
      const x = slot % cols * ENEMY_PITCH + (ENEMY_CELL - w) / 2;
      const y = start + Math.floor(slot / cols) * ENEMY_PITCH + (ENEMY_CELL - h) / 2;
      ctx.drawImage(source, page.localFrame % page.cols * w, Math.floor(page.localFrame / page.cols) * h, w, h, x, y, w, h);
      tex.add(`${key}:${j}`, 0, x, y, w, h);
    }
  });

  tex.refresh();
}

/**
 * WorldLayer 依赖的 SpriteGPULayer 最小接口。
 * 生产环境就是 `Phaser.GameObjects.SpriteGPULayer`；测试注入记录型假层，
 * 让 flush 的排序/清尾/压实逻辑能被 node 直接执行。
 */
export interface SpriteGPULayerLike {
  setDepth(depth: number): unknown;
  setBlendMode(blendMode: Phaser.BlendModes): unknown;
  addMember(member: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member>): unknown;
  editMember(index: number, member: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member>): unknown;
  destroy(): unknown;
}

interface SubmittedMemberState {
  layer: SpriteGPULayerLike;
  index: number;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  alpha: number;
  frame: string;
  scrollFactorX: number;
  scrollFactorY: number;
  tint: number;
}

/** 一个带的规格：同一带 = 同一纹理帧集 + 同一混合模式 + 同一深度（1 个显示对象）。 */
export interface WorldBandSpec {
  key: string;
  depth: number;
  blend: Phaser.BlendModes;
  /** 成员槽硬上限，构造时一次铺满。装不下时 FIFO 逐出最旧的活跃成员。 */
  capacity: number;
  /**
   * 虚拟分带（如敌人主体）：自身不渲染，flush 时按锚点把成员分进 back/front
   * 两个实体带——「夹住」某个必须是真实 GameObject 的实体（玩家，固定深度）。
   * 比较**量化到 10px 桶**（与 depthFromXZ 同粒度），同桶归 front（与旧显示
   * 列表「同深度后建者在上」的插入序一致）。
   */
  splitBack?: string;
  splitFront?: string;
}

/**
 * 纯数据持有者：替代「一个地面实体 = 一个 GameObject」。
 *
 * 暴露的属性/方法面刻意与 Phaser GameObject 对齐（tween 直接写属性、磁吸直接
 * 写 x/y、调用方直接调 destroy），因此把旧显示对象换成它时调用点几乎不动。
 * `angle`（度）与 `scale`（等比）是访问器——Phaser 的 tween 按属性名直写，
 * 没有这两个访问器 `scale: {from, to}` 这类补间就写不进去。
 */
export class MemberSprite {
  x = 0;
  y = 0;
  /** 朝向（弧度）。引擎成员缓冲用弧度，度数只经 `angle` 访问器换算。 */
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  alpha = 1;
  visible = true;
  tint = 0xffffff;
  /** 视差系数（默认 1 = 跟随相机；<1 = 远景慢速，如光柱 0.4）。 */
  scrollFactorX = 1;
  scrollFactorY = 1;
  /** flush 排序键（带内没有成员级 depth，靠排序实现遮挡关系）。 */
  depth = 0;
  frame: string;
  /** 创建序：同 depth 同 y 时的稳定 tiebreaker，等价旧显示列表的插入序。 */
  seq = 0;
  /** false = 已销毁，flush 跳过并在带内压实。 */
  alive = true;

  /**
   * `active` 是 Phaser GameObject 的「还活着」通用字段。成员不是 GameObject，
   * 但调用方（例如 `GameScene.ephemeralFx` 的兜底销毁）按 GameObject 的契约写，
   * 这里把 `active` 映射到 `alive`，让同一套兜底逻辑能覆盖两种对象。
   */
  public get active(): boolean {
    return this.alive;
  }

  private readonly baseW: number;
  private readonly baseH: number;

  public constructor(frame: string, baseW: number, baseH: number) {
    this.frame = frame;
    this.baseW = baseW;
    this.baseH = baseH;
  }

  private static deadSingleton: MemberSprite | null = null;

  /** 永远不活跃的共享哑元：带不存在/场景未初始化时的安全返回值，写入无副作用。 */
  public static get DEAD(): MemberSprite {
    // 惰性初始化：静态字段初始化器处于类的 TDZ，不能在定义期 new 自己
    let dead = MemberSprite.deadSingleton;
    if (!dead) {
      dead = new MemberSprite(WL_TEX.disc, DISC_FRAME_PX, DISC_FRAME_PX);
      dead.alive = false;
      MemberSprite.deadSingleton = dead;
    }
    return dead;
  }

  public get angle(): number { return this.rotation * Phaser.Math.RAD_TO_DEG; }
  public set angle(deg: number) { this.rotation = deg * Phaser.Math.DEG_TO_RAD; }

  public get scale(): number { return this.scaleX; }
  public set scale(v: number) { this.scaleX = v; this.scaleY = v; }

  public get displayWidth(): number { return this.baseW * Math.abs(this.scaleX); }
  public get displayHeight(): number { return this.baseH * Math.abs(this.scaleY); }

  public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
  public setAlpha(v: number): this { this.alpha = v < 0 ? 0 : v > 1 ? 1 : v; return this; }
  public setVisible(v: boolean): this { this.visible = v; return this; }
  public setScale(x: number, y = x): this { this.scaleX = x; this.scaleY = y; return this; }
  public setDisplaySize(w: number, h: number): this {
    this.scaleX = this.baseW > 0 ? w / this.baseW : 0;
    this.scaleY = this.baseH > 0 ? h / this.baseH : 0;
    return this;
  }
  public setAngle(deg: number): this { this.angle = deg; return this; }
  public setRotation(rad: number): this { this.rotation = rad; return this; }
  public setTint(tint: number): this { this.tint = tint; return this; }
  public clearTint(): this { this.tint = 0xffffff; return this; }
  public setScrollFactor(x: number, y = x): this { this.scrollFactorX = x; this.scrollFactorY = y; return this; }
  public setDepth(depth: number): this { this.depth = depth; return this; }

  /** 幂等：重复销毁（拾取 + tween 完成回调竞争）是常态，不允许二次副作用。 */
  public destroy(): void {
    this.alive = false;
  }
}

/** 排序：depth 升序 → y 升序（低者在后/被压住）→ 创建序稳定。 */
function compareMembers(a: MemberSprite, b: MemberSprite): number {
  if (a.depth !== b.depth) return a.depth - b.depth;
  if (a.y !== b.y) return a.y - b.y;
  return a.seq - b.seq;
}

/**
 * 敌人视觉体的最小接口（渲染重构 M1 路线 A 的类型接缝）。
 *
 * 普通敌人的 view/aura/glow 是 `MemberSprite`（成员位，零显示对象）；精英与
 * Boss 的 view 是真 `Phaser.GameObjects.Image`（Glow 滤镜需要真实 GameObject）。
 * 两者的**实际 API 面极小**（全仓 grep 清点过），收进这个接口后：
 * `RuntimeEnemy.view/aura/glow` 用它做类型，`Image` 与 `MemberSprite` 都天然满足，
 * 约 400 处 `enemy.view.*` 引用无需逐个改动，编译器守住边界。
 *
 * 成员清单就是全仓实际用到的全部：x/y/visible/alpha/scale/displayWidth/
 * displayHeight + setPosition/setVisible/setAlpha/setTint/clearTint/setDepth/destroy。
 * glow 的 `fillColor` 读数不在接口里——击杀取色改走 `RuntimeEnemy.glowTint` 字段。
 */
export interface EnemyViewLike {
  x: number;
  y: number;
  visible: boolean;
  alpha: number;
  scale: number;
  displayWidth: number;
  displayHeight: number;
  /** 帧标识：MemberSprite 是图集帧名字符串；Image 是 Phaser Frame 对象。 */
  frame?: unknown;
  setPosition(x: number, y: number): unknown;
  setVisible(visible: boolean): unknown;
  setAlpha(alpha: number): unknown;
  setTint(tint: number): unknown;
  clearTint(): unknown;
  setDepth(depth: number): unknown;
  destroy(): void;
}

class WorldBand {
  /** 虚拟分带没有自己的层（成员被分发进 back/front）。 */
  public readonly layer: SpriteGPULayerLike | null;
  /** 活跃 + 待压实的成员（创建序）。flush 时剔除已销毁并按遮挡关系重排。 */
  public readonly members: MemberSprite[] = [];
  /** 本帧待写槽的成员（复用数组，flush 开头清空——虚拟带分发 / 实体带直收）。 */
  public readonly pending: MemberSprite[] = [];
  /** 上一帧实际写入的槽数，用于把缩水后的尾巴清成「不铺像素」。 */
  public written = 0;
  public readonly capacity: number;
  public readonly splitBack?: string;
  public readonly splitFront?: string;

  public constructor(spec: WorldBandSpec, layer: SpriteGPULayerLike | null) {
    this.layer = layer;
    this.capacity = Math.max(1, spec.capacity);
    this.splitBack = spec.splitBack;
    this.splitFront = spec.splitFront;
    if (!layer) return;
    layer.setDepth(spec.depth);
    layer.setBlendMode(spec.blend);
    // 成员槽一次铺满：之后只 editMember（按段更新），add/remove 会让整块缓冲重传。
    const blank: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member> = {
      frame: WL_TEX.disc, alpha: 0, scaleX: 0, scaleY: 0
    };
    for (let i = 0; i < this.capacity; i += 1) layer.addMember(blank);
  }
}

export class WorldLayer {
  private readonly scene: Phaser.Scene;
  private readonly bands = new Map<string, WorldBand>();
  private readonly cycles = new Map<string, string[]>();
  private readonly submitted = new WeakMap<MemberSprite, SubmittedMemberState>();
  /** Same texture frame is shared by every member during one PRE_RENDER pass. */
  private readonly cycleFrameTime = new Map<string, number>();
  private readonly cycleFrameIndex = new Map<string, number>();
  private readonly scratch: Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member> = {};
  private seqCounter = 0;
  /** 分带锚点（玩家 y）。每帧由场景写入；比较时量化到 10px 桶。 */
  private splitAnchorY = 0;
  private readonly onFlush = (): void => this.flush();
  private readonly onShutdown = (): void => {
    this.scene.events.off(Phaser.Scenes.Events.PRE_RENDER, this.onFlush);
    this.clear();
  };

  public constructor(scene: Phaser.Scene, specs: WorldBandSpec[], layerFactory?: (spec: WorldBandSpec) => SpriteGPULayerLike | null) {
    this.scene = scene;
    for (const spec of specs) {
      const virtual = Boolean(spec.splitBack);
      const layer = virtual
        ? null
        : layerFactory
          ? layerFactory(spec)
          : scene.add.spriteGPULayer(WORLD_ATLAS, spec.capacity);
      this.bands.set(spec.key, new WorldBand(spec, layer));
    }
    scene.events.on(Phaser.Scenes.Events.PRE_RENDER, this.onFlush);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown);
  }

  /** 每帧调用（update 内任意时刻）：分带锚点取玩家当前 y。 */
  public setSplitAnchorY(y: number): void {
    this.splitAnchorY = y;
  }

  public getBandCount(key: string): number {
    const band = this.bands.get(key);
    if (!band) return 0;
    let n = 0;
    for (const m of band.members) if (m.alive) n += 1;
    return n;
  }

  /**
   * 在指定带生成一个成员。带满时 FIFO 逐出最旧的活跃成员（对掉落物是「最老
   * 的那一颗消失」——有界性优先于完整性，与 FxPool 的逐出策略一致）。
   * 带不存在时返回 `MemberSprite.DEAD`（写入无副作用），调用方无需判空。
   */
  public spawn(bandKey: string, frame: string, x: number, y: number): MemberSprite {
    const band = this.bands.get(bandKey);
    if (!band) return MemberSprite.DEAD;
    let aliveCount = 0;
    for (const m of band.members) if (m.alive) aliveCount += 1;
    if (aliveCount >= band.capacity) {
      for (const m of band.members) {
        if (m.alive) { m.destroy(); break; }
      }
    }
    const size = FRAME_SIZE[frame] ?? { w: DISC_FRAME_PX, h: DISC_FRAME_PX };
    const sprite = new MemberSprite(frame, size.w, size.h);
    const sheet = fieldSheets[frame];
    if (sheet && !this.cycles.has(frame) && this.scene.textures?.get(WORLD_ATLAS)?.has(`${frame}:0`)) {
      this.cycles.set(frame, Array.from({length: sheet.frames}, (_, i) => `${frame}:${i}`));
    }
    sprite.x = x;
    sprite.y = y;
    sprite.seq = this.seqCounter;
    this.seqCounter = (this.seqCounter + 1) % 0x7fffffff;
    band.members.push(sprite);
    return sprite;
  }

  /** 地面圆盘便捷入口：残渣碎屑/焦痕这类「半径 + 颜色 + 透明度」的哑对象。 */
  public spawnDisc(bandKey: string, x: number, y: number, radius: number, tint: number, alpha: number, depth: number): MemberSprite {
    const sprite = this.spawn(bandKey, WL_TEX.disc, x, y);
    // 整框 64px 内圆盘 r30：显示尺寸按内容半径换算，调用方只给直觉单位（像素半径）
    sprite.setDisplaySize(DISC_FRAME_PX * (radius / DISC_CONTENT_R), DISC_FRAME_PX * (radius / DISC_CONTENT_R));
    sprite.setTint(tint);
    sprite.setAlpha(alpha);
    sprite.setDepth(depth);
    return sprite;
  }

  /** 每帧一次：把所有带的成员按遮挡关系写进缓冲，尾巴清零。挂在 PRE_RENDER。 */
  public flush(): void {
    let frameTime: number | undefined;
    const qAnchor = Math.round(this.splitAnchorY * 0.01);
    // pass 0：清空全部 pending（虚拟带的分发可能发生在任意带处理顺序之后）
    for (const band of this.bands.values()) band.pending.length = 0;
    // pass 1：压实已销毁成员；虚拟带按锚点把成员分发进 back/front 实体带
    for (const band of this.bands.values()) {
      const members = band.members;
      let w = 0;
      if (band.splitBack) {
        const back = this.bands.get(band.splitBack);
        const front = this.bands.get(band.splitFront ?? '');
        if (!back || !front) continue;
        for (let i = 0; i < members.length; i += 1) {
          const s = members[i];
          if (!s.alive) continue;
          members[w] = s;
          w += 1;
          (Math.round(s.y * 0.01) >= qAnchor ? front : back).pending.push(s);
        }
      } else {
        for (let i = 0; i < members.length; i += 1) {
          const s = members[i];
          if (!s.alive) continue;
          members[w] = s;
          w += 1;
          band.pending.push(s);
        }
      }
      members.length = w;
    }
    // pass 2：实体带写槽（全程零分配）
    for (const band of this.bands.values()) {
      if (!band.layer) continue;
      const list = band.pending;
      if (list.length > 1) list.sort(compareMembers);
      const m = this.scratch;
      for (let i = 0; i < list.length; i += 1) {
        const s = list[i];
        m.x = s.x;
        m.y = s.y;
        m.rotation = s.rotation;
        m.scaleX = s.scaleX;
        m.scaleY = s.scaleY;
        // 不可见的成员不跳过而是 alpha 0 写入：槽位必须持续占用，否则
        // 后面的成员会顶上来改变其它成员的槽位索引（无增量、但语义更脆）
        const alpha = s.visible ? s.alpha : 0;
        const cycle = this.cycles.get(s.frame);
        let frame = s.frame;
        if (cycle) {
          frameTime ??= this.scene.time?.now ?? 0;
          if (this.cycleFrameTime.get(s.frame) !== frameTime) {
            this.cycleFrameTime.set(s.frame, frameTime);
            this.cycleFrameIndex.set(s.frame, fieldFrame(s.frame, frameTime));
          }
          frame = cycle[this.cycleFrameIndex.get(s.frame) ?? 0];
        }
        const tint = s.tint;
        m.alpha = alpha;
        m.frame = frame;
        m.scrollFactorX = s.scrollFactorX;
        m.scrollFactorY = s.scrollFactorY;
        m.tintBottomLeft = tint;
        m.tintTopLeft = tint;
        m.tintBottomRight = tint;
        m.tintTopRight = tint;
        const previous = this.submitted.get(s);
        const changed = !previous || previous.layer !== band.layer || previous.index !== i ||
          previous.x !== s.x || previous.y !== s.y || previous.rotation !== s.rotation ||
          previous.scaleX !== s.scaleX || previous.scaleY !== s.scaleY || previous.alpha !== alpha ||
          previous.frame !== frame || previous.scrollFactorX !== s.scrollFactorX ||
          previous.scrollFactorY !== s.scrollFactorY || previous.tint !== tint;
        if (!changed) continue;
        band.layer.editMember(i, m);
        if (previous) {
          previous.layer = band.layer;
          previous.index = i;
          previous.x = s.x;
          previous.y = s.y;
          previous.rotation = s.rotation;
          previous.scaleX = s.scaleX;
          previous.scaleY = s.scaleY;
          previous.alpha = alpha;
          previous.frame = frame;
          previous.scrollFactorX = s.scrollFactorX;
          previous.scrollFactorY = s.scrollFactorY;
          previous.tint = tint;
        } else {
          this.submitted.set(s, {
            layer: band.layer,
            index: i,
            x: s.x,
            y: s.y,
            rotation: s.rotation,
            scaleX: s.scaleX,
            scaleY: s.scaleY,
            alpha,
            frame,
            scrollFactorX: s.scrollFactorX,
            scrollFactorY: s.scrollFactorY,
            tint
          });
        }
      }
      // 缩水后的尾巴清零：否则上一帧的数据会以最后一帧的样子留在屏幕上
      if (list.length < band.written) {
        m.x = 0;
        m.y = 0;
        m.rotation = 0;
        m.scaleX = 0;
        m.scaleY = 0;
        m.alpha = 0;
        m.frame = WL_TEX.disc;
        m.tintBottomLeft = 0xffffff;
        m.tintTopLeft = 0xffffff;
        m.tintBottomRight = 0xffffff;
        m.tintTopRight = 0xffffff;
        for (let i = list.length; i < band.written; i += 1) band.layer.editMember(i, m);
      }
      band.written = list.length;
    }
  }

  /** 换房 / 重开 / 场景关闭：全部成员立刻失效，下一帧 flush 把画面擦干净。 */
  public clear(): void {
    for (const band of this.bands.values()) {
      for (const m of band.members) m.alive = false;
      band.members.length = 0;
      band.pending.length = 0;
      // written 不在这里归零：下一帧 flush 依据它把 [0, written) 清成空槽；
      // 归零会让那些槽保留最后一帧的画面（swap 时闪出旧残渣/旧掉落物）。
    }
  }

  public destroy(): void {
    this.scene.events.off(Phaser.Scenes.Events.PRE_RENDER, this.onFlush);
    this.clear();
    for (const band of this.bands.values()) {
      if (band.layer) band.layer.destroy();
    }
    this.bands.clear();
  }
}
