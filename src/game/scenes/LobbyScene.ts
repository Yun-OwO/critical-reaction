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
import { InventoryUI } from '../ui/InventoryUI';
import { LightPool, PLAYER_LIGHT_POOL, createLightPoolTexture } from '../visual/LightPool';
import { WorldPostFx } from '../visual/WorldPostFx';
import { contactShadow } from '../visual/AoBaker';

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
  /** 游戏式背包（用户 2026-10-25：替代 HTML 装备库面板，Phaser 渲染）。 */
  private inventory: InventoryUI | null = null;
  /** update 复用：移动方向向量（避免逐帧分配）。 */
  private readonly tmpDir = new Phaser.Math.Vector2();
  /** update 复用：上帧交互提示文案（避免逐帧模板串分配）。 */
  private lastPromptText = '';
  private points: LobbyPoint[] = [];
  private selectedDye = 0;
  private lastDirection = new Phaser.Math.Vector2(1, 0);

  public constructor() {
    super('LobbyScene');
  }

  public create(): void {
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
    const pacer = (window as unknown as { __framePacer?: { setDivisor(n: number): void } }).__framePacer;
    pacer?.setDivisor(2);

    this.drawDiamondBoundary();
    this.createAtmosphere();
    this.createChemicDecorations();
    this.playLobbyBgm();
    this.createInteractionPoints();
    // 新手引导大厅段：武器架 → 染色台 → 装备库（战斗段在 GameScene 继续）
    this.tutorial = new TutorialController(this, 'lobby');
    this.tutorial.start();
    this.createPlayer();
    // roundPixels=false：取整跟随在非整数缩放下产生阶梯卡顿
    this.cameras.main.startFollow(this.player, false, 0.08, 0.08);
    // RESIZE 模式：视野随屏幕大小扩展
    const gameW = this.scale.game.config.width as number;
    const gameH = this.scale.game.config.height as number;
    this.scale.on('resize', this.onResize, this);
    this.createdW = this.scale.width;
    this.createdH = this.scale.height;
    this.relayoutQueued = false;
    {
      const cam = this.cameras.main;
      const scaleX = this.scale.width / gameW;
      const scaleY = this.scale.height / gameH;
      cam.setZoom(Math.max(scaleX, scaleY));
    }
    // 场景停止后移除 resize 监听（scale 管理器为游戏级，监听会跨场景残留）
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off('resize', this.onResize, this);
      this.tutorial?.destroy();
      this.tutorial = null;
    });
    this.prompt = this.add.text(this.cx, this.worldHeight - 60, '', {
      color: '#FDE047', fontFamily: FONT_STACK, fontSize: `${Math.round(20 * this.uiScale)}px`
    }).setOrigin(0.5).setDepth(9999);
    // 大厅左上角场景名与操作说明（与 4271574^ 一致）
    this.add.text(40 * this.uiScale, 40 * this.uiScale, '反应站 / LOBBY', {
      color: '#FFFFFF', fontFamily: FONT_STACK, fontSize: `${Math.round(24 * this.uiScale)}px`
    }).setDepth(9999).setScrollFactor(0);
    this.add.text(40 * this.uiScale, 78 * this.uiScale, isTouchDevice() ? '摇杆移动　E 交互' : 'WASD 移动　E 交互', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${Math.round(16 * this.uiScale)}px`
    }).setDepth(9999).setScrollFactor(0);
    this.cameras.main.fadeIn(1000, 7, 21, 34);
    this.worldPostFx = new WorldPostFx(this, () => this.syncLighting());
    // 环境雾（视差雾层）已整体移除（用户 m03170 第 1 条）：原本是 3 层共 24 个
    // ADD 大圆（半径 40–110）各自挂一条无限补间，是「地图上仍生成雾气」的来源。
  }

  private onResize(gameSize: Phaser.Structs.Size): void {
    const cam = this.cameras.main;
    if (!cam) return;
    const gameW = this.scale.game.config.width as number;
    const gameH = this.scale.game.config.height as number;
    const scaleX = gameSize.width / gameW;
    const scaleY = gameSize.height / gameH;
    cam.setZoom(Math.max(scaleX, scaleY));
    // 内部分辨率变化（全屏切换重算比例）：重建场景让 uiScale 文本按新比例生效。
    // FIT 下普通窗口缩放不改变内部分辨率，不会走到重启。
    if ((gameSize.width !== this.createdW || gameSize.height !== this.createdH) && !this.relayoutQueued) {
      this.relayoutQueued = true;
      this.time.delayedCall(0, () => this.scene.restart());
    }
  }

  public update(_time: number, delta: number): void {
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

    if (this.inventory?.isOpen) {
      // 背包打开时冻结大厅交互提示（E 再按一次关闭）
      if (Phaser.Input.Keyboard.JustDown(this.interactKey) || mobileInput.interactQueued) {
        mobileInput.interactQueued = false;
        this.inventory.close();
      }
      return;
    }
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

    // Light columns
    for (const xPos of [600, 1800]) {
      const column = this.add.rectangle(xPos, this.cy, 50, this.worldHeight, 0x06b6d4, 0.03)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({
        targets: column,
        alpha: { from: 0.02, to: 0.1 },
        scaleX: { from: 0.7, to: 1.4 },
        duration: 2800,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.inOut'
      });
    }
  }

  /** 大厅布景：Chemic 玻璃器皿稀疏散布、低视差压在地景之后（更远/背后），原尺寸不缩放。 */
  private createChemicDecorations(): void {
    const decos: { key: string; weight: number }[] = [
      { key: 'tex-flask', weight: 3 },
      { key: 'tex-beaker', weight: 2 }
    ];
    const totalW = decos.reduce((s, d) => s + d.weight, 0);
    const count = 4; // 稀疏（相对原 8 -50%）
    const a = this.worldWidth / 2;
    const b = this.worldHeight / 2;
    const decoPts: { x: number; y: number }[] = [];
    for (let i = 0; i < 300 && decoPts.length < count; i += 1) {
      let r = Math.random() * totalW;
      let pick = decos[0];
      for (const d of decos) { r -= d.weight; if (r <= 0) { pick = d; break; } }
      const x = Phaser.Math.Between(240, this.worldWidth - 240);
      const y = Phaser.Math.Between(240, this.worldHeight - 240);
      // 菱形地图内（|dx|/a+|dy|/b<=0.92）
      if (Math.abs(x - this.cx) / a + Math.abs(y - this.cy) / b > 0.92) continue;
      // 避开中心出生区
      if (Math.abs(x - this.cx) < 160 && Math.abs(y - this.cy) < 110) continue;
      // 不与已放置的重叠（最小间距 160，稀疏摆放）
      if (decoPts.some((p) => Phaser.Math.Distance.Between(p.x, p.y, x, y) < 160)) continue;
      const deco = this.add.image(x, y, pick.key)
        .setAlpha(0.35)
        .setScrollFactor(0.45) // 视差：压在地景之后，看起来更远/背后
        .setDepth(-1.5); // 位于地格之下，作背景
      this.tweens.add({
        targets: deco,
        y: y + 5,
        alpha: { from: 0.28, to: 0.45 },
        angle: { from: -5, to: 5 },
        duration: Phaser.Math.Between(2600, 4600),
        yoyo: true,
        repeat: -1,
        delay: i * 200,
        ease: 'Sine.inOut'
      });
      decoPts.push({ x, y });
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
      // 接地影（扁平合理，作用是让机身不像悬空）
      station.fillStyle(0x000000, 0.3);
      station.fillEllipse(scr.x, scr.y + 2, W * 1.35, 26);
      // 机身：圆角竖立矩形，深色底 + 功能色描边
      station.fillStyle(0x102f43, 0.95);
      station.fillRoundedRect(scr.x - W / 2, scr.y - H, W, H, { tl: 10, tr: 10, bl: 5, br: 5 });
      station.lineStyle(3, color, 0.9);
      station.strokeRoundedRect(scr.x - W / 2, scr.y - H, W, H, { tl: 10, tr: 10, bl: 5, br: 5 });
      // 屏幕窗口：内部的亮面，读作「这台机器在工作」
      station.fillStyle(color, 0.16);
      station.fillRoundedRect(scr.x - W * 0.34, scr.y - H * 0.88, W * 0.68, H * 0.46, { tl: 6, tr: 6, bl: 3, br: 3 });
      station.lineStyle(1.5, color, 0.55);
      station.strokeRoundedRect(scr.x - W * 0.34, scr.y - H * 0.88, W * 0.68, H * 0.46, { tl: 6, tr: 6, bl: 3, br: 3 });
      // 底座横条 + 顶部信号灯
      station.fillStyle(color, 0.28);
      station.fillRect(scr.x - W * 0.42, scr.y - 20, W * 0.84, 4);
      station.fillStyle(color, 0.9);
      station.fillCircle(scr.x, scr.y - H - 7, 4.5);

      // 站点图标：**1:1** 嵌在屏幕里（不再压扁）
      const iconSize = W * 0.62;
      const stationIcon = this.add.image(scr.x, scr.y - H * 0.64, point.icon)
        .setOrigin(0.5)
        .setDisplaySize(iconSize, iconSize)
        .setTint(color)
        .setAlpha(0.95)
        .setDepth(depthFromXZ(scr.depth, 2));
      this.tweens.add({
        targets: stationIcon,
        y: scr.y - H * 0.64 - 4,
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
      // 游戏式背包（Phaser 渲染）取代 HTML 装备库（用户 2026-10-25）
      if (!this.inventory) this.inventory = new InventoryUI(this);
      this.inventory.toggle();
      if (this.inventory.isOpen) this.prompt.setText('');
    }
  }
}
