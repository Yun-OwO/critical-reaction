import Phaser from 'phaser';
import { dyes } from '../data/dyes';
import { equipDye, profileState } from '../state/ProfileState';
import { getSettings } from '../state/SettingsState';
import { getVisualProfile } from '../visual/quality';
import { projectXZ, depthFromXZ } from '../utils/projection';
import { isometricLatticeSegments } from '../world/lattice';
import { mobileInput, resetQueuedActions } from '../input/mobileInput';
import { computeUiScale, currentViewportMetrics, isTouchDevice } from '../ui/uiScale';
import { TutorialController } from '../tutorial/TutorialController';
import { BgmManager } from '../utils/BgmManager';
import { FONT_STACK } from '../visual/fontStack';
import { hudPlacement } from '../visual/hudSpace';
import { LightPool, PLAYER_LIGHT_POOL, createLightPoolTexture } from '../visual/LightPool';
import { WorldPostFx } from '../visual/WorldPostFx';
import { contactShadow } from '../visual/AoBaker';
import { CAMERA_ZOOM_IN, cameraZoomFor } from '../visual/cameraZoom';

/** 揭幕登记项：开场过场里「地物渐渐出现」需要逐对象知道原始不透明度。 */
interface RevealEntry {
  obj: Phaser.GameObjects.GameObject & {
    alpha?: number;
    setAlpha?: (value: number) => unknown;
    scaleX?: number;
    scaleY?: number;
    setScale?: (x: number, y?: number) => unknown;
  };
  /** 揭幕结束时应回到的不透明度（创建时的值，可能来自画质档）。 */
  alpha: number;
  /** 可安全做缩放弹出的对象（Image 自身有定位；Graphics 是绝对坐标绘制，缩放会整体飞掉）。 */
  pop?: boolean;
  scaleX?: number;
  scaleY?: number;
  /** 按屏幕 y 排序用：越靠画面的下方（越近）越晚出现。 */
  sortY?: number;
}

interface LobbyPoint {
  /** XZ world coordinate (isometric ground plane). */
  wx: number;
  wz: number;
  /** Screen-space position (computed). */
  x: number;
  y: number;
  label: string;
  radius: number;
  action: 'start' | 'dye' | 'relic' | 'weapon' | 'gear' | 'settings';
  /** 站点图标纹理（原战斗地物纹理，战斗地物移除后转作交互点图标）。 */
  icon: string;
}

export class LobbyScene extends Phaser.Scene {
  private bgm: BgmManager | null = null;
  /** UI 缩放：移动端屏幕小、PPI 高，等比缩放后文字不可读，需按 CSS 像素密度补偿放大。 */
  private uiScale = 1;
  /** create 时的内部分辨率：用于判断 resize 是否真的改变了比例（FIT 窗口缩放不算） */
  private createdW = 0;
  private createdH = 0;
  /** 防止 resize 风暴中重复排队重启 */
  private relayoutQueued = false;
  private readonly worldWidth = 2400;
  private readonly worldHeight = 1200;
  private readonly cx = 1200;
  private readonly cy = 600;
  private readonly halfTileW = 48;
  private readonly halfTileH = 24;
  private readonly tileN = 30;

  private player!: Phaser.GameObjects.Image;
  private playerBody!: Phaser.Physics.Arcade.Body;
  private playerShadowOuter!: Phaser.GameObjects.Ellipse;
  private playerShadowMid!: Phaser.GameObjects.Ellipse;
  private playerShadowInner!: Phaser.GameObjects.Ellipse;
  private playerBaseScale = 76 / 128;
  private ambientLight!: Phaser.GameObjects.Rectangle;
  private playerLightPool!: LightPool;
  private stationLightPools: LightPool[] = [];
  private worldPostFx!: WorldPostFx;
  private keys!: Record<'up' | 'down' | 'left' | 'right', Phaser.Input.Keyboard.Key>;
  private interactKey!: Phaser.Input.Keyboard.Key;
  /** 新手引导（大厅段：武器架/染色台/装备库） */
  private tutorial: TutorialController | null = null;
  private prompt!: Phaser.GameObjects.Text;
  /** update 复用：移动方向向量（避免逐帧分配）。 */
  private readonly tmpDir = new Phaser.Math.Vector2();
  /** update 复用：上帧交互提示文案（避免逐帧模板串分配）。 */
  private lastPromptText = '';
  private points: LobbyPoint[] = [];
  private selectedDye = 0;
  private lastDirection = new Phaser.Math.Vector2(1, 0);
  /** 开场揭幕（用户 m03169）：大厅已建好但只在过场放行后才逐层现形。 */
  private revealPending = false;
  private revealGroups: { floor: RevealEntry[]; props: RevealEntry[]; player: RevealEntry[]; hud: RevealEntry[] } =
    { floor: [], props: [], player: [], hud: [] };
  /** 揭幕期间禁止操作；跳过后立即解除。 */
  private revealSkipBound = false;

  public constructor() {
    super('LobbyScene');
  }

  public create(): void {
    // 开场揭幕（用户 m03169）：DOM 侧在穿越光场峰值处放行本场景，并置位
    // __introPendingReveal。读到就说明这次是「从开始界面落地」——先把所有东西
    // 建好、压到不可见，再按 地→物→人→HUD 的顺序揭开；否则照旧直接淡入。
    const introFlags = window as unknown as {
      __introPendingReveal?: boolean;
      __introHudHold?: boolean;
    };
    this.revealPending = introFlags.__introPendingReveal === true;
    if (this.revealPending) delete introFlags.__introPendingReveal;
    const floorStart = this.children.list.length;

    this.scene.launch('UIScene');
    this.cameras.main.setBackgroundColor('#071522');
    this.physics.world.setBounds(0, 0, this.worldWidth, this.worldHeight);
    this.drawIsometricGrid();
    // 先算缩放：任何创建文本的调用都依赖 this.uiScale。
    // 真实缺陷：这两个值原先在 createInteractionPoints() **之后**才赋值，
    // 于是交互点标签读到的是初始值 1，字号补偿对它们完全不生效
    // （表现为「别的字变大了、地上的标签还是很小」）。
    this.computeScales();

    // 【帧率策略 2026-10-25 修订（用户指令）】大厅目标 60fps 写成限制，确保稳定。
    // 实现走 FramePacer（visual/FramePacer.ts）的确定性分频：每 2 个 rAF 拍
    // 步进一次 = 稳定 60fps 呈现。不用 setFPSLimit——它的累加器+取模在
    // 120Hz rAF 网格上锁 60 会产生 2 拍/3 拍翻转与拍频抖动（实测
    // p90 24.8ms、~18% 超 16.7，偏置限制值也救不回来）。
    // 余量原则（用户定）：无限制态帧率须高于目标——大厅未受限 ≈115fps ✓。
    // 大厅帧上限 = min(60, 设置帧上限)（用户 2026-10-25：统一 60，设置低于 60 时跟随）
    const pacer = (window as unknown as { __framePacer?: { setCapFps(fps: number): void } }).__framePacer;
    // 无上限（0）在大厅也收敛到 60：大厅只需 60，省电且与过场动画节奏一致。
    const lobbyCap = getSettings().frameCap;
    pacer?.setCapFps(lobbyCap === 0 ? 60 : Math.min(60, lobbyCap));

    this.drawDiamondBoundary();
    this.createAtmosphere();
    const floorEnd = this.children.list.length;

    const propsStart = this.children.list.length;
    this.createChemicDecorations();
    this.playLobbyBgm();
    this.createInteractionPoints();
    const propsEnd = this.children.list.length;

    // 新手引导大厅段：武器架 → 染色台 → 装备库（战斗段在 GameScene 继续）
    this.tutorial = new TutorialController(this, 'lobby');
    // 揭幕期间不启动：引导气泡不能先于场景出现；由揭幕完成回调启动（跳过路径同样会调）。
    if (!this.revealPending) this.tutorial.start();

    const playerStart = this.children.list.length;
    this.createPlayer();
    const playerEnd = this.children.list.length;
    // roundPixels=false：取整跟随在非整数缩放下产生阶梯卡顿
    this.cameras.main.startFollow(this.player, false, 0.08, 0.08);
    // RESIZE 模式：视野随屏幕大小扩展（内部分辨率切换后，由 onResize 按 cameraZoomFor 重算，
    // 保证任何分辨率下可见世界范围一致；不再按「创建时分辨率」比例缩放）
    this.scale.on('resize', this.onResize, this);
    this.createdW = this.scale.width;
    this.createdH = this.scale.height;
    this.relayoutQueued = false;
    {
      const cam = this.cameras.main;
      const scale = cameraZoomFor(this.scale.width, this.scale.height);
      cam.setZoom(scale);
    }
    // 场景停止后移除 resize 监听（scale 管理器为游戏级，监听会跨场景残留）
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off('resize', this.onResize, this);
      this.tutorial?.destroy();
      this.tutorial = null;
    });
    const hudStart = this.children.list.length;
    this.prompt = this.add.text(this.cx, this.worldHeight - 60, '', {
      color: '#FDE047', fontFamily: FONT_STACK, fontSize: `${Math.round(20 * this.uiScale)}px`
    }).setOrigin(0.5).setDepth(9999);
    // 大厅左上角场景名与操作说明。位置必须过 hudPlacement()：本场景相机是放大的
    // （cameraZoomFor ≈1.22），scrollFactor(0) 只抵消滚动不抵消缩放，直接按屏幕
    // 坐标摆会在真机上被推到画面外（用户 m05393：左上角文字被裁掉）。
    const titleHud = hudPlacement(this, 40 * this.uiScale, 40 * this.uiScale);
    this.add.text(titleHud.x, titleHud.y, '反应站 / LOBBY', {
      color: '#FFFFFF', fontFamily: FONT_STACK, fontSize: `${Math.round(24 * this.uiScale)}px`
    }).setScale(titleHud.scale).setDepth(9999).setScrollFactor(0);
    const hintHud = hudPlacement(this, 40 * this.uiScale, 78 * this.uiScale);
    this.add.text(hintHud.x, hintHud.y, isTouchDevice() ? '摇杆移动　E 交互' : 'WASD 移动　E 交互', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${Math.round(16 * this.uiScale)}px`
    }).setScale(hintHud.scale).setDepth(9999).setScrollFactor(0);
    this.worldPostFx = new WorldPostFx(this, () => this.syncLighting());
    if (this.revealPending) {
      // 顺序要紧：WorldPostFx 构造时会立刻 syncLighting()，那一步会按设置写回
      // 环境光 / 光池 / 接触影的 alpha —— 必须等它跑完再记基线、压到 0。
      this.collectRevealGroups(floorStart, floorEnd, propsStart, propsEnd, playerStart, playerEnd, hudStart);
      this.hideRevealGroups();
      this.beginReveal();
    } else {
      this.cameras.main.fadeIn(1000, 7, 21, 34);
    }
    // 环境雾（视差雾层）已整体移除（用户 m03170 第 1 条）：原本是 3 层共 24 个
    // ADD 大圆（半径 40–110）各自挂一条无限补间，是「地图上仍生成雾气」的来源。
  }

  /* ── 开场揭幕（用户 m03169：地板回正 → 地物渐渐出现）────── */

  /**
   * 按创建顺序把对象收进四组。用 `children.list` 的区间快照而不是在每个
   * 构建函数里手写登记 —— create 的构建顺序不变（可逆），可见性统一由这里管。
   */
  private collectRevealGroups(
    floorStart: number, floorEnd: number,
    propsStart: number, propsEnd: number,
    playerStart: number, playerEnd: number,
    hudStart: number
  ): void {
    this.revealGroups.floor = this.captureReveal(floorStart, floorEnd);
    this.revealGroups.props = this.captureReveal(propsStart, propsEnd, true);
    this.revealGroups.player = this.captureReveal(playerStart, playerEnd);
    this.revealGroups.hud = this.captureReveal(hudStart, this.children.list.length);
  }

  private captureReveal(from: number, to: number, sortByY = false): RevealEntry[] {
    const list = this.children.list.slice(from, to) as RevealEntry['obj'][];
    const entries = list.map((obj) => {
      const entry: RevealEntry = {
        obj,
        alpha: typeof obj.alpha === 'number' ? obj.alpha : 1,
        sortY: (obj as { y?: number }).y ?? 0
      };
      // Graphics 是按世界绝对坐标画的（自身 x/y = 0），缩放会绕世界原点整体飞掉，
      // 所以只给自身有定位的 Image 做缩放弹出 —— 其余对象只做透明淡入。
      if (obj instanceof Phaser.GameObjects.Image) {
        entry.pop = true;
        entry.scaleX = obj.scaleX;
        entry.scaleY = obj.scaleY;
      }
      return entry;
    });
    if (sortByY) entries.sort((a, b) => (a.sortY ?? 0) - (b.sortY ?? 0));
    return entries;
  }

  private hideRevealGroups(): void {
    for (const group of [this.revealGroups.floor, this.revealGroups.props, this.revealGroups.player, this.revealGroups.hud]) {
      for (const e of group) {
        e.obj.setAlpha?.(0);
        if (e.pop && e.scaleX !== undefined && e.scaleY !== undefined) {
          e.obj.setScale?.(e.scaleX * 0.72, e.scaleY * 0.72);
        }
      }
    }
  }

  /** 地→物→人→HUD；总长约 2.1s，与开始界面的地板回正/光场衔接。 */
  private beginReveal(): void {
    const cam = this.cameras.main;
    // 承接 CSS 地板：点击时光场地板已压到 14deg 并淡出，这里用一次短促的
    // 「从俯冲里拉起来」dolly（1.16× → 1×）接住同一段运动。结束值必须是
    // cameraZoomFor，否则 onResize / FramePacer 的既定视场会被改掉。
    const zoom = cameraZoomFor(this.scale.width, this.scale.height);
    // 起点写清楚是「基准倍率 CAMERA_ZOOM_IN 的 1.16 倍」（tests/cameraZoom.test.ts 的守护：
    // 那套检查按行文本匹配 setZoom 的参数，所以这里不能先算变量再传）。
    cam.setZoom(CAMERA_ZOOM_IN * 1.16);
    this.tweens.add({ targets: cam, zoom, duration: 900, ease: 'Cubic.out' });

    for (const e of this.revealGroups.floor) this.fadeEntry(e, 0, 620);
    this.revealGroups.props.forEach((e, i) => this.fadeEntry(e, 340 + i * 55, 340));
    for (const e of this.revealGroups.player) this.fadeEntry(e, 1250, 420);
    this.time.delayedCall(1250, () => this.birthFlash());

    this.time.delayedCall(1620, () => {
      for (const e of this.revealGroups.hud) this.fadeEntry(e, 0, 420);
      this.game.events.emit('cr-reveal-hud');
    });
    this.time.delayedCall(2100, () => this.finishReveal());

    // 可跳过：任意键/点击立刻到终态（过场不该拦着玩家）
    this.input.keyboard?.once('keydown', () => this.skipReveal());
    this.input.once('pointerdown', () => this.skipReveal());
    this.revealSkipBound = true;
  }

  private fadeEntry(entry: RevealEntry, delay: number, duration: number): void {
    this.tweens.add({
      targets: entry.obj,
      alpha: { from: 0, to: entry.alpha },
      duration,
      delay,
      ease: 'Cubic.out'
    });
    if (entry.pop && entry.scaleX !== undefined && entry.scaleY !== undefined) {
      this.tweens.add({
        targets: entry.obj,
        scaleX: entry.scaleX,
        scaleY: entry.scaleY,
        duration,
        delay,
        ease: 'Back.out'
      });
    }
  }

  /** 落地一击：玩家脚下的一圈地面光，给「刚从光里掉下来」一个着力点。 */
  private birthFlash(): void {
    const ring = this.add.ellipse(this.player.x, this.player.y + 30, 40, 21, 0x67e8f9, 0.5)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(depthFromXZ(this.player.y, 90));
    this.tweens.add({
      targets: ring,
      scaleX: 3.2,
      scaleY: 3.2,
      alpha: 0,
      duration: 620,
      ease: 'Cubic.out',
      onComplete: () => ring.destroy()
    });
  }

  private skipReveal(): void {
    if (!this.revealPending) return;
    this.revealAllInstant();
  }

  private revealAllInstant(): void {
    // 揭幕中途被跳过（改分辨率/重开）：相机直接落到基准视场，和 beginReveal 的终点一致。
    const cam = this.cameras.main;
    const scale = cameraZoomFor(this.scale.width, this.scale.height);
    for (const group of [this.revealGroups.floor, this.revealGroups.props, this.revealGroups.player, this.revealGroups.hud]) {
      for (const e of group) {
        this.tweens.killTweensOf(e.obj);
        e.obj.setAlpha?.(e.alpha);
        if (e.pop && e.scaleX !== undefined && e.scaleY !== undefined) {
          e.obj.setScale?.(e.scaleX, e.scaleY);
        }
      }
    }
    cam.setZoom(scale);
    this.game.events.emit('cr-reveal-hud');
    this.finishReveal();
  }

  private finishReveal(): void {
    if (!this.revealPending) return;
    this.revealPending = false;
    this.revealSkipBound = false;
    // 引导在揭幕之后才开始计数，否则第一步的判定会落在看不见的场景上
    this.tutorial?.start();
  }

  private onResize(gameSize: Phaser.Structs.Size): void {
    const cam = this.cameras.main;
    if (!cam) return;
    const scale = cameraZoomFor(gameSize.width, gameSize.height);
    cam.setZoom(scale);
    // 内部分辨率变化（全屏切换重算比例）：重建场景让 uiScale 文本按新比例生效。
    // FIT 下普通窗口缩放不改变内部分辨率，不会走到重启。
    if ((gameSize.width !== this.createdW || gameSize.height !== this.createdH) && !this.relayoutQueued) {
      this.relayoutQueued = true;
      this.time.delayedCall(0, () => this.scene.restart());
    }
  }

  public update(_time: number, delta: number): void {
    // 揭幕期间不接受操作：玩家与地物都在「长出来」，这时移动会让镜头、地物、
    // 玩家三者各跑各的。任意输入由 beginReveal 里的一次性监听直接跳到终态。
    if (this.revealPending) {
      resetQueuedActions();
      mobileInput.interactQueued = false;
      return;
    }
    // 教程条件轮询（缺失此处导致大厅站点步骤永不推进——实测反馈 v0.2.1）
    this.tutorial?.update(delta / 1000);
    const dt = delta / 1000;
    const kbX = Number(this.keys.right.isDown) - Number(this.keys.left.isDown);
    const kbY = Number(this.keys.down.isDown) - Number(this.keys.up.isDown);
    const moveX = kbX || mobileInput.moveX;
    const moveY = kbY || mobileInput.moveY;
    // 复用字段向量：每帧 new Vector2 是无谓的 GC 压力（profile 里 GC 占 2.2%）
    const direction = this.tmpDir.set(moveX, moveY);
    if (direction.lengthSq() > 0.001) {
      direction.normalize();
      this.lastDirection.copy(direction);
      this.playerBody.setAcceleration(direction.x * 2200, direction.y * 2200);
    } else {
      this.playerBody.setAcceleration(0, 0);
    }
    this.updatePlayerAnimation(dt);
    this.enforceDiamondBounds();

    const nearest = this.findNearestPoint();
    // 文案不变不重设（setText 内部有同值保护，但模板串本身每帧都在分配）
    const promptText = nearest ? `${nearest.label}　[E]` : '';
    if (promptText !== this.lastPromptText) {
      this.lastPromptText = promptText;
      this.prompt.setText(promptText);
    }
    if (nearest && (Phaser.Input.Keyboard.JustDown(this.interactKey) || mobileInput.interactQueued)) {
      mobileInput.interactQueued = false;
      this.interact(nearest.action);
    }
  }

  /* ── 2.5D Grid ─────────────────────────────────────────── */

  private toScreen(wx: number, wz: number): { x: number; y: number; depth: number } {
    const projected = projectXZ(
      { x: wx, z: wz },
      { originX: this.cx, originY: this.cy, axisX: 1, axisZ: 0.52, depthScale: 0.00002 }
    );
    return { x: projected.x, y: projected.y, depth: projected.depth };
  }

  private drawIsometricGrid(): void {
    const g = this.add.graphics().setAlpha(0.46);
    // 每条边原来被相邻两个菱形各描一次，等效不透明度是 1-(1-0.7)² = 0.91；
    // 现在每条边只描一次，把 alpha 补到 0.91 才能与旧画面一致。
    g.lineStyle(1.5, 0x245778, 0.91);

    // 「每个菱形各发一条路径」= 961 次 strokePath / 3844 条线段（真机上这是
    // 大厅最大的每帧几何提交量，见 docs/升级实施记录/雾体积化与玩家纹理-15.md §十四）。
    // 2:1 菱形的四条边全部落在两组斜率 ±0.5 的直线上，于是整张网格只需
    // 2·(tileN+2) = 64 条线段、一条路径即可逐像素等价地画完。
    const segments = isometricLatticeSegments(this.cx, this.cy, this.halfTileW, this.halfTileH, this.tileN);
    g.beginPath();
    for (const s of segments) {
      g.moveTo(s.x1, s.y1);
      g.lineTo(s.x2, s.y2);
    }
    g.strokePath();
  }

  private drawDiamondBoundary(): void {
    const a = this.worldWidth / 2;
    const b = this.worldHeight / 2;
    const vertices = [
      new Phaser.Math.Vector2(this.cx, this.cy - b),
      new Phaser.Math.Vector2(this.cx + a, this.cy),
      new Phaser.Math.Vector2(this.cx, this.cy + b),
      new Phaser.Math.Vector2(this.cx - a, this.cy)
    ];
    const g = this.add.graphics();
    g.lineStyle(16, 0x67e8f9, 0.12);
    g.strokePoints([...vertices, vertices[0]], true);
    g.lineStyle(3.5, 0x67e8f9, 0.7);
    g.strokePoints([...vertices, vertices[0]], true);
  }

  private enforceDiamondBounds(): void {
    const a = this.worldWidth / 2;
    const b = this.worldHeight / 2;
    const s = Math.abs(this.player.x - this.cx) / a + Math.abs(this.player.y - this.cy) / b;
    if (s > 1) {
      const k = 1 / s;
      const tx = this.cx + (this.player.x - this.cx) * k;
      const ty = this.cy + (this.player.y - this.cy) * k;
      this.player.setPosition(tx, ty);
    }
  }

  /* ── Depth ────────────────────────────────────────────── */

  /* ── Atmosphere ────────────────────────────────────────── */

  private createAtmosphere(): void {
    this.ambientLight = this.add.rectangle(this.cx, this.cy, this.worldWidth, this.worldHeight, 0x10253a, 0.18)
      .setBlendMode(Phaser.BlendModes.SCREEN)
      .setDepth(-3);

    // 环境雾已移除（用户 m03170 第 1 条）：原来是 3 簇雾点（每簇半径/8 个 ADD 圆）
    // + 5 条水平雾带（各 4–7 个圆），合计约 60 个常驻对象、每个都挂无限补间。
    // 大堂只剩环境光与灯柱。

    // 灯柱已移除（用户 m05393「大厅两侧约 1/4 处有两条半透明蓝色宽竖线」）。
    // 那两条是 50px 宽的硬边 ADD 矩形，在等距菱形地板上只会被读成画面脏点；
    // 大厅的空间感改由地板网格 + 台座投影 + 渐晕承担，不再用垂直色块补光。
  }

  /**
   * 大厅布景：Chemic 玻璃器皿。
   *
   * 上一版是 `tex-flask / tex-beaker` 大贴图 + ±5° 摇摆 + 0.35 alpha，在等距地板
   * 上读起来像「四个灰色画框」（用户 m05393：「粗糙、像贴图出错」）。这里改成
   * 用 Graphics 画的小玻璃瓶：细颈、液面、高光三条线，尺寸固定、不旋转，
   * 只在原地轻微上下浮动——它只是背景氛围，不参与玩法。
   */
  private createChemicDecorations(): void {
    const count = 4;
    const a = this.worldWidth / 2;
    const b = this.worldHeight / 2;
    const decoPts: { x: number; y: number }[] = [];
    for (let i = 0; i < 300 && decoPts.length < count; i += 1) {
      const x = Phaser.Math.Between(240, this.worldWidth - 240);
      const y = Phaser.Math.Between(240, this.worldHeight - 240);
      if (Math.abs(x - this.cx) / a + Math.abs(y - this.cy) / b > 0.92) continue;
      if (Math.abs(x - this.cx) < 160 && Math.abs(y - this.cy) < 110) continue;
      if (decoPts.some((p) => Phaser.Math.Distance.Between(p.x, p.y, x, y) < 160)) continue;
      decoPts.push({ x, y });

      const tint = i % 2 === 0 ? 0x67e8f9 : 0x5cffb1;
      const vial = this.add.graphics()
        .setScrollFactor(0.45)
        .setDepth(-1.5)
        .setAlpha(0.5);
      const bodyW = 26;
      const bodyH = 54;
      const neckW = 10;
      const neckH = 12;
      // 玻璃壁
      vial.lineStyle(1.5, tint, 0.5);
      vial.strokeRoundedRect(-bodyW / 2, -bodyH, bodyW, bodyH, { tl: 5, tr: 5, bl: 9, br: 9 });
      vial.strokeRect(-neckW / 2, -bodyH - neckH, neckW, neckH + 1);
      // 液面
      const liquidTop = -bodyH * 0.52;
      vial.fillStyle(tint, 0.16);
      vial.fillRoundedRect(-bodyW / 2 + 3, liquidTop, bodyW - 6, bodyH * 0.52 - 3, { tl: 2, tr: 2, bl: 7, br: 7 });
      vial.lineStyle(1.5, tint, 0.7);
      vial.lineBetween(-bodyW / 2 + 3, liquidTop, bodyW / 2 - 3, liquidTop);
      // 高光
      vial.lineStyle(1, 0xffffff, 0.35);
      vial.lineBetween(-bodyW / 2 + 5, -bodyH + 6, -bodyW / 2 + 5, -bodyH * 0.34);
      // 瓶口的一小段冷光
      vial.fillStyle(tint, 0.35);
      vial.fillCircle(0, -bodyH - neckH - 2, 2.5);
      vial.setPosition(x, y);
      this.tweens.add({
        targets: vial,
        y: y - 4,
        alpha: { from: 0.42, to: 0.56 },
        duration: Phaser.Math.Between(2600, 4200),
        yoyo: true,
        repeat: -1,
        delay: i * 260,
        ease: 'Sine.inOut'
      });
    }
  }

  /** 大厅 BGM：随机播放 Chemic 冒险曲，不重复，播完续播。 */
  private playLobbyBgm(): void {
    if (!this.bgm) this.bgm = new BgmManager(this);
    this.bgm.start();
  }

  /* ── Interaction Points (in XZ world coords) ──────────── */

  /**
   * 计算 UI 几何缩放与字号缩放（与 4271574^ 一致）。
   *
   * 必须在**任何创建文本之前**调用（create() 开头），否则读到初始值 1。
   */
  private computeScales(): void {
    this.uiScale = computeUiScale(currentViewportMetrics(this.scale.width, this.scale.height, isTouchDevice()));
  }

  private createInteractionPoints(): void {
    this.stationLightPools = [];
    const lightTexture = createLightPoolTexture(this);
    // 站点图标：原为「椭圆台 + 一个字」，现改用地物纹理（战斗地物移除后转作图标）。
    // 每个站点一套器皿/几何图形，语义直读；底座椭圆保留，承接光池与接地感。
    const defs: Array<{ wx: number; wz: number; label: string; radius: number; action: LobbyPoint['action']; icon: string }> = [
      { wx: 0, wz: -320, label: '反应核心：开始实验', radius: 160, action: 'start', icon: 'tex-flask' },
      { wx: -520, wz: 0, label: '染色工作台：混色/装备染料', radius: 150, action: 'dye', icon: 'tex-beaker' },
      { wx: -260, wz: 200, label: '遗物展示柜：装备遗物', radius: 150, action: 'relic', icon: 'chem-lattice' },
      { wx: 260, wz: 200, label: '武器架：升级武器与形态', radius: 150, action: 'weapon', icon: 'chem-polymer' },
      { wx: 0, wz: 320, label: '装备库：购买/携带装备', radius: 150, action: 'gear', icon: 'chem-molecule' },
      { wx: 520, wz: 0, label: '设置终端：打开设置', radius: 150, action: 'settings', icon: 'chem-burette' }
    ];

    this.points = defs.map((def) => {
      const { x, y, depth } = this.toScreen(def.wx, def.wz);
      return { ...def, x, y };
    });

    this.points.forEach((point) => {
      const scr = this.toScreen(point.wx, point.wz);
      const color = point.action === 'start' ? 0xfde047 : 0x67e8f9;
      const rx = 80;
      const ry = rx * 0.52;

      // 地面光池（扁平在这里是对的：它是**投在地上的光**，不是物件本身）。
      // 只呼吸 alpha，不做 scale 动画——那正是用户 m03170 要求去掉的
      // 「单纯圆形环的缩放、平移类特效」。
      const outerGlow = this.add.ellipse(scr.x, scr.y, rx * 2.8, ry * 2.8, color, 0.05)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(depthFromXZ(scr.depth, -2));
      this.tweens.add({
        targets: outerGlow,
        alpha: { from: 0.03, to: 0.12 },
        duration: 2200,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut'
      });

      this.stationLightPools.push(new LightPool(this, lightTexture, scr.x, scr.y, {
        ...PLAYER_LIGHT_POOL, color, radius: 180, intensity: 0.2
      }));

      // ---- 站点改成**竖立的终端**（用户 m03429：觉得「扁」的是交互点纹理）----
      // 旧实现是一个 160×83 的压扁椭圆地台 + 再压到 0.74 高的图标：
      // 两处都是 2:1 等距投影的残留，在俯视镜头里读作「地上摊了一张贴纸」。
      // 现在画一台立式终端：接地小影 + 竖立机身 + 屏幕窗口 + 顶部信号灯。
      const station = this.add.graphics().setDepth(depthFromXZ(scr.depth, 1));
      const W = 86;
      const H = 150;
      const baseH = 24;
      const baseY = scr.y - baseH;
      // 接地影
      station.fillStyle(0x000000, 0.32);
      station.fillEllipse(scr.x, scr.y + 2, W * 1.4, 24);
      // 底座：一圈外扩的台，带一条亮顶边——先给出「落地」的体量
      station.fillStyle(0x0a1c2b, 0.98);
      station.fillRoundedRect(scr.x - W * 0.58, baseY, W * 1.16, baseH, { tl: 4, tr: 4, bl: 6, br: 6 });
      station.lineStyle(1.5, color, 0.55);
      station.strokeRoundedRect(scr.x - W * 0.58, baseY, W * 1.16, baseH, { tl: 4, tr: 4, bl: 6, br: 6 });
      station.lineStyle(2, color, 0.9);
      station.lineBetween(scr.x - W * 0.52, baseY + 1, scr.x + W * 0.52, baseY + 1);
      // 机身：深色立柜
      station.fillStyle(0x0c2435, 0.98);
      station.fillRoundedRect(scr.x - W / 2, scr.y - H, W, H - baseH, { tl: 8, tr: 8, bl: 3, br: 3 });
      // 右侧面：一条窄的暗面，读作「柜体有厚度」
      station.fillStyle(0x061521, 0.85);
      station.fillRect(scr.x + W / 2 - 7, scr.y - H + 8, 7, H - baseH - 10);
      // 顶盖：亮一档 + 描边，给顶部一条明确的高光
      station.fillStyle(color, 0.20);
      station.fillRoundedRect(scr.x - W / 2 - 4, scr.y - H - 7, W + 8, 12, { tl: 6, tr: 6, bl: 2, br: 2 });
      station.lineStyle(1.5, color, 0.8);
      station.strokeRoundedRect(scr.x - W / 2 - 4, scr.y - H - 7, W + 8, 12, { tl: 6, tr: 6, bl: 2, br: 2 });
      // 机身外框
      station.lineStyle(2.5, color, 0.85);
      station.strokeRoundedRect(scr.x - W / 2, scr.y - H, W, H - baseH, { tl: 8, tr: 8, bl: 3, br: 3 });
      // 屏幕：凹面（先深色底，再内描边，再两条扫描线）
      const sx = scr.x - W * 0.33;
      const sy = scr.y - H * 0.88;
      const sw = W * 0.66;
      const sh = H * 0.42;
      station.fillStyle(0x041018, 0.95);
      station.fillRoundedRect(sx, sy, sw, sh, { tl: 5, tr: 5, bl: 3, br: 3 });
      station.fillStyle(color, 0.12);
      station.fillRoundedRect(sx + 3, sy + 3, sw - 6, sh - 6, { tl: 4, tr: 4, bl: 2, br: 2 });
      station.lineStyle(1.5, color, 0.6);
      station.strokeRoundedRect(sx, sy, sw, sh, { tl: 5, tr: 5, bl: 3, br: 3 });
      station.lineStyle(1, color, 0.28);
      station.lineBetween(sx + 4, sy + sh * 0.36, sx + sw - 4, sy + sh * 0.36);
      station.lineBetween(sx + 4, sy + sh * 0.66, sx + sw - 4, sy + sh * 0.66);
      // 柜体下方的散热格栅 + 两颗铆钉（细节，但每台都一致）
      station.lineStyle(1.5, color, 0.35);
      for (let i = 0; i < 3; i += 1) {
        station.lineBetween(scr.x - W * 0.26, scr.y - 52 + i * 6, scr.x + W * 0.26, scr.y - 52 + i * 6);
      }
      station.fillStyle(color, 0.5);
      station.fillCircle(scr.x - W * 0.36, scr.y - baseH - 8, 2);
      station.fillCircle(scr.x + W * 0.36, scr.y - baseH - 8, 2);
      // 顶部信号灯 + 光晕
      station.fillStyle(color, 0.16);
      station.fillCircle(scr.x, scr.y - H - 22, 12);
      station.fillStyle(color, 0.95);
      station.fillCircle(scr.x, scr.y - H - 22, 4.5);

      // 站点图标：**1:1** 嵌在屏幕里（不再压扁）
      const iconSize = W * 0.62;
      const stationIcon = this.add.image(scr.x, sy + sh / 2, point.icon)
        .setOrigin(0.5)
        .setDisplaySize(iconSize, iconSize)
        .setTint(color)
        .setAlpha(0.95)
        .setDepth(depthFromXZ(scr.depth, 2));
      this.tweens.add({
        targets: stationIcon,
        y: sy + sh / 2 - 3,
        duration: 1800,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut'
      });

      // Label
      const shortLabel = point.action === 'start' ? '反应核心'
        : point.action === 'dye' ? '染色台'
        : point.action === 'relic' ? '遗物柜'
        : point.action === 'weapon' ? '武器架'
        : point.action === 'gear' ? '装备库'
        : '设置终端';
      this.add.text(scr.x, scr.y - H - 26, shortLabel, {
        color: '#D4E8EE', fontFamily: FONT_STACK, fontSize: `${Math.round(18 * this.uiScale)}px`
      }).setOrigin(0.5).setDepth(depthFromXZ(scr.depth, 2));
    });
  }

  private findNearestPoint(): LobbyPoint | null {
    let best: LobbyPoint | null = null;
    let bestDist = Infinity;
    for (const p of this.points) {
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, p.x, p.y);
      if (d < p.radius && d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  /* ── Player ────────────────────────────────────────────── */

  private createPlayer(): void {
    const scr = this.toScreen(0, 0);
    this.player = this.add.image(scr.x, scr.y, 'hydrogen-core')
      .setDisplaySize(76, 76)
      .setBlendMode(Phaser.BlendModes.NORMAL);
    this.playerLightPool = new LightPool(this, createLightPoolTexture(this), scr.x, scr.y + 34);
    this.playerShadowOuter = this.add.ellipse(scr.x, scr.y + 38, 100, 30, 0x000000, 0.06)
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setDepth(-1);
    this.playerShadowMid = this.add.ellipse(scr.x, scr.y + 36, 74, 24, 0x000000, 0.1)
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setDepth(-1);
    this.playerShadowInner = this.add.ellipse(scr.x, scr.y + 34, 56, 18, 0x000000, 0.16)
      .setBlendMode(Phaser.BlendModes.MULTIPLY)
      .setDepth(-1);
    this.physics.add.existing(this.player);
    this.playerBody = this.player.body as Phaser.Physics.Arcade.Body;
    this.playerBody.setCollideWorldBounds(true).setDrag(1200, 1200).setMaxVelocity(400, 400);
    this.keys = {
      up: this.input.keyboard!.addKey('W'),
      down: this.input.keyboard!.addKey('S'),
      left: this.input.keyboard!.addKey('A'),
      right: this.input.keyboard!.addKey('D')
    };
    this.interactKey = this.input.keyboard!.addKey('E');

    this.player.setDepth(depthFromXZ(scr.depth, 100));
    this.playerShadowOuter.setDepth(depthFromXZ(scr.y, 80));
    this.playerShadowMid.setDepth(depthFromXZ(scr.y, 80));
    this.playerShadowInner.setDepth(depthFromXZ(scr.y, 80));
  }

  private updatePlayerAnimation(dt: number): void {
    const velocity = this.playerBody.velocity;
    const speed = velocity.length();
    const moving = speed > 24;
    const breathe = 1 + Math.sin(this.time.now * 0.0024) * 0.035;

    // Shadow tracks player
    // player.x/y 已是屏幕空间，不能再次投影。
    const sDepth = depthFromXZ(this.player.y, 80);
    this.playerShadowOuter.setPosition(this.player.x, this.player.y + 38).setDepth(sDepth);
    this.playerShadowMid.setPosition(this.player.x, this.player.y + 36).setDepth(sDepth);
    this.playerShadowInner.setPosition(this.player.x, this.player.y + 34).setDepth(sDepth);

    // Depth sort
    this.player.setDepth(depthFromXZ(this.player.y, 100));
    this.playerLightPool.setPosition(this.player.x, this.player.y + 34);

    if (moving) {
      // 正圆主形不通过非等比 squash / stretch 变成椭圆（R01）。
      this.player.setScale(this.playerBaseScale * breathe);
      const targetAngle = Math.atan2(velocity.y, velocity.x) + Math.PI / 2;
      this.player.rotation = Phaser.Math.Angle.RotateTo(this.player.rotation, targetAngle, dt * 6);
    } else {
      this.player.setScale(this.playerBaseScale * breathe);
      this.player.rotation = Phaser.Math.Angle.RotateTo(this.player.rotation, 0, dt * 3);
    }
  }

  /* ── Interaction Logic ─────────────────────────────────── */

  private syncLighting(): void {
    const settings = getSettings();
    const profile = getVisualProfile();
    this.ambientLight.setAlpha(settings.ambientEnabled ? profile.ambientAlpha * 1.8 : 0);
    const intensity = settings.ambientEnabled ? profile.glowAlpha : 0;
    this.playerLightPool.setIntensityScale(intensity);
    for (const pool of this.stationLightPools) pool.setIntensityScale(intensity);
    const shadow = contactShadow(0, 76, {
      radius: 16, strength: 0.28,
      contactAlpha: settings.shadowEnabled ? profile.shadowAlpha : 0
    });
    this.playerShadowOuter.setAlpha(shadow.outer.alpha).setDepth(80);
    this.playerShadowMid.setAlpha(shadow.inner.alpha * 0.55).setDepth(80);
    this.playerShadowInner.setAlpha(shadow.inner.alpha).setDepth(80);
  }

  private interact(action: LobbyPoint['action']): void {
    if (action === 'weapon' || action === 'dye' || action === 'gear') {
      this.tutorial?.notifyStation(action);
    }
    if (action === 'start') {
      resetQueuedActions();
      this.scene.stop('UIScene');
      this.scene.start('GameScene');
    } else if (action === 'settings') {
      document.getElementById('open-settings')?.click();
    } else if (action === 'dye') {
      document.getElementById('open-dye-workbench')?.click();
    } else if (action === 'relic') {
      document.getElementById('open-relic-panel')?.click();
    } else if (action === 'weapon') {
      document.getElementById('open-weapon-panel')?.click();
    } else if (action === 'gear') {
      document.getElementById('open-gear-panel')?.click();
    }
  }
}
