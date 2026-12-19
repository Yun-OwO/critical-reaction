import Phaser from 'phaser';
import { on } from '../events/EventBus';
import { gameState, playerEnergyRatio, playerTotalCharge } from '../state/GameState';
import { mobileInput, resetMobileInput } from '../input/mobileInput';
import { degradedTextureKeys } from '../utils/TextureGuard';
import { getWeapon } from '../data/weapons';
import { ROOM_THEMES, getLayerName } from '../data/rooms';
import {
  INDICATOR_MARGIN,
  planOffscreenIndicators
} from '../visual/offscreenIndicators';
import type { IndicatorCandidate, IndicatorSpec, ScreenIndicator } from '../visual/offscreenIndicators';
import { P } from '../../config/params';
import type { RoomDef } from '../data/rooms';
import { BASE_COLORS, STATE_COLORS, hexString } from '../visual/palette';
import { computeHealthBarGeometry } from '../ui/hudHealthBar';
import { describeElectronState } from '../combat/electronState';
import { computeShieldCap } from '../combat/shield';
import { SCHOOL_COLORS, SCHOOL_NAMES, RARITY_LABELS, SLOT_NAMES, boonRarityValue, getBoonDef } from '../data/upgrades';
import { iconTextureKey } from '../visual/IconBaker';
import { resolveIconName } from '../visual/iconPaths';
import { getSettings } from '../state/SettingsState';
import { describeLoad } from '../combat/load';
import { HUD_FONT, bakeHudBitmapFont } from '../visual/bitmapFont';
import { HudCache, buildHudSignature } from '../ui/HudCache';
import { composeTempStateLabel } from '../../ui/hudSnapshot';
import { APP_VERSION } from '../version';
import {
  computeGeometryScale,
  computeTouchControlLayout,
  computeFontScale,
  computeUiScale,
  currentViewportMetrics,
  hudMaxWidth,
  hudRightEdge,
  isTouchDevice,
  readSafeAreaInsets,
  type TouchControlLayout
} from '../ui/uiScale';

let persistentTouchEnabled = false;

/** 仅是值变化时才 setText（Phaser Text.setText 会无条件重光栅化画布，每帧调用是严重 CPU 浪费）。 */
/** 温度→颜色连续渐变（用户 2026-10-25）：档位锚点间 RGB 线性插值。 */
export function tempColorAt(temp: number): number {
  const stops: Array<[number, number]> = [
    [0, STATE_COLORS.tempCold],
    [20, STATE_COLORS.tempStable],
    [60, STATE_COLORS.tempOverheat],
    [80, STATE_COLORS.tempCritical],
    [95, STATE_COLORS.tempMeltdown],
    [100, STATE_COLORS.tempMeltdown]
  ];
  const t = Phaser.Math.Clamp(temp, 0, 100);
  for (let i = 1; i < stops.length; i += 1) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      const lerp = (a: number, b: number): number => Math.round(Phaser.Math.Linear(a, b, k));
      return (lerp((c0 >> 16) & 0xff, (c1 >> 16) & 0xff) << 16)
        | (lerp((c0 >> 8) & 0xff, (c1 >> 8) & 0xff) << 8)
        | lerp(c0 & 0xff, c1 & 0xff);
    }
  }
  return STATE_COLORS.tempMeltdown;
}

function setTextSafe(text: Phaser.GameObjects.Text | Phaser.GameObjects.BitmapText, value: string): void {
  if (text.text !== value) text.setText(value);
}

/**
 * 颜色写入。`Text` 走 `style.color`，`BitmapText` 走 tint —— 后者只能整体染色，
 * 正好覆盖 HUD 读数「单一颜色」的用法（见 visual/bitmapFont.ts 的说明）。
 */
function setColorSafe(text: Phaser.GameObjects.Text | Phaser.GameObjects.BitmapText, value: string): void {
  if (text instanceof Phaser.GameObjects.BitmapText) {
    const tint = parseInt(value.replace('#', ''), 16);
    if (text.tintTopLeft !== tint) text.setTint(tint);
    return;
  }
  if (text.style.color !== value) text.setColor(value);
}

/** UIScene 访问 GameScene 运行时数据的最小接口（避免循环依赖）。 */
interface GameSceneRef {
  enemies: { view: { visible: boolean; x: number; y: number } }[];
  boss: { view: { visible: boolean; x: number; y: number }; phase: number; config: { name: string; color: number } } | null;
  roomDoors: { x: number; y: number; target: RoomDef }[];
  /** 祝福交互点（掉落/祭坛）：屏外时给一支金色小箭头，和出口门同一套指示器。 */
  boonPickup?: { glow: { visible: boolean; x: number; y: number } } | null;
  scene: Phaser.Scenes.ScenePlugin;
  /** 熔毁倒计时剩余秒数（温度 <95 时恒为满值 15，UI 据此判断是否显示读秒）。 */
  meltdownSecondsLeft?: number;
  /** 当前护盾上限（点数）：护盾条按此归一，避免以固定电子数误判满盾。 */
  shieldCapPoints?: number;
}

/** 温度状态分段（设计文档 §6.1 温度标度，色值取自 STATE_COLORS）。 */
const TEMP_STATES = [
  { max: 20, label: '低温', color: hexString(STATE_COLORS.tempCold) },
  { max: 60, label: '稳定', color: hexString(STATE_COLORS.tempStable) },
  { max: 80, label: '过热', color: hexString(STATE_COLORS.tempOverheat) },
  { max: 95, label: '临界', color: hexString(STATE_COLORS.tempCritical) },
  { max: 101, label: '熔毁', color: hexString(STATE_COLORS.tempMeltdown) }
];

/** HUD 脉冲通道（与 GameScene 的 hud-pulse 事件载荷一致）。 */
type HudPulseChannel = 'ehp' | 'shield' | 'electron' | 'sample' | 'temperature' | 'danger';

/** 护盾段配色（用户 m18021 第 4 条：从填充末端往回延伸的较浅色条）。 */
const SHIELD_DOT_COLOR = 0xfbbf24;

export class UIScene extends Phaser.Scene {
  private freeElectronText!: Phaser.GameObjects.Text;
  private bossNameText!: Phaser.GameObjects.Text;
  /** 当前武器名（换武器/进场时短暂出现，随后淡出——用户 2026-11-28：地图文字太多）。 */
  private weaponValText!: Phaser.GameObjects.Text;
  /** 定位读数（层 · 房间）：换房/换波时出现数秒后淡出，不常驻。 */
  private locationText!: Phaser.GameObjects.Text;
  /** 定位读数上一次写入的内容：变化才重新显示并启动淡出。 */
  private lastLocationText = '';
  /** 武器名上一次写入的内容：变化才重新显示并启动淡出。 */
  private lastWeaponText = '';
  /** 波次读数后缀（'波 1/2'）；非波次房间为空。与定位读数同一行，避免多一行文字。 */
  private locationSuffix = '';
  /** 哈迪斯式紧凑数值：电子数 / 模式芯片 / 右下样本负载催化 */
  private electronValText!: Phaser.GameObjects.BitmapText;
  private modeChipText!: Phaser.GameObjects.Text;
  /** 局内样本读数（常驻）。 */
  private couponText!: Phaser.GameObjects.BitmapText;
  private sampleValText!: Phaser.GameObjects.BitmapText;
  private loadValText!: Phaser.GameObjects.BitmapText;
  private catalValText!: Phaser.GameObjects.BitmapText;
  /** 祝福图标芯片列（左缘）：菱形底 + 图标 + 等级徽标 */
  private boonChipLayer!: Phaser.GameObjects.Container;
  private boonChipKey = '';
  /** 详情卡片层（点击左缘祝福芯片展开）。 */
  private boonDetailLayer!: Phaser.GameObjects.Container;
  /** 当前展开详情的祝福 id；null = 未展开。 */
  private boonDetailId: string | null = null;
  /** 打开详情的那颗芯片的屏幕 Y（卡片与它垂直对齐）。 */
  private boonDetailY = 0;
  private hudRightVal = 0;
  /**
   * HUD 缓存纹理（渲染重构 M2）：静态面板部件收进一张 DynamicTexture，
   * 显示层只剩 1 个 Image。脏标记由 refresh() 的签名比对驱动。
   * 留在缓存外的：逐帧动画/重画件、交互件、渐晕与电子核心（见 HudCache 注释）。
   */
  private hudCache!: HudCache;
  /** 上帧的 HUD 签名（值变 ⇔ 画面必变才重画缓存）。 */
  private hudSig = '';
  /** 开发者调试叠层：右上角 FPS / 敌人数 / 碰撞箱状态（设置面板「开发者」页开关） */
  private devOverlayText!: Phaser.GameObjects.Text;
  /** 叠层文本上次重画的时刻（毫秒）—— 见 updateDevOverlay 里的节流说明。 */
  private devOverlayTextAt = 0;
  /** HUD 连续数值（温度/冷却读秒）上次重画的时刻（毫秒）—— 见 refresh 里的节流说明。 */
  private hudTextAt = 0;
  /** 帧计数（%3）：屏外指示器每 3 帧重画一次的分频器。 */
  private indicatorFrame = 0;
  /** 温度计内净高（px）：填充直接设高度用（勾线化后不再 scaleY）。 */
  private thermoH = 1;
  private tempLabel!: Phaser.GameObjects.BitmapText;
  private tempStateLabel!: Phaser.GameObjects.Text;
  /** 清房升温披露（"+N°"）：本房清空到下一房清空前显示，见 on('room') 监听。 */
  private pacingRiseToShow: number | null = null;
  // ---- 连续血条（用户 m18021 第 4 条：外框=上限、填充=当前血量、浅色段=护盾）----
  /** 血条绘制器：动态件，不进 hudCache（DynamicTexture 只在脏时重画），每帧 clear 后重画。 */
  private hpBarGfx!: Phaser.GameObjects.Graphics;
  /** 血条锚点与高度（create 里定，refresh 用）。 */
  private barX = 0;
  private barY = 0;
  private barH = 0;
  /** 屏宽封顶后的外框最大长度（px）：refresh 里交给 computeHealthBarGeometry 夹紧。 */
  private barMaxW = 0;

  /** 电子态（§2.1）：与攻击模式无关，由价电子亏损/自由电子持有量推导。 */
  /** 染料槽图形化（§14.5）：主/副/底 三个色块 + 纯度。 */
  // ---- 温度计 ----
  private tempFillGfx!: Phaser.GameObjects.Graphics;
  /** 温度填充矩形（绝对坐标，refresh 里按 ratio/color 变化重画）。 */
  private thermoRect!: { x: number; bottom: number; w: number; h: number };
  private tempDrawnRatio = -1;
  private tempDrawnColor = -1;
  private tempTicks!: Phaser.GameObjects.Graphics;
  // ---- Boss 血条 ----
  private bossBarBg!: Phaser.GameObjects.Rectangle;
  private bossBarFill!: Phaser.GameObjects.Rectangle;
  private bossPhasePips: Phaser.GameObjects.Arc[] = [];
  // ---- 全屏层 ----
  private vignette!: Phaser.GameObjects.Image;
  private dangerVignette!: Phaser.GameObjects.Image;
  /** 受伤红闪：剩余秒数 / 总时长 / 峰值 alpha，见 flashDamage()。 */
  private hurtFlashTimer = 0;
  private readonly hurtFlashSeconds = 0.7;
  private readonly hurtFlashPeak = 0.65;
  /** 受击全屏红闪层：独立 ADD 矩形，不依赖低 alpha 的危险渐晕（m17275）。 */
  private hurtFlashOverlay!: Phaser.GameObjects.Rectangle;
  private indicatorGfx!: Phaser.GameObjects.Graphics;
  private touchControls: Phaser.GameObjects.GameObject[] = [];
  private unlisten: Array<() => void> = [];
  /** GameScene → HUD 的脉冲广播（hud-pulse）：飘字全部删除后，反馈改为读数弹动。 */
  private readonly onHudPulse = (payload: unknown): void => {
    const p = payload as { channel?: HudPulseChannel; dir?: number };
    if (p?.channel) this.pulseHud(p.channel, p.dir ?? 1);
  };
  private joystickBase!: Phaser.GameObjects.Arc;
  private joystickThumb!: Phaser.GameObjects.Arc;
  private joystickPointerId = -1;
  private attackPointerId = -1;
  private isMobile = false;
  /** 触摸控件布局：HUD 避让与控件摆放共用同一份数据，保证两者不会互相遮挡。 */
  private controlLayout: TouchControlLayout | null = null;
  /** 攻击按钮（特殊攻击蓄力/触发反馈用）。 */
  private attackBtnCircle!: Phaser.GameObjects.Arc;
  /** 移动端冲刺按钮：冷却中压暗（原「冲刺就绪」文字的唯一替代反馈）。 */
  private dashBtnCircle: Phaser.GameObjects.Arc | null = null;
  private dashBtnText: Phaser.GameObjects.Text | null = null;
  private attackBtnText!: Phaser.GameObjects.Text;
  /** UI 几何缩放因子：1920 宽设计稿基准。内部分辨率随设备缩小时等比缩放，
   *  保证控件在屏幕上的实际大小与贴边位置恒定（移动端画布更小，不缩放会显示过大且错位）。 */
  private s = 1;
  /** 字号缩放因子（只作用于文字，与几何分离；见 uiScale.computeFontScale）。 */
  private fs = 1;
  /** 动作控件专用缩放：只按设计稿等比，不含移动端可读性补偿，保持控件原有尺寸手感。 */
  private touchScale = 1;
  /** create 时的内部分辨率：resize 事件用它判断比例是否真的变了（FIT 窗口缩放不改变内部分辨率） */
  private createdW = 0;
  private createdH = 0;
  /** 防止 resize 风暴中重复排队重启 */
  private relayoutQueued = false;

  public constructor() {
    super('UIScene');
  }

  public create(): void {
    // 兜底：hud-mono 位图字体由 BootScene.preload 烘焙，正常路径到这里一定已就绪。
    // 但 UIScene 的生命周期由别的场景 launch，一旦将来有人调换启动顺序（或官方模板
    // 改成 UIScene 先起），缺字体的表现是「读数对象根本没建出来」——静默且难查。
    // bakeHudBitmapFont 幂等，就绪时只做一次 has() 判断。
    bakeHudBitmapFont(this);
    // UIScene 会被 LobbyScene 与 GameScene 各 launch 一次，同一实例的 create 会重复执行，
    // 而这些数组/指针字段不会随 shutdown 复位。若不显式清空，会累积上一轮已销毁的显示对象，
    // 之后 refreshDyeChips 等对其调用 setText 会因 canvas 已释放抛异常（drawImage of null），
    // 该异常会让 Phaser 主循环的下一帧不再排队，表现为整局画面永久冻结。
    this.touchControls = [];
    this.bossPhasePips = [];
    this.bossMaxElectrons = 0;
    this.unlisten = [];
    this.joystickPointerId = -1;
    this.attackPointerId = -1;
    this.isMobile = isTouchDevice();
    const W = this.scale.width;
    const H = this.scale.height;
    // 移动端屏幕小、PPI 高：等比缩放后文字会小到不可读，需按实际 CSS 像素密度补偿放大
    const metrics = currentViewportMetrics(W, H, this.isMobile);
    const s = this.s = computeUiScale(metrics);
    const fs = this.fs = computeFontScale(metrics);
    // 动作控件不参与可读性补偿：放大后会挤占战场并破坏原有操作手感
    this.touchScale = computeGeometryScale(metrics);
    // 控件布局先于 HUD 计算：HUD 的右下元素需要知道按钮组占据到哪里才能避让
    this.controlLayout = computeTouchControlLayout(metrics, this.touchScale, readSafeAreaInsets());
    this.createdW = this.scale.width;
    this.createdH = this.scale.height;
    this.relayoutQueued = false;
    // 内部分辨率变化（全屏切换重算比例）时重建全部 HUD/控件，让布局按新比例生效
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onGameResize, this);

    // ---- 全屏渐晕（静态暗角 + 动态危险红晕）：预烘焙成贴图，避免每帧重画描边环 ----
    this.vignette = this.buildVignette('ui-vignette', 0x020810, 0.016, 7).setDepth(1);
    this.dangerVignette = this.buildVignette('ui-danger-vignette', 0xff2040, 0.05, 6).setDepth(2);
    this.dangerVignette.setAlpha(0);

    // 受击红闪：独立的整屏 ADD 红层。
    // 危险渐晕的贴图 alpha 只有 0.05–0.16，再乘 hurtFlashPeak 后有效不透明度 ≈0.03，
    // 几乎看不见（m17275）；这里另起一层，峰值直接可见。
    this.hurtFlashOverlay = this.add.rectangle(W / 2, H / 2, W, H, 0xff2a3c, 1)
      .setAlpha(0)
      .setDepth(2.6)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setScrollFactor(0);

    // ---- 屏幕外单位指示器 ----
    this.indicatorGfx = this.add.graphics().setDepth(3);

    // ---- HUD 缓存纹理（M2）：以下登记进缓存的部件不再各占一个显示对象 ----
    // 深度 11.9：压住渐晕(1,2)/指示器(3)，让位给逐帧的电子核心(11–16)。
    // 逐帧动画件（温度状态标签、事件横幅、电子增量、武器提示）不进缓存。
    this.hudCache = new HudCache(this, 'ui-hud-cache', W, H, 11.9);
    const hc = this.hudCache;

    // ---- 左下：连续血条（生命读数）+ 价电子 + 自由电子 ----
    // 宽度按屏宽封顶：移动端 s 最高 1.6 倍，若把 340 直接乘上去，
    // 长条会连同右侧的读数一起顶出屏幕。字变大是为可读性，
    // 但元素占位必须按屏宽封顶（见 hudMaxWidth 注释）。
    const maxBarW = hudMaxWidth((this.isMobile ? 330 : 430) * s, W, this.isMobile ? 0.42 : 0.3);
    this.barMaxW = maxBarW;
    this.barX = 40 * s;
    // 底部状态栏**固定贴屏幕下沿**（用户指令 2026-10-17）。
    // 原实现让 barY 跟随摇杆位置上下浮动：同一局里只要摇杆半径或触控布局有变化，
    // 这一整组元素就会整体位移；现在只按屏幕高度定位置，行数变化不影响其它锚点。
    this.barY = H - 66 * s;
    this.barH = 34 * s;
    // 用户 m18021 第 4 条：连续血条取代 12 槽电子点阵 —— 外框长度 = 血量上限、
    // 填充 = 当前血量、护盾 = 从填充末端往回延伸的浅色段。它是逐帧重画的动态件，
    // **不能进 hudCache**（DynamicTexture 只在脏时重画），故用独立 Graphics：
    // 每帧 clear 后重画，成本近似原来的点阵。几何见 ui/hudHealthBar.ts。
    this.hpBarGfx = this.add.graphics().setPosition(this.barX, this.barY).setDepth(11);

    // ---- 电子读数行（价电子 / 模式芯片 / 样本）----
    // 左下角的电子轨道核心已整体移除（用户 2026-10-31），这一行原本挂在核心
    // 右侧、悬在血条上方；现在直接贴血条上缘左对齐，原 `coreR + N*s` 的偏移
    // 改写成固定 `N*s`，既不留空洞也不会顶到血条右侧的血量读数。
    const hudX = this.barX + 8 * s;
    const hudY = this.barY - 34 * s;
    // 哈迪斯式紧凑数值：图标+数值（细节全部收进状态面板 ☰）
    this.electronValText = hc.add(this.add.bitmapText(hudX, hudY, HUD_FONT, '', Math.round(20 * fs))
      .setOrigin(0, 0.5).setDepth(12).setTint(0xffffff));
    this.modeChipText = hc.add(this.add.text(hudX + 84 * s, hudY, '', {
      color: '#FF8A4C', fontFamily: 'monospace', fontSize: `${Math.round(18 * fs)}px`, fontStyle: 'bold'
    }).setOrigin(0, 0.5).setDepth(12));

    // 样本读数（局内货币）：必须常驻可见，否则整个投资闭环玩家算不清账。
    // 放在模式芯片正下方，不挤占温度计那一列。
    this.couponText = hc.add(this.add.bitmapText(hudX + 84 * s, hudY + 26 * s, HUD_FONT, '', Math.round(16 * fs))
      .setOrigin(0, 0.5).setDepth(12).setTint(0x67e8f9));

    // dashText 已删除（用户 2026-10-31：左下「冲刺就绪」文字移除）。
    // 冲刺是否可用改由移动端冲刺按钮的透明度表达（见 buildTouchControls 的 dashBtn），
    // 桌面端不再有常驻文字提示——冷却时长本身在状态面板里。

    // 右下染料槽芯片已移除（v0.2.2：进化等级改由状态面板与主槽徽标呈现）

    // ---- 右侧：温度计（设计文档 §14.4）----
    const thermoX = W - 44 * s;
    const thermoTop = 140 * s;
    // 触屏端温度计必须停在按钮组（E/☰）之上（thermoBottomMax 已含下方温度态文字的空间）；
    // 极矮屏上可缩到 64，仍优先保证不与按钮重叠
    const thermoNatural = Math.min(320 * s, H * 0.42);
    const thermoBottomLimit = this.isMobile && this.controlLayout
      ? Math.min(thermoTop + thermoNatural, this.controlLayout.thermoBottomMax)
      : thermoTop + thermoNatural;
    const thermoH = Phaser.Math.Clamp(thermoBottomLimit - thermoTop, 64 * s, thermoNatural);
    const thermoBottom = thermoTop + thermoH;
    // 勾线语言（与左下 EHP 组一致）：弱底 + 亮描边框；填充低透明 + 同色描边。
    // 温度填充改**直接设高度**（原 scaleY 缩放会把描边竖向拉变形）。
    this.thermoH = thermoH;
    hc.add(this.add.rectangle(thermoX - 2 * s, thermoTop - 2 * s, 22 * s, thermoH + 4 * s, 0x06131e, 0.5)
      .setStrokeStyle(1.5, 0x3d7ea6, 0.95).setDepth(9).setOrigin(0, 0));
    hc.add(this.add.rectangle(thermoX, thermoTop, 18 * s, thermoH, 0x0b1e2d, 0.35)
      .setStrokeStyle(1, 0x3d7ea6, 0.45)
      .setOrigin(0, 0).setDepth(10));
    // 温度填充改 **Graphics 画纯矩形**（用户 2026-10-25：不要斜线只留矩形边框）：
    // 原 Rectangle Shape 在 DynamicTexture.draw 下被渲染成斜线（几何数据正常、
    // 渲染结果错误，真机实证），且 origin(0,1)+height 的组合观感上下颠倒。
    // Graphics.fillRect 用绝对坐标，方向与形状完全确定。
    this.tempFillGfx = hc.add(this.add.graphics().setDepth(11));
    this.thermoRect = { x: thermoX + 2 * s, bottom: thermoBottom - 2 * s, w: 14 * s, h: thermoH - 4 * s };
    this.tempTicks = hc.add(this.add.graphics().setDepth(12));
    for (const t of [40, 60, 80, 95]) {
      const ty = thermoBottom - (thermoH - 4 * s) * (t / 100);
      const major = t === 80 || t === 95;
      this.tempTicks.lineStyle(major ? 2 : 1, major ? 0xff4d6d : 0x67e8f9, major ? 0.9 : 0.4);
      this.tempTicks.beginPath();
      this.tempTicks.moveTo(thermoX - (major ? 8 : 4) * s, ty);
      this.tempTicks.lineTo(thermoX + 18 * s + (major ? 8 : 4) * s, ty);
      this.tempTicks.strokePath();
    }
    // 温度读数用位图字体（纯数字 + °）；状态标签含中文，仍走 Text。
    this.tempLabel = hc.add(this.add.bitmapText(thermoX + 9 * s, thermoTop - 26 * s, HUD_FONT, '', Math.round(14 * fs))
      .setOrigin(0.5).setDepth(12).setTint(0x67e8f9));
    // 温度状态标签**不进缓存**：≥80° 时有逐帧 alpha 脉冲（"快炸了"的节奏感），
    // 缓存会把它冻成静止帧。
    this.tempStateLabel = this.add.text(thermoX + 9 * s, thermoBottom + 8 * s, '', {
      color: '#5CFFB1', fontFamily: 'monospace', fontSize: `${Math.round(12 * fs)}px`
    }).setOrigin(0.5).setDepth(12);

    // ---- 顶部：Boss 血条 ----
    // 两侧各留 160*s 的对称余量；窄屏上 W-320*s 会退化成负数或极小值，
    // 故再按屏宽比例封一个下限，保证血条在窄屏上仍然可读。
    const bossBarW = Math.max(Math.min(620 * s, W - 320 * s), W * 0.42);
    this.bossNameText = hc.add(this.add.text(W / 2, 56 * s, '', {
      color: '#E0AAFF', fontFamily: 'monospace', fontSize: `${Math.round(16 * fs)}px`, fontStyle: 'bold'
    }).setOrigin(0.5).setDepth(12).setVisible(false));
    this.bossBarBg = hc.add(this.add.rectangle(W / 2, 82 * s, bossBarW, 14 * s, 0x06131e, 0.8)
      .setStrokeStyle(1.5, 0x9d4edd, 0.95).setDepth(11).setOrigin(0.5, 0).setVisible(false));
    this.bossBarFill = hc.add(this.add.rectangle(W / 2 - bossBarW / 2 + 2, 82 * s + 2, bossBarW - 4, 10 * s, 0x9d4edd, 1)
      .setOrigin(0, 0).setDepth(12).setVisible(false));
    for (let i = 0; i < 3; i += 1) {
      const pip = hc.add(this.add.circle(W / 2 - 24 * s + i * 24 * s, 104 * s, 5 * s, 0x9d4edd, 0.25)
        .setStrokeStyle(1.5, 0xe0aaff, 0.9).setDepth(12).setVisible(false));
      this.bossPhasePips.push(pip);
    }

    // ---- 瞬时读数（不是飘字，也不常驻）----
    // 用户 2026-11-28：地图上的文字太多破坏沉浸感。定位/武器名只在**变化时**出现
    // 3~4 秒再淡出，其余时间画面里不保留这两行字；信息仍可在状态面板里查。
    // 这两件不放进 HudCache：缓存会把 alpha 冻在盖章那一刻，淡出需要逐帧改透明度。
    this.locationText = this.add.text(40 * s, 22 * s, '', {
      color: '#9FD8E8', fontFamily: 'monospace', fontSize: `${Math.round(13 * fs)}px`
    }).setOrigin(0, 0).setDepth(12).setAlpha(0);
    this.weaponValText = this.add.text(W / 2, H - 34 * s, '', {
      color: '#A0A0A0', fontFamily: 'monospace', fontSize: `${Math.round(14 * fs)}px`
    }).setOrigin(0.5, 1).setDepth(12).setAlpha(0);
    // 哈迪斯式祝福列：左缘垂直图标芯片（菱形底 + 图标 + 等级徽标）。
    // **不进 HudCache**：芯片现在可点击展开详情（用户 2026-11-29），
    // 而 HudCache 会把成员移出显示列表（见 HudCache 注释「交互件必须留在缓存外」），
    // 移出后没有 hit area 参与命中测试，点击永远不会触发。
    this.boonChipLayer = this.add.container(0, 0).setDepth(12);
    this.boonChipKey = '';
    // 详情卡片层：比芯片高一层，点击芯片时显示名称/学派/等级/效果描述。
    this.boonDetailLayer = this.add.container(0, 0).setDepth(13);
    // 哈迪斯式右下数值行：样本 ◆ / 负载 ▲ / 催化 ✦（右对齐链，图标+数值）
    this.sampleValText = hc.add(this.add.bitmapText(this.hudRightVal, H - 22 * s, HUD_FONT, '', Math.round(14 * fs))
      .setOrigin(1, 1).setDepth(12).setTint(0xfde047));
    this.loadValText = hc.add(this.add.bitmapText(this.hudRightVal, H - 22 * s, HUD_FONT, '', Math.round(14 * fs))
      .setOrigin(1, 1).setDepth(12).setTint(0xd4e8ee));
    this.catalValText = hc.add(this.add.bitmapText(this.hudRightVal, H - 22 * s, HUD_FONT, '', Math.round(14 * fs))
      .setOrigin(1, 1).setDepth(12).setTint(0x5cffb1));
    this.hudRightVal = this.hudRightEdge(W, s);
    this.sampleValText.setPosition(this.hudRightVal, H - 22 * s);
    // 开发者调试叠层：右上角小字（FPS / 敌人数 / 碰撞箱），默认隐藏
    this.devOverlayText = this.add.text(W - 14 * s, 14 * s, '', {
      color: '#5CFFB1', fontFamily: 'monospace', fontSize: `${Math.round(12 * fs)}px`,
      align: 'right', backgroundColor: '#00000099', padding: { x: 6 * s, y: 4 * s }
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(9998).setVisible(false);

    this.unlisten = [
      // 反应（温度上升 / 临界失控）：只走 HUD 温度读数脉冲；失控额外走危险红晕。
      // 原「反应触发 · 温度上升」横幅已删除（用户 2026-10-31：飘字没删干净）。
      on('reaction', (payload) => {
        const p = payload as { type?: string };
        if (p?.type === 'runaway') this.pulseHud('danger');
        this.pulseHud('temperature', p?.type === 'runaway' ? -1 : 1);
      }),
      // 撤离：边框/渐晕脉冲。成功=危险通道（红晕转白感），开始=温度通道。
      on('extraction', (payload) => {
        const result = payload as { success?: boolean };
        this.pulseHud(result.success ? 'danger' : 'temperature');
      }),
      // Boss：出场/阶段/击败都只动 Boss 血条与名字，不弹文字。
      // 阶段3「Boss 自我锁定」的正确性由 tests/claimsMatchImplementation 校验
      // （那条断言现在指向 BOSS_CONFIGS 的配置文案，而不是 UI 横幅）。
      on('boss', (payload) => {
        const data = payload as { type: string };
        if (data.type === 'defeat') {
          this.pulseHud('sample');
          return;
        }
        // spawn / phase：Boss 名字与血条本身就在屏幕上，脉冲一次即可。
        this.tweens.killTweensOf(this.bossNameText);
        this.bossNameText.setAlpha(1);
        this.tweens.add({ targets: this.bossNameText, alpha: { from: 0.35, to: 1 }, duration: 180, yoyo: true, repeat: 1 });
      }),
      // 染色：屏幕边缘按染料色闪一次（不写字）。
      on('dye', () => {
        this.pulseHud('electron');
      }),
      // 电子增减已无文字反馈：世界层由 GameScene 的粒子承担，HUD 只做脉冲。
      on('electron', (payload) => {
        const data = payload as { delta: number };
        this.pulseHud('electron', data.delta > 0 ? 1 : -1);
      }),
      // 房间清空：出口解锁——出口本身由屏幕外指示器（菱形）与门的常驻光带表达。
      on('room', (payload) => {
        const data = payload as { type?: string; pacingRise?: number };
        // 清房升温披露：仅当本次清房带回实际升温时记录并显示 +N°；
        // 其它 room 事件（新房间开始）清空，使披露只持续到下一次清房。
        this.pacingRiseToShow = data?.type === 'cleared' && typeof data.pacingRise === 'number'
          ? data.pacingRise
          : null;
        this.pulseHud('sample');
      }),
      // 房间/波次横幅：改写成左上角常驻定位读数（见 locationText），
      // 不再中央浮动淡出。GameScene 仍通过 emit('banner') 传文本，这里只更新读数。
      on('banner', (payload) => {
        const data = payload as { text?: string };
        if (data?.text) this.setLocation(data.text);
      }),
      // 宝箱/奖励：只脉冲对应读数（样本/电子/温度）。
      on('treasure', (payload) => {
        const data = payload as { kind: string; amount: number };
        this.pulseHud(data.kind === 'freeElectron' ? 'electron' : data.kind === 'temperature' ? 'temperature' : 'sample', 1);
      }),
      on('special', (payload) => {
        const data = payload as { phase: string };
        this.onSpecialButtonFeedback(data.phase);
      })
    ];
    // hud-pulse 走的是 game 级 EventEmitter（GameScene 与本场景共用一个 emitter），
    // 与上面的 EventBus 不是同一条通道，必须单独注册/注销。
    this.game.events.on('hud-pulse', this.onHudPulse);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off('hud-pulse', this.onHudPulse);
      this.unlisten.forEach((off) => off());
      this.unlisten = [];
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onGameResize, this);
      // #101：共享触屏状态不属于本场景，关闭时必须整体中立化，
      // 否则新 Lobby/Game 场景会沿用旧方向/攻击按住并补发旧的单次动作。
      // 注意：SLEEP/PAUSE 不触发 SHUTDOWN；当前没有任何地方 sleep/pause UIScene，
      // 若将来新增休眠路径，必须在这里同步中立化。
      resetMobileInput();
    });
    this.buildTouchControls();
    this.setTouchControlsVisible(persistentTouchEnabled);
    this.refresh();

    // 开场揭幕（用户 m03169）：HUD 不能先于大厅的「地物渐渐出现」出现，
    // 否则玩家还在一片黑里就先看到血条/摇杆。只有开始界面发起的这一轮才门控
    // （__introHudHold 由点击处理器置位），其余情况（战斗、dev 直开）保持原样。
    const introFlags = window as unknown as { __introHudHold?: boolean };
    if (introFlags.__introHudHold) {
      this.cameras.main.setAlpha(0);
      const showHud = (): void => {
        this.game.events.off('cr-reveal-hud', showHud);
        introFlags.__introHudHold = false;
        this.tweens.add({ targets: this.cameras.main, alpha: 1, duration: 480, ease: 'Cubic.out' });
      };
      this.game.events.on('cr-reveal-hud', showHud);
      // 兜底：揭幕事件没来（重启/跳过/异常）也不能让 HUD 永久隐形
      this.time.delayedCall(3000, showHud);
      this.unlisten.push(() => {
        this.game.events.off('cr-reveal-hud', showHud);
        // 光靠复位相机不够：__introHudHold 是跨场景的全局标记，留着 true 的话
        // 下一块 HUD（战斗/重开的大厅）会再次走进「先隐形等揭幕」分支，
        // 而那个场景根本不会收到大厅的 cr-reveal-hud，只能等 3 秒兜底 timer ——
        // 玩家在这段时间里看不到血条与读数。这里一并清掉。
        introFlags.__introHudHold = false;
        // SHUTDOWN 时相机已随场景销毁，这里只是兜底复位，必须容错
        this.cameras?.main?.setAlpha(1);
      });
    }
  }

  /** 内部分辨率变化（全屏切换后重算比例）：重建场景让 uiScale/控件布局按新比例生效。
   *  FIT 模式下普通窗口缩放不改变内部分辨率，不会走到重启。 */
  private onGameResize(gameSize: Phaser.Structs.Size): void {
    if (gameSize.width === this.createdW && gameSize.height === this.createdH) return;
    if (this.relayoutQueued) return;
    this.relayoutQueued = true;
    // 延迟一帧再重启：等 Phaser 结束本轮 resize 广播，避免在事件回调中同步销毁显示对象
    this.time.delayedCall(0, () => this.scene.restart());
  }

  /** 绘制同心描边环渐晕并烘焙为半分辨率贴图（缩放 2× 显示，天然柔化边缘，单四边形渲染）。 */
  private buildVignette(key: string, color: number, baseAlpha: number, rings: number): Phaser.GameObjects.Image {
    const W = this.scale.width;
    const H = this.scale.height;
    // 画布尺寸尚未就绪时（偶发的 0 高度）不烘焙纹理：generateTexture 会抛 IndexSizeError，
    // 而 Phaser 主循环一旦从这里抛异常就不会再排下一帧，整局画面会永久冻结。
    const texW = Math.ceil(W / 2);
    const texH = Math.ceil(H / 2);
    if (texW <= 0 || texH <= 0) return this.add.image(0, 0, '__DEFAULT').setVisible(false);
    if (this.textures.exists(key)) this.textures.remove(key);
    const gfx = this.add.graphics();
    const radius = Math.hypot(W, H) / 4; // 半分辨率坐标系
    const cx = W / 4;
    const cy = H / 4;
    for (let i = 0; i < rings; i += 1) {
      const t = i / (rings - 1);
      gfx.lineStyle(18, color, baseAlpha + t * baseAlpha * 2.2);
      gfx.strokeCircle(cx, cy, radius - i * 17 - 10);
    }
    gfx.generateTexture(key, texW, texH);
    gfx.destroy();
    return this.add.image(W / 2, H / 2, key).setScale(2, 2);
  }

  public update(_time: number, delta: number): void {
    // 指针失联自愈：必须放在最前，摇杆/攻击指针卡死时本帧就能恢复
    this.syncPointerTracking();
    // 受伤红闪衰减：同样按帧上限 50ms 推进，切走再回来不会一次性闪完
    if (this.hurtFlashTimer > 0) this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - Math.min(delta, 50) / 1000);
    this.refresh();
    this.refreshBossBar();
    this.refreshDangerVignette();
    // 屏外指示器分帧（M3b）：每 3 帧重画——箭头位置 40Hz 更新视觉不可辨，
    // 省掉两次 Graphics 清理+重描（指示器画布是逐帧重画的 Graphics）。
    this.indicatorFrame = (this.indicatorFrame + 1) % 3;
    if (this.indicatorFrame === 0) this.drawOffscreenIndicators();
    this.updateDevOverlay();
  }

  private refresh(): void {
    // HUD 文本节流：Phaser 的 Text 每次 setText 都要重画 canvas 并重传纹理，
    // 真机 CPU profile 里这一项独占主线程 2.1%。温度与冷却读秒是连续变化的，
    // 每帧重画纯属浪费：10Hz 足够读数，熔毁读秒仍保持 0.1s 粒度。
    // 事件型数值（血量/电子数/样本数）不在此节流范围内，仍即时更新。
    const now = this.time.now;
    const textDue = now - this.hudTextAt >= 100;
    if (textDue) this.hudTextAt = now;
    // ---- 连续血条（用户 m18021 第 4 条）：外框=血量上限、填充=当前血量、
    // 护盾=从填充末端往回延伸的浅色段（几何见 ui/hudHealthBar.ts）----
    const maxValence = Math.max(1, Math.floor(gameState.maxValence));
    const chargeCapacity = Math.max(1, gameState.chargeCapacity);
    const chargeRatio = Phaser.Math.Clamp(gameState.charge / chargeCapacity, 0, 1);
    const hpFillColor = chargeRatio > 0.55 ? STATE_COLORS.tempCold : chargeRatio > 0.28 ? STATE_COLORS.tempOverheat : STATE_COLORS.tempMeltdown;
    // §2.1 电子态 + GameScene 运行时引用先算：护盾条要按「当前上限」归一，cap 随装备/遗物变化
    const es = describeElectronState(
      gameState.valence,
      gameState.maxValence,
      gameState.freeElectrons,
      gameState.maxFreeElectrons,
      gameState.temperature >= P.overload.tempThreshold
    );
    const gsRef = this.scene.get('GameScene') as unknown as GameSceneRef | null;
    const shieldCap = Math.max(0, gsRef?.shieldCapPoints ?? computeShieldCap(P.shield.baseMax, 0, 0, es.shieldBonusPct));
    const geo = computeHealthBarGeometry({
      total: playerTotalCharge(),
      max: maxValence * chargeCapacity,
      maxValence,
      shieldCharge: Math.max(0, gameState.shieldCharge),
      shieldCap,
      scale: this.s,
      maxFrameW: this.barMaxW
    });
    const barH = this.barH;
    const g = this.hpBarGfx;
    g.clear();
    // 外框：长度 = 血量上限（上限增加则外框变长；初始 maxValence=1 时最短）
    g.fillStyle(BASE_COLORS.panel, 0.5);
    g.fillRoundedRect(0, 0, geo.frameW, barH, 6 * this.s);
    g.lineStyle(1.5, 0x3d7ea6, 0.95);
    g.strokeRoundedRect(0, 0, geo.frameW, barH, 6 * this.s);
    // 填充：当前血量比例 × 外框长度，颜色按电荷比例分档
    if (geo.fillW > 0.5) {
      g.fillStyle(hpFillColor, 0.8);
      g.fillRoundedRect(0, 0, geo.fillW, barH, 6 * this.s);
    }
    // 护盾：从填充末端**往回**（向左）延伸的较浅色条，护盾越多延伸越长
    if (geo.shieldW > 0.5) {
      g.fillStyle(SHIELD_DOT_COLOR, 0.55);
      g.fillRect(geo.fillW - geo.shieldW, 0, geo.shieldW, barH);
    }
    setTextSafe(this.electronValText, `${gameState.freeElectrons}/${gameState.maxFreeElectrons}`);
    // §2.1 电子态：把真实生效的修正直接写出来，避免玩家只能靠猜
    const parts: string[] = [];
    if (es.damageMult > 1) parts.push(`伤害 ×${es.damageMult.toFixed(2)}`);
    if (es.moveSpeedBonus > 0) parts.push(`移速 +${es.moveSpeedBonus}%`);
    if (es.cdReduction > 0) parts.push(`冷却 -${es.cdReduction}%`);
    if (es.shieldBonusPct > 0) parts.push(`护盾上限 +${es.shieldBonusPct}%`);
    if (es.overloaded) parts.push(`过载 ${P.overload.selfDamagePerSec}/s（温度超限 · 还原态降温解除）`);
    // 过载/濒死仅以颜色告警，细节在状态面板
    setColorSafe(this.electronValText, es.overloaded ? '#FF5C7A' : es.overOxidized ? '#FF4D6D' : '#FFFFFF');
    setTextSafe(this.modeChipText, gameState.mode === 'oxidized' ? '◆ 氧化' : '◆ 还原');
    setColorSafe(this.modeChipText, gameState.mode === 'oxidized' ? '#FF8A4C' : '#FDE047');
    // 样本：局内唯一可消费的资源，常驻显示才谈得上「精打细算」。
    // 只在有样本时占位，0 时留空，避免开局视野里多一块永远为 0 的噪声。
    setTextSafe(this.couponText, gameState.coupons > 0 ? `◈ ${gameState.coupons}` : '');

    // 温度计
    const tempRatio = Phaser.Math.Clamp(gameState.temperature / 100, 0, 1);
    const roundedRatio = Math.round(tempRatio * 200) / 200;
    const tempState = TEMP_STATES.find((s) => gameState.temperature < s.max) ?? TEMP_STATES[TEMP_STATES.length - 1];
    // 填充随温度**连续渐变**（用户 2026-10-25）：冷→稳→过热→临界→熔毁
    // 在相邻档间线性插值，取代原先的四段跳变。
    const fillColor = tempColorAt(gameState.temperature);
    const tempH = Math.max(0.5, this.thermoRect.h * roundedRatio);
    // 只在比例或颜色变化时重画（缓存签名已含温度 0.5° 粒度，双保险）
    if (this.tempDrawnRatio !== roundedRatio || this.tempDrawnColor !== fillColor) {
      this.tempDrawnRatio = roundedRatio;
      this.tempDrawnColor = fillColor;
      const g = this.tempFillGfx;
      g.clear();
      g.fillStyle(fillColor, 0.85);
      // 从底向上填充：y = bottom - h（温度计语义，杜绝上下颠倒）
      g.fillRect(this.thermoRect.x, this.thermoRect.bottom - tempH, this.thermoRect.w, tempH);
    }

    if (textDue) setTextSafe(this.tempLabel, `${Math.round(gameState.temperature)}°`);
    setColorSafe(this.tempLabel, tempState.color);
    let tempStateColor = tempState.color;
    const meltdownLeft = gsRef?.meltdownSecondsLeft;
    const meltdownText = gameState.temperature >= 95 && typeof meltdownLeft === 'number'
      ? `${tempState.label} ${Math.max(0, meltdownLeft).toFixed(1)}s`
      : null;
    const pacingText = this.pacingRiseToShow !== null ? `+${this.pacingRiseToShow}°` : null;
    // 状态标签用合成函数：熔毁优先且互斥，否则追加清房升温 +N°。
    if (textDue) setTextSafe(this.tempStateLabel, composeTempStateLabel(tempState.label, meltdownText, pacingText));
    // 最后 3s 转白：读作"马上就要炸了"
    if (gameState.temperature >= 95 && typeof meltdownLeft === 'number' && meltdownLeft <= 3) {
      tempStateColor = '#FFFFFF';
    }
    setColorSafe(this.tempStateLabel, tempStateColor);
    if (gameState.temperature >= 80) {
      // 最后 3s 脉冲频率翻倍，让"快炸了"从读数变成能感知的节奏
      const urgent = gameState.temperature >= 95 && typeof meltdownLeft === 'number' && meltdownLeft <= 3;
      this.tempStateLabel.setAlpha(0.6 + 0.4 * Math.sin(this.time.now * (urgent ? 0.024 : 0.012)));
    } else if (this.tempStateLabel.alpha !== 1) {
      this.tempStateLabel.setAlpha(1);
    }

    // §4.3 负载：携带样本 / 背包容量，直接决定移速与冲刺冷却
    const load = describeLoad(gameState.samples, gameState.bagCapacity);
    // 冲刺就绪文字已删除（用户 2026-10-31）：冷却只由移动端冲刺按钮的可用性表达。
    if (textDue && this.dashBtnCircle && this.dashBtnText) {
      const ready = gameState.dashCd <= 0;
      this.dashBtnCircle.setAlpha(ready ? 1 : 0.35);
      this.dashBtnText.setAlpha(ready ? 1 : 0.5);
    }
    // 哈迪斯式右下数值行更新：样本 ◆ / 负载 ▲ / 催化 ✦（右对齐链）
    setTextSafe(this.sampleValText, `◆ ${gameState.samples}/${gameState.bagCapacity}`);
    setTextSafe(this.loadValText, `▲ ${load.percent}%${gameState.carriedGear.length > 0 ? ` ◇${gameState.carriedGear.length}` : ''}`);
    const loadColor = load.band.speedMult < 0.75 ? '#FF8A4C' : load.band.speedMult < 1 ? '#FFD199' : '#D4E8EE';
    setColorSafe(this.loadValText, loadColor);
    setTextSafe(this.catalValText, gameState.reactionLayers > 0 ? `✦ L${gameState.reactionLayers}` : '');
    const catalW = gameState.reactionLayers > 0 ? this.catalValText.width + 18 * this.s : 0;
    const loadW = this.loadValText.width + 18 * this.s;
    this.catalValText.setPosition(this.hudRightVal, this.scale.height - 22 * this.s);
    this.loadValText.setPosition(this.hudRightVal - catalW, this.scale.height - 22 * this.s);
    this.sampleValText.setPosition(this.hudRightVal - catalW - loadW, this.scale.height - 22 * this.s);
    // 电子数/模式芯片（核心右侧）
    setTextSafe(this.electronValText, `${gameState.freeElectrons}/${gameState.maxFreeElectrons}`);
    setTextSafe(this.modeChipText, gameState.mode === 'oxidized' ? '◆ 氧化' : '◆ 还原');
    setColorSafe(this.modeChipText, gameState.mode === 'oxidized' ? '#FF8A4C' : '#FDE047');
    // 过载/濒死仅以颜色告警
    const esHud = describeElectronState(gameState.valence, gameState.maxValence, gameState.freeElectrons, gameState.maxFreeElectrons, gameState.temperature >= P.overload.tempThreshold);
    setColorSafe(this.electronValText, esHud.overloaded ? '#FF5C7A' : esHud.overOxidized ? '#FF4D6D' : '#FFFFFF');
    const theme = ROOM_THEMES[gameState.currentRoomType];
    const layerStr = gameState.currentRoomType === 'finalBoss' ? '最终决战' : getLayerName(gameState.layer);
    // 定位读数每帧对齐（签名里也带，只有内容变了才重画缓存）：换层/换房即时生效，
    // 不依赖 banner 事件是否到达。
    const loc = `${layerStr} · ${theme.banner}`;
    // 大厅不显示战斗专属读数：LobbyScene 自己在同一角落画了「反应站 / LOBBY」与操作说明
    // （uiScale 坐标 (40,40)/(40,78)），两者叠在一起会糊成一团（用户 2026-11-01 反馈「左上角
    // 有重叠字符」）。判据与调试叠层的「战斗 / 大厅」一致：GameScene 不 active 即大厅。
    const battleActive = (this.scene.get('GameScene') as Phaser.Scene | null)?.scene?.isActive() === true;
    if (textDue) {
      const locText = battleActive ? (this.locationSuffix ? `${loc}  ${this.locationSuffix}` : loc) : '';
      if (locText !== this.lastLocationText) {
        this.lastLocationText = locText;
        setTextSafe(this.locationText, locText);
        if (locText) this.flashLocationReadout();
      }
      const weaponText = battleActive ? `[${getWeapon(gameState.currentWeapon).name}]` : '';
      if (weaponText !== this.lastWeaponText) {
        this.lastWeaponText = weaponText;
        setTextSafe(this.weaponValText, weaponText);
        if (weaponText) this.flashWeaponReadout();
      }
    }
    // 小地图只用图标：层名/房间文字已删（纯图标 + 颜色语义）

    // 祝福图标芯片列（左缘）：菱形底 + 图标 + 等级徽标（变化时才重建）
    {
      const chipKey = gameState.equippedBoons.map((b) => `${b.id}:${b.level}`).join('|');
      if (chipKey !== this.boonChipKey) {
        this.boonChipKey = chipKey;
        this.boonChipLayer.removeAll(true);
        // 芯片列表变了：上一次展开的详情可能指向已不存在的祝福，关掉重画。
        if (this.boonDetailId && !gameState.equippedBoons.some((b) => b.id === this.boonDetailId)) {
          this.boonDetailId = null;
        }
        let cy = 150 * this.s;
        const cx = 34 * this.s;
        for (const b of gameState.equippedBoons) {
          const def = getBoonDef(b.id);
          const color = def ? SCHOOL_COLORS[def.school].light : '#67e8f9';
          const tintColor = Phaser.Display.Color.HexStringToColor(color).color;
          const chipY = cy;
          const bg = this.add.rectangle(cx, cy, 30 * this.s, 30 * this.s, 0x0b1e2d, 0.85)
            .setAngle(45).setStrokeStyle(2, tintColor, 0.95);
          // 点击展开/收起详情（用户 2026-11-29）。命中区用旋转后的菱形外接正方形，
          // 比精确菱形宽容一点：芯片只有 30 设计像素，手机上按不准会直接漏点。
          bg.setInteractive(new Phaser.Geom.Rectangle(0, 0, 30 * this.s, 30 * this.s), Phaser.Geom.Rectangle.Contains)
            .on('pointerdown', (_pointer: Phaser.Input.Pointer, _x: number, _y: number, ev: Phaser.Types.Input.EventData) => {
              ev?.stopPropagation?.();
              this.toggleBoonDetail(b.id, chipY);
            });
          // 图标必须用**烘焙纹理**，不能 add.text(b.icon)：
          // b.icon 是图标名（'vitality' / 'schoolH' 这类技术键名），
          // 当文字渲染时左缘就会直接印出英文键名。
          // BootScene 已把 iconPaths 的全部图标烘成 `icon:<name>` 纹理
          // （见 visual/IconBaker.ts：Phaser 的 SVG loader 在本环境静默失败）。
          const iconKey = iconTextureKey(resolveIconName(b.icon));
          const icon = this.textures.exists(iconKey)
            ? this.add.image(cx, cy, iconKey)
              .setDisplaySize(16 * this.s, 16 * this.s)
              .setTint(tintColor)
            // 烘焙层整体缺失时的兜底：给一个实心方块，保证「这里有个图标」，
            // 而不是退回打印键名或留空。
            : this.add.rectangle(cx, cy, 12 * this.s, 12 * this.s, tintColor, 0.9);
          const parts: Phaser.GameObjects.GameObject[] = [bg, icon];
          if (b.level > 0) {
            parts.push(this.add.text(cx, cy + 27 * this.s, `Lv.${b.level + 1}`, {
              fontSize: `${Math.round(10 * this.s)}px`, color: '#FDE047'
            }).setOrigin(0.5));
            cy += 60 * this.s;
          } else {
            cy += 50 * this.s;
          }
          this.boonChipLayer.add(parts);
        }
      }
      // 详情卡片的生命周期：只在需要时重建（芯片重建后也要跟一次，位置可能变）
      if (this.boonDetailId) this.renderBoonDetail();
    }

    // ---- HUD 缓存的脏标记：签名比对（见 fx 上方 HudCache 注释）----
    // 签名变 ⇔ 缓存内容必变 → 才重画整张缓存纹理；典型帧零重画。
    // Boss 段用上一帧的 refreshBossBar 结果（refreshBossBar 在 refresh 之后跑），
    // Boss 出现/掉电子会晚一帧触发重画，肉眼不可察。
    const sig = buildHudSignature({
      charge: gameState.charge,
      chargeCapacity: gameState.chargeCapacity,
      shieldCharge: gameState.shieldCharge,
      valence: gameState.valence,
      maxValence: gameState.maxValence,
      freeElectrons: gameState.freeElectrons,
      maxFreeElectrons: gameState.maxFreeElectrons,
      mode: gameState.mode,
      coupons: gameState.coupons,
      temperature: gameState.temperature,
      samples: gameState.samples,
      bagCapacity: gameState.bagCapacity,
      carriedGearCount: gameState.carriedGear.length,
      reactionLayers: gameState.reactionLayers,
      // 定位读数进签名：换层/换房/进波时只重画一次缓存（低频，不逐帧重画）。
      // 大厅里 locationText 会被清空（避免与 LobbyScene 标题重叠），所以签名也要跟着清，
      // 否则进出大厅时缓存不会重画，会残留上一次的定位文字。
      location: battleActive ? `${layerStr} · ${theme.banner}` : '',
      wave: battleActive ? this.locationSuffix : '',
      boonChipKey: this.boonChipKey,
      bossSig: this.bossSig
    });
    if (sig !== this.hudSig) {
      this.hudSig = sig;
      this.hudCache.markDirty();
    }
  }

  /**
   * 染料槽图形化（§14.5）：主 100% / 副 50% / 底 25%。
   * 有色块、槽位名、染料名与纯度百分比 —— 纯度即该槽效果的实际权重。
   */
  /** Boss 血条与阶段圆点。 */
  private refreshBossBar(): void {
    const gs = this.scene.get('GameScene') as unknown as GameSceneRef | null;
    const boss = gs && gs.scene.isActive() ? gs.boss : null;
    const show = !!boss && boss.view.visible;
    this.bossNameText.setVisible(show);
    this.bossBarBg.setVisible(show);
    this.bossBarFill.setVisible(show);
    this.bossPhasePips.forEach((p) => p.setVisible(show));
    // Boss 段签名（供 HUD 缓存脏标记；refresh 在本方法之前跑，晚一帧生效）
    const count = boss && show && gs ? this.countBossElectrons(gs) : 0;
    this.bossSig = boss && show
      ? `${boss.config.name}:${count}:${this.bossMaxElectrons}:${boss.phase}`
      : '';
    if (!boss || !show) return;
    const total = boss.config ? 1 : 1;
    void total;
    this.bossNameText.setText(boss.config.name);
    const maxCount = this.bossMaxElectrons ?? Math.max(1, count);
    if (count > (this.bossMaxElectrons ?? 0)) this.bossMaxElectrons = count;
    const ratio = Phaser.Math.Clamp(count / Math.max(1, maxCount), 0, 1);
    this.bossBarFill.width = Math.max(0, (this.bossBarBg.width - 4) * ratio);
    this.bossPhasePips.forEach((pip, i) => {
      pip.setFillStyle(i < boss.phase ? 0xfde047 : 0x9d4edd, i < boss.phase ? 1 : 0.25);
    });
  }

  private bossMaxElectrons = 0;
  /** Boss 现场签名（名称/电子数/阶段），refreshBossBar 每帧写入、refresh 消费。 */
  private bossSig = '';

  private countBossElectrons(gs: GameSceneRef): number {
    // 通过运行时 Boss 对象读取轨道电子总数（GameScene.bossElectronCount 的等价内联）
    const boss = gs.boss as unknown as { orbits?: { count: number }[] } | null;
    if (!boss?.orbits) return 0;
    return boss.orbits.reduce((sum, o) => sum + o.count, 0);
  }

  /** 低电子 / 高温危险红晕。 */
  private refreshDangerVignette(): void {
    const energyRatio = playerEnergyRatio();
    const lowHp = energyRatio < 0.3 ? (0.3 - energyRatio) / 0.3 : 0;
    const lowHpPulse = lowHp * (0.35 + 0.3 * Math.sin(this.time.now * 0.008));
    const heat = Phaser.Math.Clamp((gameState.temperature - 60) / 40, 0, 1);
    const heatPulse = heat * (0.3 + 0.25 * Math.sin(this.time.now * (gameState.temperature >= 95 ? 0.016 : 0.006)));
    // 受伤红闪：一次性脉冲，与"持续性"的低血/高温红晕走同一条视觉语言（屏幕边缘泛红），
    // 所以直接叠在同一个 vignette 上，不另建贴图、不另加对象。
    const hurt = this.hurtFlashTimer > 0
      ? this.hurtFlashPeak * (this.hurtFlashTimer / this.hurtFlashSeconds)
      : 0;
    const alpha = Math.max(lowHpPulse, heatPulse, hurt);
    this.dangerVignette.setAlpha(alpha);
    // 受击红闪走独立整屏层（峰值 hurt=0.65 × 0.55 ≈ 0.36，ADD 混合下是明确的屏幕级红闪）
    this.hurtFlashOverlay.setAlpha(hurt * 0.55);
  }

  /**
   * 受伤红闪（Hades 复盘 P1-5）：伤害真正落地时由 GameScene 调用，把危险 vignette
   * 抬到峰值后线性衰减 0.7s。原先受击只在角色脚下有白闪 + 屏震 + 音效，屏幕级的
   * "我掉血了"在混战里很容易被粒子和伤害数字盖过去。
   */
  public flashDamage(seconds = 0.7): void {
    // 取更长者而非直接覆盖：衰减中途被再次命中时不要把红闪截断回更低的值。
    // 无敌帧 0.7s 意味着正常情况下不会连闪，但 DoT 与陷阱不走无敌帧结算窗口之外的情况仍在。
    this.hurtFlashTimer = Math.max(this.hurtFlashTimer, Phaser.Math.Clamp(seconds, 0, this.hurtFlashSeconds));
  }

  /** 屏幕外单位指示：敌人(红三角)/Boss(紫大三角)/出口门(主题色菱形)。 */
  /**
   * 开发者调试叠层：右上角显示 FPS、敌人数、文本池占用与碰撞箱状态；
   * 并按设置切换 Arcade 物理调试绘制（碰撞箱）。仅在设置面板「开发者」页开启后生效。
   */
  private updateDevOverlay(): void {
    const settings = getSettings();
    const game = this.scene.get('GameScene') as unknown as {
      scene: Phaser.Scenes.ScenePlugin;
      enemies?: { view: { visible: boolean } }[];
      fx?: { activeCount: number };
      boss?: { view: { visible: boolean } } | null;
      runSeed?: number;
    } | null;
    const on = settings.devOverlayEnabled;
    this.devOverlayText.setVisible(on);
    // 碰撞箱：每帧同步 Arcade 调试开关（World 每帧 clear+重绘 debugGraphic，
    // 单次 setVisible 会被覆盖，必须持续维持）
    const physics = (game as unknown as { physics?: Phaser.Physics.Arcade.ArcadePhysics })?.physics;
    const world = physics?.world;
    if (world) {
      const wantHitbox = on && settings.devHitboxEnabled;
      // debugGraphic 默认为 undefined（Arcade World 只在 config.debug 或
      // createDebugGraphic 后创建），直接 clear 会抛 'reading clear' —— 必须按需创建
      if (wantHitbox && !world.debugGraphic) {
        world.createDebugGraphic();
      }
      world.drawDebug = wantHitbox;
      const graphic = world.debugGraphic;
      if (graphic) {
        graphic.setVisible(wantHitbox);
        if (!wantHitbox) graphic.clear();
      }
    }
    if (!on) return;
    // 文本重画节流：Phaser 的 Text 每次 setText 都要重画 canvas 并重传纹理。
    // 原来的写法每帧都重画（FPS 数字每帧都变 ⇒ 字符串每帧都变 ⇒
    // 必然每帧重栅格化 + 重上传）。叠层是排查性能时**开着**的东西，
    // 也就是说「开着叠层测帧率」测到的是一个被叠层自己拖慢的帧率。
    // 250ms 一次（4Hz）对读数完全够用。
    const now = this.time.now;
    if (now - this.devOverlayTextAt < 250) return;
    this.devOverlayTextAt = now;
    // chemic 式帧率：引擎平滑值 + 本帧瞬时值
    const afps = +this.game.loop.actualFps.toFixed(1);
    const ufps = +(1000 / Math.max(1, this.game.loop.delta)).toFixed(1);
    const alive = game && game.enemies ? game.enemies.filter((e) => e.view.visible).length : 0;
    const boss = game && game.boss && game.boss.view.visible ? '在场' : '—';
    // 文本池已随飘字系统删除，改报粒子层活跃数（同样用于排查「只增不减」的累积）
    const poolSize = game && game.fx ? game.fx.activeCount : 0;
    const active = game && game.scene.isActive() ? '战斗' : '大厅';
    const hitbox = settings.devHitboxEnabled ? '开' : '关';
    const seed = game && game.runSeed !== undefined ? game.runSeed : '—';
    // 卡死排查专用（T14）：「进入战斗几百毫秒后卡死」最常见的两个成因都是
    // **随帧累积**的对象，而不是启动开销，所以必须把它们显式暴露出来：
    //   - displayList：掉落物若只增不减会线性膨胀；
    //   - tweens：每次命中新建的 tween 若未回收会持续累积。
    // 若卡死时这两项在持续攀升，就能立刻定位到累积源而不是逐个猜测。
    const disp = this.children?.list.length ?? 0;
    const twMgr = (game && game.scene && (game.scene as unknown as { tweens?: { getTweens?: () => unknown[] } }).tweens) || null;
    const twCount = twMgr?.getTweens?.().length ?? 0;
    // 限帧读数：战斗由 Phaser TimeStep.fpsLimit 限制（0 = 无上限），大厅恒 0。
    // 2026-11-28 移除自定义分频后，不再有「供给 / 步进」拆分——
    // 那套分频已不存在，直接读引擎的限帧值更不容易误读。
    const fpsLimit = this.game.loop.fpsLimit;
    const cap = ` · 限帧 ${fpsLimit > 0 ? fpsLimit : '无'}`;
    // 纹理降级计数：>0 时把最后一个 key 也打出来，一次截图即可定位缺哪张图。
    const degraded = degradedTextureKeys();
    setTextSafe(
      this.devOverlayText,
      `FPS ${afps}/${ufps} · ${active}\n敌 ${alive} · Boss ${boss}\n` +
      `粒子 ${poolSize} · 碰撞箱 ${hitbox}\n` +
      `对象 ${disp} · tween ${twCount}\n种子 ${seed} · v${APP_VERSION}` + cap +
      (degraded.length > 0
        ? `\n纹缺 ${degraded.length}: ${degraded[degraded.length - 1]}`
        : '')
    );
  }

  private drawOffscreenIndicators(): void {
    this.indicatorGfx.clear();
    const gs = this.scene.get('GameScene') as unknown as GameSceneRef | null;
    if (!gs || !gs.scene.isActive()) return;
    const cam = (this.scene.get('GameScene') as Phaser.Scene).cameras.main;
    const view = cam.worldView;
    const W = this.scale.width;
    const H = this.scale.height;
    const margin = INDICATOR_MARGIN;

    /**
     * 画一条指示。
     *
     * **这里只能拿规划好的结果，不许再算一次。** 旧实现是 `plot(ind.x, ind.y, spec)`
     * 然后在 plot 里又跑一遍 `clampToScreenEdge(wx, wy, view, …)` 和
     * `atan2(wy - 视野中心, wx - 视野中心)` —— 而 `ind.x/ind.y` 已经是**屏幕**坐标，
     * 于是「屏幕坐标 − 世界坐标中心的差」被当成世界方向去求角度，箭头方向整体跑偏；
     * 位置也被 clamp 了第二次（越靠近角的越偏）。方向由 planOffscreenIndicators 在
     * 世界坐标系里算好随结果一起给出（`ind.angle`）。
     */
    const plot = (ind: ScreenIndicator): void => {
      const { x, y, spec } = ind;
      const ang = ind.angle;
      const { size, diamond } = spec;
      this.indicatorGfx.fillStyle(spec.color, spec.alpha);
      this.indicatorGfx.save();
      this.indicatorGfx.translateCanvas(x, y);
      if (diamond) {
        // 方块转 45° 读作菱形（形状不表达方向，方向由位置表达）
        this.indicatorGfx.rotateCanvas(ang + Math.PI / 4);
        this.indicatorGfx.fillRect(-size, -size, size * 2, size * 2);
      } else {
        this.indicatorGfx.rotateCanvas(ang);
        this.indicatorGfx.fillTriangle(
          size * P.indicator.arrowTip, 0,
          -size * P.indicator.arrowTail, -size,
          -size * P.indicator.arrowTail, size
        );
      }
      this.indicatorGfx.restore();
      if (diamond) {
        this.indicatorGfx.lineStyle(P.indicator.strokeWidth, 0xffffff, spec.alpha * P.indicator.strokeAlphaFactor);
        this.indicatorGfx.save();
        this.indicatorGfx.translateCanvas(x, y);
        this.indicatorGfx.rotateCanvas(ang + Math.PI / 4);
        this.indicatorGfx.strokeRect(-size, -size, size * 2, size * 2);
        this.indicatorGfx.restore();
      }
    };

    // 候选收集：可见性与类别预算都在纯函数里统一判定（敌 → Boss → 门 →
    // 祝福 → 掉落 → 撤离，后者只占剩余预算）。门的颜色随房间主题，故记在候选上。
    const candidates: IndicatorCandidate[] = [];
    for (const enemy of gs.enemies) {
      if (enemy.view.visible) candidates.push({ kind: 'enemy', x: enemy.view.x, y: enemy.view.y });
    }
    if (gs.boss && gs.boss.view.visible) {
      candidates.push({ kind: 'boss', x: gs.boss.view.x, y: gs.boss.view.y });
    }
    for (const door of gs.roomDoors) {
      candidates.push({ kind: 'door', x: door.x, y: door.y, color: ROOM_THEMES[door.target.type].boundary });
    }
    // 祝福交互点（用户 m05393）：金色三角而不是菱形——形状区分「可拾取」与「可离开」。
    if (gs.boonPickup && gs.boonPickup.glow.visible) {
      candidates.push({ kind: 'boon', x: gs.boonPickup.glow.x, y: gs.boonPickup.glow.y });
    }
    // 装备掉落与撤离点：屏外也要有方向感，否则搜打撤里容易漏掉有东西的房间。
    const gsGame = this.scene.get('GameScene') as unknown as {
      extractZonePoint?: { x: number; y: number } | null;
      gearDropPoints?: ReadonlyArray<{ x: number; y: number }>;
    };
    for (const drop of gsGame.gearDropPoints ?? []) {
      candidates.push({ kind: 'gearDrop', x: drop.x, y: drop.y });
    }
    const extract = gsGame.extractZonePoint ?? null;
    if (extract) {
      candidates.push({ kind: 'extraction', x: extract.x, y: extract.y });
    }

    for (const ind of planOffscreenIndicators(candidates, view, W, H, margin)) plot(ind);
  }

  /**
   * 定位读数（左上角常驻）：换层/换房/进波时改写。
   * 这是原「中央事件横幅」的替代——同一句话，但钉在固定位置、不淡出、不浮动，
   * 因此读起来是仪表而不是飘字。波次拆成后缀，避免长句换行压到别的读数。
   *
   * 只有「定位类」文本（层·房间 / 波次）进这里；事件类（通关、清空、Boss 击败）
   * 一律只走 pulseHud，不写字——否则一句话会把当前定位覆盖掉。
   */
  /**
   * 左缘祝福芯片点击：展开/收起详情卡片（用户 2026-11-29「增加左侧祝福图标点击可展开
   * 显示详细信息」）。再点同一颗收起；点另一颗切换。卡片内容取自祝福定义本身
   * （名称/学派/稀有度/槽位 + 当前等级的实际数值描述），不引入第二份文案。
   */
  private toggleBoonDetail(id: string, chipY: number): void {
    this.boonDetailId = this.boonDetailId === id ? null : id;
    this.boonDetailY = chipY;
    this.renderBoonDetail();
  }

  /** 重画详情卡片（`boonDetailId` 为空时只清空）。 */
  private renderBoonDetail(): void {
    this.boonDetailLayer.removeAll(true);
    const id = this.boonDetailId;
    if (!id) return;
    const entry = gameState.equippedBoons.find((b) => b.id === id);
    const def = entry ? getBoonDef(id) : null;
    if (!entry || !def) {
      this.boonDetailId = null;
      return;
    }
    const s = this.s;
    const school = SCHOOL_COLORS[def.school];
    const tint = Phaser.Display.Color.HexStringToColor(school.light).color;
    const level = entry.level;
    // 数值按当前等级换算：描述里的 {n}/{pct} 用这一级的实际值填，避免显示基础数值
    const value = boonRarityValue(def, level);
    const weaponType = getWeapon(gameState.currentWeapon).type;
    const source = def.weaponDesc?.[weaponType] ?? def.desc;
    let desc = source
      .replace(/\{n\}/g, String(Math.round(value)))
      .replace(/\{pct\}/g, String(Math.round(value)));
    if (def.id === 'c-sp-fortify') desc = desc.replace(/\{v\}/g, String(value * 80));

    const padX = 12 * s;
    const padY = 9 * s;
    const width = Math.min(244 * s, this.scale.width * 0.58);
    const title = this.add.text(padX, padY, level > 0 ? `${def.name} · Lv.${level + 1}` : def.name, {
      color: school.light, fontFamily: 'monospace',
      fontSize: `${Math.round(14 * s)}px`, fontStyle: 'bold'
    }).setOrigin(0, 0);
    const meta = this.add.text(padX, padY + title.height + 3 * s,
      `${SCHOOL_NAMES[def.school]} · ${RARITY_LABELS[def.rarity]} · ${SLOT_NAMES[def.slot]}`, {
        color: '#8FA8B8', fontFamily: 'monospace', fontSize: `${Math.round(10 * s)}px`
      }).setOrigin(0, 0);
    const body = this.add.text(padX, 0, desc, {
      color: '#D7E6EF', fontFamily: 'monospace', fontSize: `${Math.round(11 * s)}px`,
      lineSpacing: Math.round(3 * s), wordWrap: { width: width - padX * 2 }
    }).setOrigin(0, 0);
    body.setY(meta.y + meta.height + 5 * s);
    const height = body.y + body.height + padY;
    const bg = this.add.rectangle(0, 0, width, height, 0x061620, 0.94)
      .setOrigin(0, 0).setStrokeStyle(1.5, tint, 0.9);
    // 位置：芯片右缘起、垂直居中于被点的芯片，并夹在屏幕内
    const cardX = 34 * s + 22 * s + 10 * s;
    // 上界让开左上角的定位读数（40*s,22*s 起的两行），否则卡片会压住「层·房间 / 波次」。
    const minY = 60 * s;
    const cardY = Phaser.Math.Clamp(
      this.boonDetailY - height / 2,
      minY,
      Math.max(minY, this.scale.height - height - 8 * s)
    );
    const card = this.add.container(cardX, cardY, [bg, title, meta, body]);
    this.boonDetailLayer.add(card);
  }

  private setLocation(text: string): void {
    // 波次横幅形如「第 2/3 波 · 还原层」：只取「波」这一段做后缀，层·房间由 refresh() 每帧给出。
    // 旧写法依赖前缀 ⚡（emoji，用户 m04367 已清掉），改为按「第 N/M 波」解析。
    const wave = /第\s*(\d+)\/(\d+)\s*波/.exec(text);
    if (wave) {
      this.locationSuffix = `波 ${wave[1]}/${wave[2]}`;
      return;
    }
    if (/通道开启|撤离|通关/.test(text)) return; // 事件类：只脉冲，不覆盖定位
    this.locationSuffix = '';
  }

  /**
   * HUD 脉冲（全部飘字的替代反馈）：对对应读数做一次 140ms 的 scale 弹动。
   * 只动表现、不改常驻读数；被 HudCache 缓存的部件每帧 markDirty 才会重盖章。
   */
  private pulseHud(channel: HudPulseChannel, dir = 1): void {
    if (channel === 'danger') {
      // 危险事件直接复用受伤红闪的渐晕通道，不再叠新物体
      this.flashDamage();
      return;
    }
    const targets: Array<Phaser.GameObjects.GameObject & { scale: number }> = [];
    switch (channel) {
      // 用户 m18021 第 4 条：点阵已换成逐帧重绘的连续血条 —— 血条/护盾脉冲改为
      // 对血条 Graphics 做一次缩放弹动（锚点在 barX/barY，不会跑位）。
      case 'ehp':
      case 'shield': targets.push(this.hpBarGfx); break;
      case 'electron': targets.push(this.electronValText); break;
      case 'sample': targets.push(this.couponText, this.sampleValText); break;
      case 'temperature': targets.push(this.tempLabel, this.tempStateLabel); break;
    }
    for (const t of targets) {
      this.tweens.killTweensOf(t);
      t.scale = 1;
      this.tweens.add({
        targets: t,
        scale: dir >= 0 ? 1.14 : 0.86,
        duration: 70,
        yoyo: true,
        ease: 'Sine.out',
        onUpdate: () => this.hudCache.markDirty(),
        onComplete: () => { t.scale = 1; this.hudCache.markDirty(); }
      });
    }
  }

  /** 换武器：武器名短暂出现并淡出（用户 2026-11-28：不再常驻）。 */
  private flashWeaponName(): void {
    const w = getWeapon(gameState.currentWeapon);
    this.lastWeaponText = `[${w.name}]`;
    setTextSafe(this.weaponValText, this.lastWeaponText);
    this.flashWeaponReadout();
    this.tweens.add({
      targets: this.weaponValText,
      scale: { from: 1.12, to: 1 },
      duration: 160,
      ease: 'Sine.out',
      onComplete: () => this.weaponValText.setScale(1)
    });
  }

  /** 定位读数：换层/换房/进波时出现 4.2s，然后淡出。 */
  private flashLocationReadout(): void {
    this.tweens.killTweensOf(this.locationText);
    this.locationText.setAlpha(1);
    this.tweens.add({
      targets: this.locationText,
      alpha: 0,
      delay: 4200,
      duration: 700,
      ease: 'Sine.in'
    });
  }

  /** 武器名：进场/换武器时出现 3s，然后淡出。 */
  private flashWeaponReadout(): void {
    this.tweens.killTweensOf(this.weaponValText);
    this.weaponValText.setAlpha(1);
    this.tweens.add({
      targets: this.weaponValText,
      alpha: 0,
      delay: 3000,
      duration: 600,
      ease: 'Sine.in'
    });
  }

  /** HUD 右下角元素的右边界（设计单位）：移动端让开按钮组，避免相互遮挡。 */
  private hudRightEdge(W: number, s: number): number {
    const layout = this.controlLayout;
    return hudRightEdge(W - 40 * s, layout ? layout.clusterLeft : 0, 12 * s, this.isMobile && !!layout);
  }

  /** 触摸控件布局（只读访问：新手引导需要在对应按钮上画高亮光环）。 */
  public getControlLayout(): TouchControlLayout | null {
    return this.controlLayout;
  }

  private buildTouchControls(): void {
    const layout = this.controlLayout;
    if (!layout) return;
    const { baseR, thumbR, btnSmallR, btnAttackR } = layout;

    const attackBtn = this.addButton(layout.attackX, layout.attackY, btnAttackR, '攻', 0xfde047, (pointerId) => {
      this.attackPointerId = pointerId;
      mobileInput.attackHeld = true;
    });
    // 注意：攻击按钮不注册 pointerout 取消——长按蓄力期间手指轻微移出按钮不应中断充能
    this.attackBtnCircle = attackBtn.circle;
    this.attackBtnText = attackBtn.text;
    const dashBtn = this.addButton(layout.dashX, layout.dashY, btnSmallR, '\u00BB', 0x67e8f9, () => {
      mobileInput.dashQueued = true;
    });
    // 冲刺可用性由按钮自身表达（原「冲刺就绪 / 冲刺冷却 N.Ns」文字已删除，用户 2026-10-31）：
    // 冷却中整体压暗，就绪时恢复满亮。
    this.dashBtnCircle = dashBtn.circle;
    this.dashBtnText = dashBtn.text;
    this.addButton(layout.modeX, layout.modeY, btnSmallR, 'R', 0xff8a4c, () => {
      mobileInput.modeQueued = true;
    });
    this.addButton(layout.interactX, layout.interactY, btnSmallR, 'E', 0x5cffb1, () => {
      mobileInput.interactQueued = true;
    });
    this.addButton(layout.weaponX, layout.weaponY, btnSmallR, 'Q', 0xa78bfa, () => {
      mobileInput.weaponSwitchQueued = true;
      this.flashWeaponName();
    });
    this.addButton(layout.statusX, layout.statusY, btnSmallR, '☰', 0x67e8f9, () => {
      // 状态面板（暂停 + 属性/祝福/装备一览）：仅战斗中生效
      const gs = this.scene.get('GameScene') as unknown as { scene: Phaser.Scenes.ScenePlugin; toggleStatusPanel(): void } | undefined;
      if (gs && gs.scene.isActive()) gs.toggleStatusPanel();
    });

    this.joystickBase = this.add.circle(layout.joyX, layout.joyY, baseR, 0x06b6d4, 0.06)
      .setStrokeStyle(3, 0x67e8f9, 0.6)
      .setDepth(20);
    this.joystickThumb = this.add.circle(layout.joyX, layout.joyY, thumbR, 0x67e8f9, 0.22)
      .setStrokeStyle(3, 0xffffff, 0.8)
      .setDepth(21);
    this.touchControls.push(this.joystickBase, this.joystickThumb);

    // 点空白处收起祝福详情。判据用命中测试而不是「谁先跑」的守卫标记：
    // 指针下压着任何 HUD 交互件（芯片/触控按钮）就交给它们处理，否则视为点空白。
    // （先后顺序守卫踩过坑：芯片 handler 若在场景 handler 之后跑，标记会留到下一次点击。）
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!this.boonDetailId) return;
      if (this.input.hitTestPointer(pointer).length > 0) return;
      this.boonDetailId = null;
      this.renderBoonDetail();
    });
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch) return;
      if (!persistentTouchEnabled) {
        persistentTouchEnabled = true;
        this.setTouchControlsVisible(true);
      }
      // 落在 HUD 交互件（祝福芯片/触控按钮）上的按下不算摇杆：芯片在左缘，
      // 正好落在摇杆区内，不拦的话点开详情的同时角色会往左走（用户 2026-11-29）。
      if (this.input.hitTestPointer(pointer).length > 0) return;
      if (pointer.x < layout.joystickZoneRight && this.joystickPointerId === -1) {
        this.joystickPointerId = pointer.id;
        this.updateJoystick(pointer);
      }
    });
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (pointer.id === this.joystickPointerId && pointer.isDown) this.updateJoystick(pointer);
    });
    const releaseJoystick = (pointer: Phaser.Input.Pointer): void => {
      if (pointer.id === this.joystickPointerId) {
        this.joystickPointerId = -1;
        mobileInput.moveX = 0;
        mobileInput.moveY = 0;
        mobileInput.active = false;
        this.joystickThumb.setPosition(this.joystickBase.x, this.joystickBase.y);
      }
      if (pointer.id === this.attackPointerId) {
        this.attackPointerId = -1;
        mobileInput.attackHeld = false;
      }
    };
    this.input.on('pointerup', releaseJoystick);
    this.input.on('pointerupoutside', releaseJoystick);
  }

  /**
   * 指针失联自愈。
   *
   * `pointerup` 并不保证一定送达：手指移出画布边缘、被其它控件吞掉、
   * 或 WebView 的手势被系统侧拦截时都可能收不到。一旦丢失，
   * `joystickPointerId` 会永久停留在非 −1，后续 `pointerdown` 全部因为
   * `joystickPointerId === -1` 不成立而被忽略 —— 表现为「摇杆彻底失效、
   * 角色完全动不了」（m17152）。攻击指针同理会让 `mobileInput.attackHeld`
   * 永远为真，蓄力逻辑再也收不到「松手」。
   *
   * 因此每帧核对一次：被跟踪的指针若已不在按下状态，就强制复位。
   */
  private syncPointerTracking(): void {
    const pointers =
      (this.input.manager as unknown as { pointers?: Phaser.Input.Pointer[] }).pointers ??
      [];
    if (this.joystickPointerId !== -1) {
      const tracked = pointers.find((it) => it.id === this.joystickPointerId);
      if (!tracked || !tracked.isDown) {
        this.joystickPointerId = -1;
        mobileInput.moveX = 0;
        mobileInput.moveY = 0;
        mobileInput.active = false;
        this.joystickThumb.setPosition(this.joystickBase.x, this.joystickBase.y);
      }
    }
    if (this.attackPointerId !== -1) {
      const tracked = pointers.find((it) => it.id === this.attackPointerId);
      if (!tracked || !tracked.isDown) {
        this.attackPointerId = -1;
        mobileInput.attackHeld = false;
      }
    }
  }

  private updateJoystick(pointer: Phaser.Input.Pointer): void {
    const dx = pointer.worldX - this.joystickBase.x;
    const dy = pointer.worldY - this.joystickBase.y;
    const dist = Math.hypot(dx, dy);
    // 钳制行程而非单纯钳制坐标：指示球永不越出底盘，超程后仍保持满量程方向输入
    const layout = this.controlLayout;
    const max = layout ? layout.travel : 0;
    const clamped = Math.min(dist, max);
    const nx = dist > 0 ? dx / dist : 0;
    const ny = dist > 0 ? dy / dist : 0;
    this.joystickThumb.setPosition(this.joystickBase.x + nx * clamped, this.joystickBase.y + ny * clamped);
    if (layout && clamped > layout.deadzone && max > 0) {
      mobileInput.active = true;
      // 非线性加速：小幅移动加速度小，大幅移动加速度大
      const t = Math.min(1, clamped / max);
      const curve = t * t * (3 - 2 * t); // smoothstep: 低区平缓，高区陡峭
      const magnitude = curve * 1.2;
      mobileInput.moveX = nx * magnitude;
      mobileInput.moveY = ny * magnitude;
    } else {
      mobileInput.active = false;
      mobileInput.moveX = 0;
      mobileInput.moveY = 0;
    }
  }

  private addButton(
    x: number,
    y: number,
    radius: number,
    label: string,
    color: number,
    down: (pointerId: number) => void,
    up?: () => void
  ): { circle: Phaser.GameObjects.Arc; text: Phaser.GameObjects.Text } {
    const circle = this.add.circle(x, y, radius, color, 0.08)
      .setStrokeStyle(3, color, 0.85)
      .setDepth(20);
    const text = this.add.text(x, y, label, {
      fontFamily: 'monospace',
      fontSize: `${Math.floor(radius * 0.6)}px`,
      color: '#FFFFFF'
    }).setOrigin(0.5).setDepth(21);
    circle.setInteractive(new Phaser.Geom.Circle(radius, radius, radius), Phaser.Geom.Circle.Contains);
    circle.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      down(pointer.id);
      this.tweens.add({ targets: [circle, text], scale: 0.9, duration: 60, yoyo: true });
    });
    if (up) {
      circle.on('pointerout', () => up());
    }
    this.touchControls.push(circle, text);
    return { circle, text };
  }

  /** 特殊攻击反馈：攻击按钮蓄力脉冲 / 触发爆闪 / 取消复位 */
  private onSpecialButtonFeedback(phase: string): void {
    const circle = this.attackBtnCircle;
    const text = this.attackBtnText;
    if (!circle || !text) return;
    if (phase === 'charge') {
      this.tweens.killTweensOf([circle, text]);
      circle.setStrokeStyle(5, 0xfde047, 1);
      // 脉动幅度收敛（×1.06）：峰值会临时扩大按钮占位，过大会吞掉与 Q/R 的缝隙
      this.tweens.add({ targets: [circle, text], scale: 1.06, duration: 180, yoyo: true, repeat: -1, ease: 'Sine.inOut' });
    } else if (phase === 'fire') {
      this.tweens.killTweensOf([circle, text]);
      circle.setStrokeStyle(4, 0x5cffb1, 1);
      this.tweens.add({
        targets: [circle, text],
        scale: 1.5,
        duration: 90,
        yoyo: true,
        onComplete: () => {
          circle.setStrokeStyle(3, 0xfde047, 0.85);
          circle.setScale(1);
          text.setScale(1);
        }
      });
      const flash = this.add.circle(circle.x, circle.y, circle.radius, 0xffffff, 0.35).setDepth(22);
      this.tweens.add({ targets: flash, scale: 2.2, alpha: 0, duration: 260, onComplete: () => flash.destroy() });
    } else if (phase === 'cancel') {
      this.tweens.killTweensOf([circle, text]);
      this.tweens.add({ targets: [circle, text], scale: 1, duration: 120 });
      circle.setStrokeStyle(3, 0xfde047, 0.85);
    }
  }

  private setTouchControlsVisible(visible: boolean): void {
    this.touchControls.forEach((control) => {
      (control as Phaser.GameObjects.Shape).setVisible(visible);
    });
  }
}
