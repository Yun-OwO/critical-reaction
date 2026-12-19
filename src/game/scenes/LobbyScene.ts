import Phaser from 'phaser';
import { dyes } from '../data/dyes';
import { equipDye, profileState } from '../state/ProfileState';
import { getSettings } from '../state/SettingsState';
import { getVisualProfile } from '../visual/quality';
import { projectXZ, depthFromXZ } from '../utils/projection';
import { isometricLatticeSegments } from '../world/lattice';
import { mobileInput, resetQueuedActions } from '../input/mobileInput';
import { computeFontScale, computeUiScale, currentViewportMetrics, designPxForCssPx, isTouchDevice, minReadableCssPx } from '../ui/uiScale';
import { SCENE_TRANSITION } from '../../ui/motion';
import { curtainUp } from '../../ui/sceneCurtain';
import { TutorialController } from '../tutorial/TutorialController';
import { BgmManager } from '../utils/BgmManager';
import { FONT_STACK } from '../visual/fontStack';
import { hudPlacement, hudStackedLineY } from '../visual/hudSpace';
import { LightPool, PLAYER_LIGHT_POOL, createLightPoolTexture } from '../visual/LightPool';
import { WorldPostFx } from '../visual/WorldPostFx';
import { contactShadow } from '../visual/AoBaker';
import { createStation } from '../visual/Stations';
import type { StationView } from '../visual/Stations';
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
  /** UI 几何缩放：只作用于布局（间距、面板占位），**不决定字号**（见 uiScale.computeUiScale）。 */
  private uiScale = 1;
  /** 字号缩放因子：只作用于文字，与 uiScale 分离；口径同 GameScene（uiScale.computeFontScale）。 */
  private fontScale = 1;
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
  /** 大厅六台柜体的构件句柄（揭幕/重排时统一取用）。 */
  private stationViews: StationView[] = [];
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
    // 先算缩放：文本字号走 this.fontScale，this.uiScale 只管布局（间距、hudPlacement 坐标）。
    // 真实缺陷：这两个值原先在 createInteractionPoints() **之后**才赋值，
    // 于是交互点标签读到的是初始值 1，字号补偿对它们完全不生效
    // （表现为「别的字变大了、地上的标签还是很小」）。
    this.computeScales();

    // 【帧率策略 2026-11-28 三轮修订（用户指令）】大厅与战斗共用同一帧上限：
    // 直接应用设置档位（30/45/60/90/120，0 = 无上限），不再有「大厅 ≤60」的夹取，
    // 也不再有「战斗限帧带进大厅」的问题——两处读的是同一个设置值。
    this.game.loop.setFPSLimit(getSettings().frameCap);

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
    // 交互提示必须钉在屏幕上：原实现放在世界坐标 (cx, worldHeight-60)，相机跟随玩家后
    // 几乎永远在视野外，等于没有提示。地图站名改成「靠近才出现」之后，这条提示是
    // 玩家识别交互点的唯一文字，必须真的可见。
    // 名称提示同样自适应（用户 2026-11-28）：目标是屏幕上约 13.5 CSS px，
    // 再按 designPxForCssPx 反算当前分辨率下的字号；物理解读下限兜底。
    // 这条提示已用 setScale(1/zoom) 抵消相机放大，所以换算不再乘 zoom。
    // 交互提示改为「从物体上方显示」（用户 2026-11-29：大厅文字提示和战斗地图保持一致）：
    // 不再钉在屏幕底部，而是挂在最近交互站点头顶——与战斗地图 StationView 标签同一条规则。
    // 世界内文字跟随站点移动，字号仍走 fontScale（与 station.label 同一套换算）。
    const promptMetrics = currentViewportMetrics(this.scale.width, this.scale.height, isTouchDevice());
    const promptCss = Math.max(13.5, promptMetrics.touch ? minReadableCssPx(promptMetrics) : 0);
    this.prompt = this.add.text(0, 0, '', {
      color: '#FDE047', fontFamily: FONT_STACK,
      fontSize: `${Math.round(designPxForCssPx(promptMetrics, promptCss))}px`,
      letterSpacing: Math.max(1, Math.round(designPxForCssPx(promptMetrics, 0.8)))
    }).setOrigin(0.5, 1).setDepth(9999);
    // 大厅左上角场景名与操作说明。位置必须过 hudPlacement()：本场景相机是放大的
    // （cameraZoomFor ≈1.22），scrollFactor(0) 只抵消滚动不抵消缩放，直接按屏幕
    // 坐标摆会在真机上被推到画面外（用户 m05393：左上角文字被裁掉）。
    const titleHud = hudPlacement(this, 40 * this.uiScale, 40 * this.uiScale);
    const titleText = this.add.text(titleHud.x, titleHud.y, '反应站 / LOBBY', {
      color: '#FFFFFF', fontFamily: FONT_STACK, fontSize: `${Math.round(24 * this.fontScale)}px`
    }).setScale(titleHud.scale).setDepth(9999).setScrollFactor(0);
    // 第二行的纵向位置必须跟随第一行的实际行盒：字号走 fontScale（触屏最大 2.4×），
    // 若间距仍固定 38*uiScale，字长大而间距不变，两行就叠在一起（#80 reviewer）。
    // 间距统一走 hudStackedLineY()，与战斗 HUD 共用同一实现（桌面回退 38*uiScale，逐像素不变）。
    const hintHud = hudPlacement(
      this,
      40 * this.uiScale,
      hudStackedLineY(40 * this.uiScale, this.uiScale, titleText.height),
    );
    this.add.text(hintHud.x, hintHud.y, isTouchDevice() ? '摇杆移动　E 交互' : 'WASD 移动　E 交互', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${Math.round(16 * this.fontScale)}px`
    }).setScale(hintHud.scale).setDepth(9999).setScrollFactor(0);
    this.worldPostFx = new WorldPostFx(this, () => this.syncLighting());
    if (this.revealPending) {
      // 顺序要紧：WorldPostFx 构造时会立刻 syncLighting()，那一步会按设置写回
      // 环境光 / 光池 / 接触影的 alpha —— 必须等它跑完再记基线、压到 0。
      this.collectRevealGroups(floorStart, floorEnd, propsStart, propsEnd, playerStart, playerEnd, hudStart);
      this.hideRevealGroups();
      this.beginReveal();
    } else {
      // 淡入参数交给 SCENE_TRANSITION：与 GameScene 的淡出同色同时长口径
      // （用户 m07910 第 2 条「回大厅过渡突兀」——原来是 fadeIn(1000, 7,21,34)
      // 对上 fadeOut(900, 10,14,26)，两端颜色差一档）。
      this.cameras.main.fadeIn(SCENE_TRANSITION.in, SCENE_TRANSITION.color.r, SCENE_TRANSITION.color.g, SCENE_TRANSITION.color.b);
    }
    // 战斗 → 大厅：GameScene 在幕布全黑时才切场景，这里把幕布抬起来。
    // 相机 fadeIn（760ms）与幕布抬起（560ms）同一个颜色、同时开始，
    // 读作一次连续的淡入而不是「黑屏 → 大厅弹出」（用户 2026-11-29）。
    // 非战斗来源（首屏揭幕/开发直开）时幕布本来就是透明的，这里等价于空操作。
    void curtainUp(560);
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
    // cameraZoomFor，否则 onResize / 相机缩放的既定视场会被改掉。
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
    // 只报站名，不报功能说明（用户 2026-11-28：地图文字太多破坏沉浸感）；
    // 具体作用留给教程与面板。提示挂在站点头顶（与战斗地图一致），无目标时清空。
    const promptText = nearest ? `${nearest.label}　[E]` : '';
    if (promptText !== this.lastPromptText) {
      this.lastPromptText = promptText;
      this.prompt.setText(promptText);
    }
    if (nearest) {
      // 头顶锚点：站点落点 scr.y 上方约一个装置高（与 createInteractionPoints 的
      // station y = scr.y - 66 对齐），文字 origin(0.5,1) 贴在图标上沿。
      const station = this.stationViews[this.points.indexOf(nearest)];
      const anchorY = station ? station.y - 96 : nearest.y - 150;
      this.prompt.setPosition(nearest.x, anchorY);
      this.prompt.setVisible(true);
    } else {
      this.prompt.setVisible(false);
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
    // 二者同源：同一份视口指标分别喂给几何缩放与字号缩放（契约见 uiScale.computeUiScale）。
    const metrics = currentViewportMetrics(this.scale.width, this.scale.height, isTouchDevice());
    this.uiScale = computeUiScale(metrics);
    this.fontScale = computeFontScale(metrics);
  }

  /**
   * 大厅六台「柜子」。
   *
   * 为什么重做（用户 m07910「交互点立体化覆盖不全，大厅各个『柜子』…未重做」）：
   * 上一轮只把局内三台设备换成了棱柱语言，大厅仍是**正面矩形 + 一圈描边**的立式
   * 终端——同一款游戏里两套画法并存，大厅反而像没做完的那半边。
   *
   * 现在大厅与局内共用 `createStation`：同一套深海军蓝体块、同一个左上主光
   * （顶面最亮 / 左前中调 / 右前最暗）、同一套 MULTIPLY 接地影。
   *
   * 深度：大厅玩家深度是 `depthFromXZ(y, 100)`（随 y 变），不是局内那个固定 100，
   * 所以这里传 `depthBase` 让装置与玩家走同一公式自然排序，不需要每帧切带。
   * 大厅的柜子不阻挡（`blocking: false`）：交互半径 150 已经足够「走到跟前」，
   * 把六台机器变成墙会让大厅变成一个迷宫。
   */
  private createInteractionPoints(): void {
    this.stationLightPools = [];
    this.stationViews = [];
    const lightTexture = createLightPoolTexture(this);
    const defs: Array<{
      wx: number; wz: number; label: string; radius: number;
      action: LobbyPoint['action']; icon: string; tone: 'cyan' | 'gold';
    }> = [
      { wx: 0, wz: -320, label: '反应核心', radius: 160, action: 'start', icon: 'tex-flask', tone: 'gold' },
      { wx: -520, wz: 0, label: '染色工作台', radius: 150, action: 'dye', icon: 'tex-beaker', tone: 'cyan' },
      { wx: -260, wz: 200, label: '遗物展示柜', radius: 150, action: 'relic', icon: 'chem-lattice', tone: 'cyan' },
      { wx: 260, wz: 200, label: '武器架', radius: 150, action: 'weapon', icon: 'chem-polymer', tone: 'cyan' },
      { wx: 0, wz: 320, label: '装备库', radius: 150, action: 'gear', icon: 'chem-molecule', tone: 'cyan' },
      { wx: 520, wz: 0, label: '设置终端', radius: 150, action: 'settings', icon: 'chem-burette', tone: 'cyan' },
    ];

    this.points = defs.map((def) => {
      const { x, y } = this.toScreen(def.wx, def.wz);
      return { ...def, x, y };
    });

    this.points.forEach((point) => {
      const scr = this.toScreen(point.wx, point.wz);
      const color = point.action === 'start' ? 0xfde047 : 0x67e8f9;
      const rx = 80;
      const ry = rx * 0.52;

      // 地面光池（扁平在这里是对的：它是**投在地上的光**，不是物件本身）。
      const outerGlow = this.add.ellipse(scr.x, scr.y, rx * 2.8, ry * 2.8, color, 0.05)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(depthFromXZ(scr.depth, -2));
      this.tweens.add({
        targets: outerGlow,
        alpha: { from: 0.03, to: 0.12 },
        duration: 2200,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut',
      });

      this.stationLightPools.push(new LightPool(this, lightTexture, scr.x, scr.y, {
        ...PLAYER_LIGHT_POOL, color, radius: 180, intensity: 0.2,
      }));

      const station = createStation(this, {
        x: scr.x,
        y: scr.y - 66,
        title: point.label,
        tone: point.action === 'start' ? 'gold' : 'cyan',
        blocking: false,
        ticks: true,
        width: 96,
        height: 132,
        iconSize: 46,
        depthBase: depthFromXZ(scr.y, 100),
        // 图标沿用原纹理（战斗地物移除后转作交互点图标），不走 ICON_PATHS 烘焙表。
        customIcon: (scene, ix, iy, size, tint) => scene.add.image(ix, iy, point.icon)
          .setDisplaySize(size, size)
          .setTint(tint)
          .setAlpha(0.95),
      }, null);

      // 大厅没有 FxKit（那是局内战斗的驱动器），呼吸直接走场景 tween。
      this.tweens.add({
        targets: station.icon,
        y: ((station.icon as Phaser.GameObjects.Image).y ?? 0) - 3,
        duration: 1800,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut',
      });
      // 世界内文字只走字号缩放 fontScale（computeFontScale），不走几何 uiScale——
      // 后者只管布局。基准沿用 16：它是内部分辨率下的设计像素，桌面端 16*fontScale
      // 恒等于原 16*uiScale（非触屏 fontScale===uiScale），触屏端才额外吃到可读性下限；
      // 大厅相机放大约 1.22 对世界内文字与 uiScale 同等生效，不改变基准换算，故不除 zoom。
      station.label.setFontSize(Math.round(16 * this.fontScale));
      // 大厅是「地图」，不是说明牌（用户 2026-11-28）：站名不常驻，
      // 靠近时由头顶交互提示报出「站名 [E]」（2026-11-29 与战斗地图一致），
      // 远处只留图标与地面光池。
      station.label.setVisible(false);

      this.stationViews.push(station);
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
