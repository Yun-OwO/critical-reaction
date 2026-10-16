import Phaser from 'phaser';
import { on } from '../events/EventBus';
import { gameState } from '../state/GameState';
import { mobileInput } from '../input/mobileInput';
import { haptic } from '../utils/haptic';
import { getWeapon } from '../data/weapons';
import { ROOM_THEMES, getLayerName } from '../data/rooms';
import type { RoomDef } from '../data/rooms';
import { getDye } from '../data/dyes';
import { ElectronCoreWidget } from '../ui/electronCoreWidget';
import { BASE_COLORS, STATE_COLORS, hexString } from '../visual/palette';
import { describeElectronState } from '../combat/electronState';
import { SCHOOL_COLORS, getBoonDef } from '../data/upgrades';
import { BALANCE } from '../data/balance';
import { getSettings } from '../state/SettingsState';
import { describeLoad } from '../combat/load';
import { FONT_STACK } from '../visual/fontStack';
import { iconTextureKey } from '../visual/IconBaker';
import { resolveIconName } from '../visual/iconPaths';
import {
  computeGeometryScale,
  computeTouchControlLayout,
  cssToDesignPx,
  computeUiScale,
  currentViewportMetrics,
  displayCssPerUnit,
  hudMaxWidth,
  hudRightEdge,
  isTouchDevice,
  readSafeAreaInsets,
  type TouchControlLayout
} from '../ui/uiScale';

let persistentTouchEnabled = false;

/** 仅在文本变化时才 setText（Phaser Text.setText 会无条件重光栅化画布，每帧调用是严重 CPU 浪费）。 */
function setTextSafe(text: Phaser.GameObjects.Text, value: string): void {
  if (text.text !== value) text.setText(value);
}

function setColorSafe(text: Phaser.GameObjects.Text, value: string): void {
  if (text.style.color !== value) text.setColor(value);
}

/** UIScene 访问 GameScene 运行时数据的最小接口（避免循环依赖）。 */
interface GameSceneRef {
  enemies: { view: { visible: boolean; x: number; y: number } }[];
  boss: { view: { visible: boolean; x: number; y: number }; phase: number; config: { name: string; color: number } } | null;
  roomDoors: { x: number; y: number; target: RoomDef }[];
  scene: Phaser.Scenes.ScenePlugin;
  /** 熔毁倒计时剩余秒数（温度 <95 时恒为满值 15，UI 据此判断是否显示读秒）。 */
  meltdownSecondsLeft?: number;
  /** 光雾微粒数（卡死排查用：随帧累积则说明密度场/精灵池成本在膨胀）。 */
  vaporParticleCount?: () => number;
}

/** 温度状态分段（设计文档 §6.1 温度标度，色值取自 STATE_COLORS）。 */
const TEMP_STATES = [
  { max: 20, label: '低温', color: hexString(STATE_COLORS.tempCold) },
  { max: 60, label: '稳定', color: hexString(STATE_COLORS.tempStable) },
  { max: 80, label: '过热', color: hexString(STATE_COLORS.tempOverheat) },
  { max: 95, label: '临界', color: hexString(STATE_COLORS.tempCritical) },
  { max: 101, label: '熔毁', color: hexString(STATE_COLORS.tempMeltdown) }
];

export class UIScene extends Phaser.Scene {
  private freeElectronText!: Phaser.GameObjects.Text;
  private eventText!: Phaser.GameObjects.Text;
  private electronDeltaText!: Phaser.GameObjects.Text;
  private bossNameText!: Phaser.GameObjects.Text;
  private weaponText!: Phaser.GameObjects.Text;
  /** 哈迪斯式紧凑数值：条右血量 / 电子数 / 模式芯片 / 右下样本负载催化 */
  private hpValText!: Phaser.GameObjects.Text;
  private electronValText!: Phaser.GameObjects.Text;
  private modeChipText!: Phaser.GameObjects.Text;
  /** 局内货币「催化券」读数（常驻）。 */
  private couponText!: Phaser.GameObjects.Text;
  private sampleValText!: Phaser.GameObjects.Text;
  private loadValText!: Phaser.GameObjects.Text;
  private catalValText!: Phaser.GameObjects.Text;
  /** 右下数值行的本地几何图标（替代符号区字符，见下方注释） */
  private sampleIcon!: Phaser.GameObjects.Image;
  private loadIcon!: Phaser.GameObjects.Image;
  private catalIcon!: Phaser.GameObjects.Image;
  /** 血量文本的最小锚点（设计单位）：窄竖屏下文本可能比血条宽，见 create() 注释。 */
  private hpMinAnchor = 0;
  /** 祝福图标芯片列（左缘）：菱形底 + 图标 + 等级徽标 */
  private boonChipLayer!: Phaser.GameObjects.Container;
  private boonChipKey = '';
  private hudRightVal = 0;
  /** 开发者调试叠层：右上角 FPS / 敌人数 / 碰撞箱状态（设置面板「开发者」页开关） */
  private devOverlayText!: Phaser.GameObjects.Text;
  private tempLabel!: Phaser.GameObjects.Text;
  private tempStateLabel!: Phaser.GameObjects.Text;
  // ---- EHP 血条 ----
  private ehpBarFill!: Phaser.GameObjects.Rectangle;
  private shieldBarFill!: Phaser.GameObjects.Rectangle;
  /** 电子轨道生命核心（§14.3）：价电子轨道 + 原子核 + 护盾弧 + 自由电子卫星。 */
  private electronCore!: ElectronCoreWidget;

  /** 电子态（§2.1）：与攻击模式无关，由价电子亏损/自由电子持有量推导。 */
  /** 染料槽图形化（§14.5）：主/副/底 三个色块 + 纯度。 */
  // ---- 温度计 ----
  private tempFill!: Phaser.GameObjects.Rectangle;
  private tempTicks!: Phaser.GameObjects.Graphics;
  // ---- Boss 血条 ----
  private bossBarBg!: Phaser.GameObjects.Rectangle;
  private bossBarFill!: Phaser.GameObjects.Rectangle;
  private bossPhasePips: Phaser.GameObjects.Arc[] = [];
  // ---- 全屏层 ----
  private dangerVignette!: Phaser.GameObjects.Image;
  /** 受伤红闪：剩余秒数 / 总时长 / 峰值 alpha，见 flashDamage()。 */
  private hurtFlashTimer = 0;
  private readonly hurtFlashSeconds = 0.7;
  private readonly hurtFlashPeak = 0.65;
  private indicatorGfx!: Phaser.GameObjects.Graphics;
  private touchControls: Phaser.GameObjects.GameObject[] = [];
  private unlisten: Array<() => void> = [];
  private joystickBase!: Phaser.GameObjects.Arc;
  private joystickThumb!: Phaser.GameObjects.Arc;
  private joystickPointerId = -1;
  private attackPointerId = -1;
  private isMobile = false;
  /** 触摸控件布局：HUD 避让与控件摆放共用同一份数据，保证两者不会互相遮挡。 */
  private controlLayout: TouchControlLayout | null = null;
  /** 攻击按钮（特殊攻击蓄力/触发反馈用）。 */
  private attackBtnCircle!: Phaser.GameObjects.Arc;
  private attackBtnText!: Phaser.GameObjects.Text;
  /** HUD 布局缓存。 */
  private ehpBarW = 340;
  /** UI 几何缩放因子：1920 宽设计稿基准。内部分辨率随设备缩小时等比缩放，
   *  保证控件在屏幕上的实际大小与贴边位置恒定（移动端画布更小，不缩放会显示过大且错位）。 */
  private s = 1;
  /** 字号缩放因子（只作用于文字，与几何分离；见 uiScale.computeFontScale）。 */
  /**
   * 目标 CSS 像素 → 设计单位字号（见 create() 里的 fs 定义）。
   * 这样 HUD 文字在屏幕上的实际大小与 FIT 缩放无关。
   */
  private fs: (cssPx: number) => number = (cssPx) => cssPx;
  /** 动作控件专用缩放：只按设计稿等比，不含移动端可读性补偿，保持控件原有尺寸手感。 */
  private touchScale = 1;
  /** create 时的内部分辨率：resize 事件用它判断比例是否真的变了（FIT 窗口缩放不改变内部分辨率） */
  private createdW = 0;
  /** create 时的 canvas 显示比例（CSS 宽 / 内部宽）：update 里检测其变化并重建场景。 */
  private createdPer = 0;
  private createdH = 0;
  /** 防止 resize 风暴中重复排队重启 */
  private relayoutQueued = false;

  public constructor() {
    super('UIScene');
  }

  public create(): void {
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
    /**
     * 字号不再用「设计稿字号 × 补偿乘数」。
     *
     * 真实缺陷：那种算法得到的是**设计单位**字号，而设计单位到屏幕还要乘
     * FIT 缩放 `per`，补偿乘数被整个吃掉（真机实测血量只有 11.7 CSS px）。
     * 改为直接指定目标 CSS 像素，再反推成 Phaser 的设计单位字号。
     */
    // 字号换算**不固化 per**：FIT 下内部分辨率不变但 CSS 视口变化时（如
    // 1366×768 与 1024×768 都得到 1920×900），per 仍会变（0.711→0.533）。
    // 固化 create 时的 per 会让字号在后来的视口里缩水（实测 12.3 CSS px）。
    // 每次取值都读 ScaleManager 缓存的 displaySize（见 displayCssPerUnit 注释）。
    const fs = this.fs = (cssPx: number): number =>
      cssPx / Math.max(displayCssPerUnit(this.scale), 0.001);
    // 动作控件不参与可读性补偿：放大后会挤占战场并破坏原有操作手感
    this.touchScale = computeGeometryScale(metrics);
    // 控件布局先于 HUD 计算：HUD 的右下元素需要知道按钮组占据到哪里才能避让
    this.controlLayout = computeTouchControlLayout(metrics, this.touchScale, readSafeAreaInsets());
    this.createdW = this.scale.width;
    this.createdH = this.scale.height;
    this.createdPer = displayCssPerUnit(this.scale);
    this.relayoutQueued = false;
    // 内部分辨率变化（全屏切换重算比例）时重建全部 HUD/控件，让布局按新比例生效
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onGameResize, this);

    // 普通暗角由世界相机统一合成；这里仅保留有效受伤 / 危险反馈，避免双重压暗。
    this.dangerVignette = this.buildVignette('ui-danger-vignette', 0xff2040, 0.05, 6).setDepth(2);
    this.dangerVignette.setAlpha(0);

    // ---- 屏幕外单位指示器 ----
    this.indicatorGfx = this.add.graphics().setDepth(3);

    // ---- 左下：EHP 血条 + 价电子 + 自由电子 ----
    // 宽度按屏宽封顶：移动端 s 最高 1.6 倍，若把 260 直接乘上去，
    // 窄屏上血条会连同右侧的数值一起顶出屏幕。字变大是为可读性，
    // 但元素占位必须按屏宽封顶（见 hudMaxWidth 注释）。
    this.ehpBarW = hudMaxWidth((this.isMobile ? 260 : 340) * s, W, this.isMobile ? 0.36 : 0.26);
    const barX = 40 * s;
    // 电子核半径按**目标 CSS 尺寸**反推设计单位，不再用几何缩放 s。
    // 原实现 `26*s` 设计单位在 per=0.417 时只有 10.8 CSS px，而核内数字字号
    // 已按 16 CSS px 反推，数字会溢出小核（真机截图里数字直接看不见）。
    // 目标直径 46 CSS px，容纳 16 CSS px 数字；同时按屏宽封顶避免挤出战场。
    const coreR = Math.min(fs(21), W * 0.028);
    // 触屏端摇杆占左下角：状态栏顶部（核心中心上方 48+22）须落在摇杆底沿下方 8px。
    // 上限钳制保证血条底缘不出屏——极端矮屏宁可贴近摇杆也不能被裁剪。
    const barY = this.isMobile && this.controlLayout
      ? Math.min(
          H - 23 * s,
          Math.max(H - 66 * s, this.controlLayout.joyY + this.controlLayout.baseR + coreR + 78 * s)
        )
      : H - 66 * s;
    // 血条 / 数值的底缘钳制：数值文字（15 CSS px，origin 0.5）半高随字号变化，
    // 不能再用固定设计单位；以文字半高 + 屏幕安全边距反推设计单位上限。
    const hpCssPx = 15;
    const hpHalfDesign = fs(hpCssPx) * 0.75;
    const barBottomLimit = H - Math.max(8 * s, hpHalfDesign + 4 * s);
    const barTopLimit = Math.min(barY, barBottomLimit);
    this.add.rectangle(barX - 3 * s, barY - 3 * s, this.ehpBarW + 6 * s, 26 * s, BASE_COLORS.panel, 0.72)
      .setStrokeStyle(1.5, BASE_COLORS.panelEdge, 0.9).setDepth(9).setOrigin(0, 0);
    this.add.rectangle(barX, barY, this.ehpBarW, 20 * s, 0x0b1e2d, 0.9)
      .setOrigin(0, 0).setDepth(10);
    this.ehpBarFill = this.add.rectangle(barX + 1, barY + 1, this.ehpBarW - 2, 18 * s, STATE_COLORS.tempCold, 1)
      .setOrigin(0, 0).setDepth(11);
    this.shieldBarFill = this.add.rectangle(barX + 1, barY - 6 * s, this.ehpBarW - 2, 5 * s, STATE_COLORS.shield, 0.95)
      .setOrigin(0, 0).setDepth(11);
    // 哈迪斯式血量：纯数值（护盾以 +N 追加）。
    // 位置：血条**上方右对齐**。原来放条右侧（origin 0,0.5），极窄竖屏下满值
    // 长文本会横向伸进摇杆热区；改为贴条上沿、宽度增长只向左发展。
    // 锚点取「血条右缘」与「屏幕安全右界」较小者：极窄横屏（640×360）下
    // 长文本比血条还宽，仅按血条右缘对齐会从屏幕左侧出屏（实测 x=-9）。
    // 血量数值垂直中心取「血条底缘 - 文字半高」，保证底缘不越过钳制线
    const hpAnchorRight = Math.min(barX + this.ehpBarW, W - 8 * s);
    // 极窄横屏（640×360）下满值长文本「9999/9999 +933」宽 328 设计单位，比血条
    // （258）还宽，右对齐后必然向左越过屏幕（实测 x=-9.3）。右对齐在数学上
    // 无法容纳比锚区宽的文本，因此给文本限宽为「锚点 − 屏幕安全左界」，
    // 超宽时自动折行（护盾值换到第二行），而不是任其出屏。
    const hpMaxWidth = hpAnchorRight - 8 * s;
    // 竖屏窄屏（360×800 / 320×568）下血条被摇杆顶高、右缘很窄，15 CSS px 的
    // 满值文本比血条宽——锚点动态抬到「安全左界 + 文本宽」仍会压进摇杆圆面
    // （实测 320x568 重叠 310px²）。因此 y 也做双钳制：不低于屏幕顶部安全带，
    // 不高于摇杆圆面上沿（joystickTop）——放不进条右侧就上浮到摇杆上方的空带。
    const hpJoyTopLimit = this.isMobile && this.controlLayout
      ? this.controlLayout.joystickTop - 4 * s
      : barBottomLimit;
    // origin 用 (1,1)：锚定文本**底缘**。折行后文本高度会变（护盾值换行），
    // 以中心定位会压进摇杆（实测 320x568 两行文本底缘越过 joystickTop 80 设计单位）；
    // 锚定底缘则无论几行，底缘恒在摇杆上方。
    this.hpValText = this.add.text(hpAnchorRight,
      Phaser.Math.Clamp(barY - 12 * s, 40 * s, Math.min(barBottomLimit, hpJoyTopLimit)),
      '', {
      color: '#FFFFFF', fontFamily: FONT_STACK, fontSize: `${fs(15)}px`,
      wordWrap: { width: Math.max(hpMaxWidth, fs(15) * 6), useAdvancedWrap: true },
      align: 'right'
    }).setOrigin(1, 1).setDepth(12);
    // 竖屏窄屏（360×800）下血条被摇杆顶高、右缘仅 150 设计单位，而 15 CSS px
    // 字号的「9999/9999」至少 174 设计单位——锚点比最小文本还靠左，wrap 也救不了。
    // 此时把锚点右移到「安全左界 + 实际文本宽」：数值完整性优先于贴齐血条，
    // 文本伸到血条右侧的空白区（摇杆在该视口占据的是下方，不冲突）。
    this.hpMinAnchor = 8 * s + fs(15) * 10;

    // ---- 电子轨道生命核心（§14.3）：置于血条左上方，成为左下角的视觉锚点 ----
    const coreX = barX + coreR + 4 * s;
    const coreY = barY - coreR - 22 * s;
    this.electronCore = new ElectronCoreWidget(this, coreX, coreY, coreR, fs);

    // 哈迪斯式紧凑数值：图标+数值（细节全部收进状态面板 ☰）
    this.electronValText = this.add.text(coreX + coreR + 12 * s, coreY, '', {
      color: '#FFFFFF', fontFamily: FONT_STACK, fontSize: `${fs(16)}px`, fontStyle: 'bold'
    }).setOrigin(0, 0.5).setDepth(12);
    // 模式芯片与催化券不再用固定偏移 84*s：字号按 CSS 反推后电子数文本会变宽，
    // 固定偏移会让两者重叠（真机截图「0/5◆氧化」挤在一起）。
    // 改为每帧按电子数文本的实际右缘定位，见 refresh()。
    this.modeChipText = this.add.text(0, coreY, '', {
      color: '#FF8A4C', fontFamily: FONT_STACK, fontSize: `${fs(14)}px`, fontStyle: 'bold'
    }).setOrigin(0, 0.5).setDepth(12);

    // 催化券读数（局内货币）：必须常驻可见，否则整个投资闭环玩家算不清账。
    // 放在模式芯片正下方，不挤占温度计那一列；X 同样每帧跟随。
    this.couponText = this.add.text(0, coreY + 20 * s, '', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${fs(13)}px`
    }).setOrigin(0, 0.5).setDepth(12);

    // dashText 已移除（用户反馈 2026-10-16）：冲刺冷却读数在底部常驻文字里
    // 价值低，却占一行并在窄屏上被摇杆挤到出屏。冷却状态改由冲刺按钮自身的
    // 反馈与状态面板表达，不再单设一行文字。

    // 右下染料槽芯片已移除（v0.2.2：进化等级改由状态面板与主槽徽标呈现）

    // ---- 右侧：温度计（设计文档 §14.4）----
    // 温度读数与状态标签右对齐到安全边距，不再以温度计中心为锚。
    // 原因：字号按目标 CSS 反推后，「熔毁 15.0s」这类文本的设计宽度远大于
    // 温度计主体（22*s），以 thermoX+9*s 居中会整体越过屏幕右缘（真机实测出屏）。
    // 字号回到 T12 之前的原设计值（对照 git 4271574^ 的 UIScene）。
    // 仍走「目标 CSS px → 设计单位」通道：桌面 per=1 时与原实现完全一致，
    // 手机上则不再被 FIT 缩放吃掉（原来 12 设计 px 在 per=0.44 上只有 5.3 CSS px）。
    const tempCssPx = 14;
    const stateCssPx = 12;
    // 温度计组（主体 + 上下标签）右对齐到触控按钮组的**上沿**，而不是屏幕右缘下探。
    // 原因：字号按 CSS 反推后「熔毁 15.0s」的设计宽度大，若贴右缘且底部标签
    // 随温度计伸到按钮区，会在窄屏（640×360）压到 E/☰ 触控热区（实测 58px² 重叠）。
    // statusY - btnSmallR 是 ☰ 按钮的上沿，组必须整体停在这条线以上。
    const layout = this.controlLayout;
    const tempGroupHalf = Math.max(fs(stateCssPx) * 4, 22 * s);
    const tempGroupRight = W - Math.max(8 * s, 12);
    const tempAnchorX = tempGroupRight - tempGroupHalf;
    // 温度计主体：与标签同组，位于标签左侧
    const thermoX = tempAnchorX - tempGroupHalf;
    // 组的竖直上限：☰ 按钮上沿再留一行状态文字 + 间距
    const tempGroupBottomLimit = this.isMobile && layout
      ? layout.statusY - layout.btnSmallR - fs(stateCssPx) * 2.2
      : H - 60 * s;
    const thermoTop = Math.max(64 * s, tempGroupBottomLimit - 200 * s);
    // 触屏端温度计必须停在按钮组之上；极矮屏可缩到 64，优先保证不与按钮重叠
    const thermoNatural = Math.min(320 * s, H * 0.42);
    const thermoBottomLimit = Math.min(thermoTop + thermoNatural, tempGroupBottomLimit);
    const thermoH = Phaser.Math.Clamp(thermoBottomLimit - thermoTop, 48 * s, thermoNatural);
    const thermoBottom = thermoTop + thermoH;
    this.add.rectangle(thermoX - 2 * s, thermoTop - 2 * s, 22 * s, thermoH + 4 * s, 0x06131e, 0.72)
      .setStrokeStyle(1.5, 0x2a6080, 0.9).setDepth(9).setOrigin(0, 0);
    this.add.rectangle(thermoX, thermoTop, 18 * s, thermoH, 0x0b1e2d, 0.9)
      .setOrigin(0, 0).setDepth(10);
    this.tempFill = this.add.rectangle(thermoX + 2 * s, thermoBottom - 2 * s, 14 * s, thermoH - 4 * s, 0x5CFFB1, 1)
      .setOrigin(0, 1).setDepth(11);
    this.tempTicks = this.add.graphics().setDepth(12);
    for (const t of [40, 60, 80, 95]) {
      const ty = thermoBottom - (thermoH - 4 * s) * (t / 100);
      const major = t === 80 || t === 95;
      this.tempTicks.lineStyle(major ? 2 : 1, major ? 0xff4d6d : 0x67e8f9, major ? 0.9 : 0.4);
      this.tempTicks.beginPath();
      this.tempTicks.moveTo(thermoX - (major ? 8 : 4) * s, ty);
      this.tempTicks.lineTo(thermoX + 18 * s + (major ? 8 : 4) * s, ty);
      this.tempTicks.strokePath();
    }
    // 温度读数放在温度计右侧、垂直居中（不再放顶部：组已上移，顶部可能出屏）；
    // 状态标签仍在温度计下方。两者锚 X 相同，整组右对齐不越界。
    const tempLabelX = tempAnchorX + tempGroupHalf * 0.5;
    this.tempLabel = this.add.text(tempLabelX, thermoTop + thermoH * 0.4, '', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${fs(tempCssPx)}px`
    }).setOrigin(0.5).setDepth(12);
    this.tempStateLabel = this.add.text(tempLabelX, thermoBottom + 8 * s, '', {
      color: '#5CFFB1', fontFamily: FONT_STACK, fontSize: `${fs(stateCssPx)}px`
    }).setOrigin(0.5).setDepth(12);

    // ---- 顶部：Boss 血条 ----
    // 两侧各留 160*s 的对称余量；窄屏上 W-320*s 会退化成负数或极小值，
    // 故再按屏宽比例封一个下限，保证血条在窄屏上仍然可读。
    const bossBarW = Math.max(Math.min(620 * s, W - 320 * s), W * 0.42);
    this.bossNameText = this.add.text(W / 2, 56 * s, '', {
      color: '#E0AAFF', fontFamily: FONT_STACK, fontSize: `${fs(16)}px`, fontStyle: 'bold'
    }).setOrigin(0.5).setDepth(12).setVisible(false);
    this.bossBarBg = this.add.rectangle(W / 2, 82 * s, bossBarW, 14 * s, 0x06131e, 0.8)
      .setStrokeStyle(1.5, 0x9d4edd, 0.95).setDepth(11).setOrigin(0.5, 0).setVisible(false);
    this.bossBarFill = this.add.rectangle(W / 2 - bossBarW / 2 + 2, 82 * s + 2, bossBarW - 4, 10 * s, 0x9d4edd, 1)
      .setOrigin(0, 0).setDepth(12).setVisible(false);
    for (let i = 0; i < 3; i += 1) {
      const pip = this.add.circle(W / 2 - 24 * s + i * 24 * s, 104 * s, 5 * s, 0x9d4edd, 0.25)
        .setStrokeStyle(1.5, 0xe0aaff, 0.9).setDepth(12).setVisible(false);
      this.bossPhasePips.push(pip);
    }

    this.eventText = this.add.text(W / 2, 140 * s, '', {
      color: '#FDE047', fontFamily: FONT_STACK, fontSize: `${fs(22)}px`
    }).setOrigin(0.5).setAlpha(0).setDepth(12);
    this.electronDeltaText = this.add.text(barX + this.ehpBarW + 14 * s, barY - 30 * s, '', {
      color: '#67E8F9', fontFamily: FONT_STACK, fontSize: `${fs(20)}px`, fontStyle: 'bold'
    }).setOrigin(0, 0.5).setAlpha(0).setDepth(12);
    this.weaponText = this.add.text(W / 2, H - 34 * s, '', {
      color: '#A0A0A0', fontFamily: FONT_STACK, fontSize: `${fs(14)}px`
    }).setOrigin(0.5, 1).setAlpha(0).setDepth(12);
    // 哈迪斯式祝福列：左缘垂直图标芯片（菱形底 + 图标 + 等级徽标）
    this.boonChipLayer = this.add.container(0, 0).setDepth(12);
    this.boonChipKey = '';
    // 哈迪斯式右下数值行：样本 / 负载 / 催化（右对齐链）。
    // 不用 ◆▲✦ 等装饰符号：它们位于符号区，项目字体子集实测全部缺失，
    // 会静默回退系统字体（违反 R21 跨设备一致）。改用本地几何图标纹理。
    this.sampleIcon = this.add.image(this.hudRightVal, H - 22 * s, iconTextureKey('bag'))
      .setDisplaySize(fs(13), fs(13)).setOrigin(1, 0.5).setDepth(12);
    this.loadIcon = this.add.image(this.hudRightVal, H - 22 * s, iconTextureKey('invest'))
      .setDisplaySize(fs(13), fs(13)).setOrigin(1, 0.5).setDepth(12);
    this.catalIcon = this.add.image(this.hudRightVal, H - 22 * s, iconTextureKey('core'))
      .setDisplaySize(fs(13), fs(13)).setOrigin(1, 0.5).setDepth(12);
    this.sampleValText = this.add.text(this.hudRightVal, H - 22 * s, '', {
      color: '#FDE047', fontFamily: FONT_STACK, fontSize: `${fs(14)}px`
    }).setOrigin(1, 1).setDepth(12);
    this.loadValText = this.add.text(this.hudRightVal, H - 22 * s, '', {
      color: '#D4E8EE', fontFamily: FONT_STACK, fontSize: `${fs(14)}px`
    }).setOrigin(1, 1).setDepth(12);
    this.catalValText = this.add.text(this.hudRightVal, H - 22 * s, '', {
      color: '#5CFFB1', fontFamily: FONT_STACK, fontSize: `${fs(14)}px`
    }).setOrigin(1, 1).setDepth(12);
    this.hudRightVal = this.hudRightEdge(W, s);
    this.sampleValText.setPosition(this.hudRightVal, H - 22 * s);
    // 开发者调试叠层：右上角小字（FPS / 敌人数 / 碰撞箱），默认隐藏
    this.devOverlayText = this.add.text(W - 14 * s, 14 * s, '', {
      color: '#5CFFB1', fontFamily: FONT_STACK, fontSize: `${fs(12)}px`,
      align: 'right', backgroundColor: '#00000099', padding: { x: 6 * s, y: 4 * s }
    }).setOrigin(1, 0).setScrollFactor(0).setDepth(9998).setVisible(false);

    this.unlisten = [
      on('reaction', (payload) => { const p = payload as { type?: string }; haptic(20); this.showEvent(p?.type === 'runaway' ? '⚠ 临界失控 · 反应取消' : '反应触发 · 温度上升'); }),
      on('extraction', (payload) => {
        haptic(25);
        const result = payload as { success?: boolean };
        this.showEvent(result.success ? '撤离成功 · 样本已保存' : '撤离稳定化开始');
      }),
      on('boss', (payload) => {
        const data = payload as { type: string; name?: string; bossId?: string; phase?: number };
        if (data.type === 'spawn') {
          haptic(50);
          this.showEvent(`${data.name ?? 'Boss'} 出现！`);
        } else if (data.type === 'phase') {
          haptic(30);
          const phaseNames: Record<string, string> = {
            titration: '中和态 · 全屏爆炸',
            electrolysis: '短路 · 全屏麻痹',
            chain: '链式爆炸 · 分裂加速',
            oxidation: '高温熔毁 · 温度飙升'
          };
          this.showEvent(`${data.name ?? 'Boss'} 进入阶段${data.phase ?? 2} · ${phaseNames[data.bossId ?? ''] ?? '强化'}`);
        } else if (data.type === 'defeat') {
          haptic(60);
          this.showEvent('Boss 已击败 · 样本 +5');
        }
      }),
      on('dye', (payload) => {
        const data = payload as { name: string };
        this.showEvent(`染色生效：${data.name}`);
      }),
      on('electron', (payload) => {
        const data = payload as { delta: number; color: string };
        this.showElectronDelta(data.delta, data.color);
      }),
      on('room', () => {
        this.showEvent('房间清空 · 出口已解锁');
      }),
      on('treasure', (payload) => {
        const data = payload as { kind: string; amount: number };
        const label = data.kind === 'samples' ? `样本 +${data.amount}` : data.kind === 'freeElectron' ? `自由电子 +${data.amount}` : `降温 ${data.amount}°`;
        this.showEvent(`奖励：${label}`);
      }),
      on('special', (payload) => {
        const data = payload as { phase: string };
        this.onSpecialButtonFeedback(data.phase);
      })
    ];
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.unlisten.forEach((off) => off());
      this.unlisten = [];
      this.scale.off(Phaser.Scale.Events.RESIZE, this.onGameResize, this);
    });
    this.buildTouchControls();
    this.setTouchControlsVisible(persistentTouchEnabled);
    this.refreshElectronCore(0);
    this.refresh();
  }

  /** 视口变化：重建场景，让 uiScale/控件布局/字号按新比例生效。
   *
   * 两种触发都要接：
   * 1. **内部分辨率变了**（全屏切换按新比例 setGameSize）——布局整体重算。
   * 2. **内部分辨率没变、CSS 显示尺寸变了**（1366×768 与 1024×768 都映射到
   *    1920×900，applyAdaptiveResolution 不 resize）。此时 gameSize 不变，
   *    但 1 设计单位对应的 CSS 像素 `per` 变了（0.711→0.533），按旧 per 创建的
   *    文本落到屏幕上只有 12.3 CSS px。必须一并重建。
   *
   * Phaser 4 的 `refresh()` 无论 gameSize 是否变化都会 emit RESIZE，第三个参数
   * 就是最新的 `displaySize`，所以这里不必每帧轮询 canvas 尺寸。
   */
  private onGameResize(gameSize: Phaser.Structs.Size, _baseSize: Phaser.Structs.Size, displaySize: Phaser.Structs.Size): void {
    if (this.relayoutQueued) return;
    const sizeChanged = gameSize.width !== this.createdW || gameSize.height !== this.createdH;
    const per = displaySize.width > 0 ? displaySize.width / gameSize.width : 0;
    const perChanged = this.createdPer > 0 && per > 0 && Math.abs(per - this.createdPer) / this.createdPer > 0.02;
    if (!sizeChanged && !perChanged) return;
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
    // 轨道自转用真实时间推进（秒），与帧率解耦
    this.refreshElectronCore(Math.min(delta, 50) / 1000);
    // 受伤红闪衰减：同样按帧上限 50ms 推进，切走再回来不会一次性闪完
    if (this.hurtFlashTimer > 0) this.hurtFlashTimer = Math.max(0, this.hurtFlashTimer - Math.min(delta, 50) / 1000);
    this.refresh();
    this.refreshBossBar();
    this.refreshDangerVignette();
    this.drawOffscreenIndicators();
    this.updateDevOverlay();
  }

  /** 电子轨道生命核心：把「电子即生命」渲染成可一眼读出缺失的轨道图。 */
  private refreshElectronCore(dt: number): void {
    // 原子核与轨道使用当前主槽染料色 / 模式色，保证染色变化立刻可见
    const mainDye = gameState.dyeSlots[0].dyeId ? getDye(gameState.dyeSlots[0].dyeId) : undefined;
    const coreColor = mainDye ? parseInt(mainDye.color.replace('#', ''), 16) : gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    const ringColor = gameState.mode === 'oxidized' ? 0xff8a4c : 0xfde047;
    this.electronCore.refresh({
      valence: gameState.valence,
      maxValence: gameState.maxValence,
      shieldHp: gameState.shieldHp,
      freeElectrons: gameState.freeElectrons,
      coreColor,
      ringColor,
      // 过载判定（与 GameScene 一致）：温度超过第二阈值
      overload: gameState.temperature >= BALANCE.overload.tempThreshold
    }, dt);
  }

  private refresh(): void {
    const ehpRatio = gameState.ehpMax > 0 ? Phaser.Math.Clamp(gameState.ehp / gameState.ehpMax, 0, 1) : 1;
    // EHP 血条：颜色随比例 青→黄→红（仅在值变化时更新，避免每帧触发渲染状态变更）
    const ehpColor = ehpRatio > 0.55 ? STATE_COLORS.tempCold : ehpRatio > 0.28 ? STATE_COLORS.tempOverheat : STATE_COLORS.tempMeltdown;
    const ehpW = Math.max(0, (this.ehpBarW - 2) * ehpRatio);
    if (this.ehpBarFill.width !== ehpW) this.ehpBarFill.width = ehpW;
    if (this.ehpBarFill.fillColor !== ehpColor) this.ehpBarFill.fillColor = ehpColor;
    this.shieldBarFill.visible = gameState.shieldHp > 0;
    if (gameState.shieldHp > 0) {
      const shieldW = Math.max(4, (this.ehpBarW - 2) * Math.min(1, gameState.shieldHp / 200));
      if (this.shieldBarFill.width !== shieldW) this.shieldBarFill.width = shieldW;
    }
    // 哈迪斯式紧凑数值：条右数字 / 电子数 / 模式芯片
    setTextSafe(this.hpValText, `${Math.max(0, Math.ceil(gameState.ehp))}/${gameState.ehpMax}${gameState.shieldHp > 0 ? ` +${Math.ceil(gameState.shieldHp)}` : ''}`);
    setTextSafe(this.electronValText, `${gameState.freeElectrons}/${gameState.maxFreeElectrons}`);
    // §2.1 电子态：把真实生效的修正直接写出来，避免玩家只能靠猜
    const es = describeElectronState(
      gameState.valence,
      gameState.maxValence,
      gameState.freeElectrons,
      gameState.maxFreeElectrons,
      gameState.temperature >= BALANCE.overload.tempThreshold
    );
    const parts: string[] = [];
    if (es.damageMult > 1) parts.push(`伤害 ×${es.damageMult.toFixed(2)}`);
    if (es.moveSpeedBonus > 0) parts.push(`移速 +${es.moveSpeedBonus}%`);
    if (es.cdReduction > 0) parts.push(`冷却 -${es.cdReduction}%`);
    if (es.shieldBonusPct > 0) parts.push(`护盾上限 +${es.shieldBonusPct}%`);
    if (es.overloaded) parts.push(`过载 ${BALANCE.overload.selfDamagePerSec}/s（温度超限 · 还原态降温解除）`);
    // 过载/濒死仅以颜色告警，细节在状态面板
    setColorSafe(this.electronValText, es.overloaded ? '#FF5C7A' : es.overOxidized ? '#FF4D6D' : '#FFFFFF');
    setTextSafe(this.modeChipText, gameState.mode === 'oxidized' ? '◆ 氧化' : '◆ 还原');
    setColorSafe(this.modeChipText, gameState.mode === 'oxidized' ? '#FF8A4C' : '#FDE047');
    // 催化券：局内唯一可消费的资源，常驻显示才谈得上「精打细算」。
    // 只在有券时占位，0 券时留空，避免开局视野里多一块永远为 0 的噪声。
    setTextSafe(this.couponText, gameState.coupons > 0 ? `◈ ${gameState.coupons} 券` : '');

    // 温度计
    const tempRatio = Phaser.Math.Clamp(gameState.temperature / 100, 0, 1);
    const roundedRatio = Math.round(tempRatio * 200) / 200;
    if (this.tempFill.scaleY !== roundedRatio) this.tempFill.scaleY = Math.max(0.001, roundedRatio);
    const tempState = TEMP_STATES.find((s) => gameState.temperature < s.max) ?? TEMP_STATES[TEMP_STATES.length - 1];
    const fillColor = gameState.temperature >= 95 ? STATE_COLORS.tempMeltdown : gameState.temperature >= 80 ? STATE_COLORS.tempCritical : gameState.temperature >= 60 ? STATE_COLORS.tempOverheat : gameState.temperature >= 20 ? STATE_COLORS.tempStable : STATE_COLORS.tempCold;
    if (this.tempFill.fillColor !== fillColor) this.tempFill.fillColor = fillColor;
    setTextSafe(this.tempLabel, `${Math.round(gameState.temperature)}°`);
    setColorSafe(this.tempLabel, tempState.color);
    // 熔毁读秒（Hades 复盘 P1-8）：把剩余秒数直接写进状态标签本身，不新建 Text、
    // 不动布局 —— 移动端温度计下方的空间是按「一行状态文字」预留的，多加一行会压到按钮组。
    setTextSafe(this.tempStateLabel, tempState.label);
    let tempStateColor = tempState.color;
    const gsRef = this.scene.get('GameScene') as unknown as GameSceneRef | null;
    const meltdownLeft = gsRef?.meltdownSecondsLeft;
    if (gameState.temperature >= 95 && typeof meltdownLeft === 'number') {
      setTextSafe(this.tempStateLabel, `${tempState.label} ${Math.max(0, meltdownLeft).toFixed(1)}s`);
      // 最后 3s 转白：读作"马上就要炸了"
      if (meltdownLeft <= 3) tempStateColor = '#FFFFFF';
    }
    setColorSafe(this.tempStateLabel, tempStateColor);
    // 熔毁读秒后标签会从「临界」变成「熔毁 14.9s」（8 字符），
    // 而 create 时按 `max(fs(state)*4, 22*s)` 只预留了 4 个字符宽的横向空间——
    // 窄屏（640×360）实测右缘越出屏幕 2px。文本改完后再按实际宽度钳一次位置。
    {
      const margin = 12;
      const half = this.tempStateLabel.width / 2;
      const maxX = this.scale.width - margin - half;
      const minX = margin + half;
      if (this.tempStateLabel.x > maxX || this.tempStateLabel.x < minX) {
        this.tempStateLabel.x = Phaser.Math.Clamp(this.tempStateLabel.x, minX, Math.max(minX, maxX));
      }
    }
    if (gameState.temperature >= 80) {
      // 最后 3s 脉冲频率翻倍，让"快炸了"从读数变成能感知的节奏
      const urgent = gameState.temperature >= 95 && typeof meltdownLeft === 'number' && meltdownLeft <= 3;
      this.tempStateLabel.setAlpha(0.6 + 0.4 * Math.sin(this.time.now * (urgent ? 0.024 : 0.012)));
    } else if (this.tempStateLabel.alpha !== 1) {
      this.tempStateLabel.setAlpha(1);
    }

    // §4.3 负载：携带样本 / 背包容量，直接决定移速与冲刺冷却
    const load = describeLoad(gameState.samples, gameState.bagCapacity);
    // 右下数值行（样本 / 负载 / 催化，右对齐链）。文本只放数字与单位，
    // 图标用本地几何纹理；符号区字符在字体子集里缺失会回退系统字体。
    setTextSafe(this.sampleValText, `${gameState.samples}/${gameState.bagCapacity}`);
    setTextSafe(this.loadValText, `${load.percent}%${gameState.carriedGear.length > 0 ? ` +${gameState.carriedGear.length}` : ''}`);
    const loadColor = load.band.speedMult < 0.75 ? '#FF8A4C' : load.band.speedMult < 1 ? '#FFD199' : '#D4E8EE';
    setColorSafe(this.loadValText, loadColor);
    setTextSafe(this.catalValText, gameState.reactionLayers > 0 ? `L${gameState.reactionLayers}` : '');
    // 图标贴在各自文本左侧，间距按图标尺寸算（不写死 18*s）
    const iconGap = this.sampleIcon.displayWidth + 6 * this.s;
    const catalW = gameState.reactionLayers > 0 ? this.catalValText.width + iconGap : 0;
    const loadW = this.loadValText.width + iconGap;
    this.catalValText.setPosition(this.hudRightVal, this.scale.height - 22 * this.s);
    this.loadValText.setPosition(this.hudRightVal - catalW, this.scale.height - 22 * this.s);
    this.sampleValText.setPosition(this.hudRightVal - catalW - loadW, this.scale.height - 22 * this.s);
    // 整条链左界钳制：极窄屏（640×360）+ 满值读数时链条总宽会超过可用宽度，
    // sampleValText 向左出屏（实测 x=-9 CSS px）。钳制到安全左界后整条右移，
    // 允许右端超过 hudRightVal（按钮组在此视口下贴近底部中央，横向重叠可容忍，
    // 优先保证读数可读），但不越过屏幕右缘。
    const chainLeft = this.sampleValText.x - this.sampleValText.width - iconGap * 0.5;
    const safeLeft = 8 * this.s;
    if (chainLeft < safeLeft) {
      const shift = safeLeft - chainLeft;
      this.catalValText.setX(this.catalValText.x + shift);
      this.loadValText.setX(this.loadValText.x + shift);
      this.sampleValText.setX(this.sampleValText.x + shift);
    }
    this.catalIcon.setPosition(this.catalValText.x - iconGap * 0.5, this.scale.height - 22 * this.s)
      .setVisible(gameState.reactionLayers > 0);
    this.loadIcon.setPosition(this.loadValText.x - iconGap * 0.5, this.scale.height - 22 * this.s);
    this.sampleIcon.setPosition(this.sampleValText.x - iconGap * 0.5, this.scale.height - 22 * this.s);
    // 电子数/模式芯片（核心右侧）
    setTextSafe(this.electronValText, `${gameState.freeElectrons}/${gameState.maxFreeElectrons}`);
    // 不用 ◆ 前缀：符号区字符在字体子集里缺失，会回退系统字体（R21）。
    // 氧化/还原已用颜色区分（橙 / 黄），文字本身即可读。
    setTextSafe(this.modeChipText, gameState.mode === 'oxidized' ? '氧化' : '还原');
    setColorSafe(this.modeChipText, gameState.mode === 'oxidized' ? '#FF8A4C' : '#FDE047');
    // 模式芯片 / 催化券跟随电子数文本的实际右缘，避免字号变化后重叠。
    // 必须用文本自身宽度而不是固定偏移：宽度随「0/5」「12/20」与字号一起变。
    const electronRight = this.electronValText.x + this.electronValText.width + 8 * this.s;
    this.modeChipText.setX(electronRight);
    this.couponText.setX(electronRight);
    // 过载/濒死仅以颜色告警
    const esHud = describeElectronState(gameState.valence, gameState.maxValence, gameState.freeElectrons, gameState.maxFreeElectrons, gameState.temperature >= BALANCE.overload.tempThreshold);
    setColorSafe(this.electronValText, esHud.overloaded ? '#FF5C7A' : esHud.overOxidized ? '#FF4D6D' : '#FFFFFF');
    // 条右血量数值（护盾以 +N 追加）
    setTextSafe(this.hpValText, `${Math.max(0, Math.ceil(gameState.ehp))}/${gameState.ehpMax}${gameState.shieldHp > 0 ? ` +${Math.ceil(gameState.shieldHp)}` : ''}`);
    // 窄竖屏下锚点可能比最小文本还靠左（血条被摇杆顶高变窄），
    // 动态把锚点抬到「安全左界 + 当前文本宽」，保证文本左缘不出屏。
    this.hpValText.setX(Math.max(this.hpValText.x, this.hpMinAnchor + this.hpValText.width));
    const theme = ROOM_THEMES[gameState.currentRoomType];
    const layerStr = gameState.currentRoomType === 'finalBoss' ? '最终决战' : getLayerName(gameState.layer);
    // 小地图只用图标：层名/房间文字已删（纯图标 + 颜色语义）

    // 祝福图标芯片列（左缘）：菱形底 + 图标 + 等级徽标（变化时才重建）
    {
      const chipKey = gameState.equippedBoons.map((b) => `${b.id}:${b.level}`).join('|');
      if (chipKey !== this.boonChipKey) {
        this.boonChipKey = chipKey;
        this.boonChipLayer.removeAll(true);
        let cy = 150 * this.s;
        const cx = 34 * this.s;
        for (const b of gameState.equippedBoons) {
          const def = getBoonDef(b.id);
          const color = def ? SCHOOL_COLORS[def.school].light : '#67e8f9';
          const bg = this.add.rectangle(cx, cy, 30 * this.s, 30 * this.s, 0x0b1e2d, 0.85)
            .setAngle(45).setStrokeStyle(2, Phaser.Display.Color.HexStringToColor(color).color, 0.95);
          // 图标用烘焙纹理，不用 add.text(b.icon)：资源键（passive/schoolH…）不是文字，
          // 曾经直接被当字符串渲染出来（规格 R21：不得输出资源键或符号区字符）。
          const parts: Phaser.GameObjects.GameObject[] = [bg];
          const texKey = iconTextureKey(resolveIconName(b.icon));
          if (this.textures.exists(texKey)) {
            parts.push(this.add.image(cx, cy, texKey)
              .setDisplaySize(18 * this.s, 18 * this.s)
              .setTint(Phaser.Display.Color.HexStringToColor(color).color));
          }
          if (b.level > 0) {
            parts.push(this.add.text(cx, cy + 27 * this.s, `Lv.${b.level + 1}`, {
              fontFamily: FONT_STACK, fontSize: `${this.fs(11)}px`, color: '#FDE047'
            }).setOrigin(0.5));
            cy += 60 * this.s;
          } else {
            cy += 50 * this.s;
          }
          this.boonChipLayer.add(parts);
        }
      }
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
    if (!boss || !show) return;
    const total = boss.config ? 1 : 1;
    void total;
    this.bossNameText.setText(boss.config.name);
    const count = gs ? this.countBossElectrons(gs) : 0;
    const maxCount = this.bossMaxElectrons ?? Math.max(1, count);
    if (count > (this.bossMaxElectrons ?? 0)) this.bossMaxElectrons = count;
    const ratio = Phaser.Math.Clamp(count / Math.max(1, maxCount), 0, 1);
    this.bossBarFill.width = Math.max(0, (this.bossBarBg.width - 4) * ratio);
    this.bossPhasePips.forEach((pip, i) => {
      pip.setFillStyle(i < boss.phase ? 0xfde047 : 0x9d4edd, i < boss.phase ? 1 : 0.25);
    });
  }

  private bossMaxElectrons = 0;

  private countBossElectrons(gs: GameSceneRef): number {
    // 通过运行时 Boss 对象读取轨道电子总数（GameScene.bossElectronCount 的等价内联）
    const boss = gs.boss as unknown as { orbits?: { count: number }[] } | null;
    if (!boss?.orbits) return 0;
    return boss.orbits.reduce((sum, o) => sum + o.count, 0);
  }

  /** 低 EHP / 高温危险红晕。 */
  private refreshDangerVignette(): void {
    const ehpRatio = gameState.ehpMax > 0 ? gameState.ehp / gameState.ehpMax : 1;
    const lowHp = ehpRatio < 0.3 ? (0.3 - ehpRatio) / 0.3 : 0;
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
      combatTextPool?: unknown[];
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
    // chemic 式帧率：引擎平滑值 + 本帧瞬时值
    const afps = +this.game.loop.actualFps.toFixed(1);
    const ufps = +(1000 / Math.max(1, this.game.loop.delta)).toFixed(1);
    const alive = game && game.enemies ? game.enemies.filter((e) => e.view.visible).length : 0;
    const boss = game && game.boss && game.boss.view.visible ? '在场' : '—';
    const poolSize = game && game.combatTextPool ? game.combatTextPool.length : 0;
    const active = game && game.scene.isActive() ? '战斗' : '大厅';
    const hitbox = settings.devHitboxEnabled ? '开' : '关';
    const seed = game && game.runSeed !== undefined ? game.runSeed : '—';
    // 卡死排查专用（T14）：「进入战斗几百毫秒后卡死」最常见的三个成因都是
    // **随帧累积**的对象，而不是启动开销，所以必须把它们显式暴露出来：
    //   - displayList：光雾精灵池/掉落物/浮字若只增不减会线性膨胀；
    //   - tweens：每次命中新建的 tween 若未回收会持续累积；
    //   - vapor 粒子数：密度场与精灵池成本都随它线性增长。
    // 若卡死时这三项在持续攀升，就能立刻定位到累积源而不是逐个猜测。
    const gs = game as unknown as GameSceneRef | null;
    const disp = this.children?.list.length ?? 0;
    const twMgr = (game && game.scene && (game.scene as unknown as { tweens?: { getTweens?: () => unknown[] } }).tweens) || null;
    const twCount = twMgr?.getTweens?.().length ?? 0;
    const vap = gs && typeof gs.vaporParticleCount === 'function' ? gs.vaporParticleCount() : '—';
    setTextSafe(
      this.devOverlayText,
      `FPS ${afps}/${ufps} · ${active}\n敌 ${alive} · Boss ${boss}\n` +
      `文本池 ${poolSize} · 碰撞箱 ${hitbox}\n` +
      `对象 ${disp} · tween ${twCount} · 雾粒 ${vap}\n种子 ${seed}`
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
    const cx = W / 2;
    const cy = H / 2;
    const margin = 44;
    const maxX = W - margin;
    const maxY = H - margin;

    const plot = (wx: number, wy: number, color: number, size: number, diamond: boolean, alpha: number): void => {
      if (view.contains(wx, wy)) return;
      const dx = wx - view.centerX;
      const dy = wy - view.centerY;
      const ang = Math.atan2(dy, dx);
      const cos = Math.abs(Math.cos(ang)) < 1e-4 ? 1e-4 : Math.abs(Math.cos(ang));
      const sin = Math.abs(Math.sin(ang)) < 1e-4 ? 1e-4 : Math.abs(Math.sin(ang));
      const t = Math.min((maxX - cx) / cos, (maxY - cy) / sin);
      const ex = cx + Math.cos(ang) * t;
      const ey = cy + Math.sin(ang) * t;
      this.indicatorGfx.fillStyle(color, alpha);
      if (diamond) {
        this.indicatorGfx.save();
        this.indicatorGfx.translateCanvas(ex, ey);
        this.indicatorGfx.rotateCanvas(ang + Math.PI / 4);
        this.indicatorGfx.fillRect(-size, -size, size * 2, size * 2);
        this.indicatorGfx.restore();
      } else {
        this.indicatorGfx.save();
        this.indicatorGfx.translateCanvas(ex, ey);
        this.indicatorGfx.rotateCanvas(ang);
        this.indicatorGfx.fillTriangle(size * 1.4, 0, -size * 0.8, -size, -size * 0.8, size);
        this.indicatorGfx.restore();
      }
      this.indicatorGfx.lineStyle(1.5, 0xffffff, alpha * 0.5);
      if (diamond) {
        this.indicatorGfx.save();
        this.indicatorGfx.translateCanvas(ex, ey);
        this.indicatorGfx.rotateCanvas(ang + Math.PI / 4);
        this.indicatorGfx.strokeRect(-size, -size, size * 2, size * 2);
        this.indicatorGfx.restore();
      }
    };

    let drawn = 0;
    for (const enemy of gs.enemies) {
      if (drawn >= 14) break;
      if (!enemy.view.visible) continue;
      plot(enemy.view.x, enemy.view.y, 0xff5c7a, 7, false, 0.75);
      drawn += 1;
    }
    if (gs.boss && gs.boss.view.visible) {
      plot(gs.boss.view.x, gs.boss.view.y, 0xc084fc, 12, false, 0.95);
    }
    for (const door of gs.roomDoors) {
      const theme = ROOM_THEMES[door.target.type];
      plot(door.x, door.y, theme.boundary, 8, true, 0.85);
    }
  }

  private showEvent(message: string): void {
    this.eventText.setText(message).setAlpha(1);
    this.tweens.add({ targets: this.eventText, alpha: 0, delay: 900, duration: 500 });
  }

  private showElectronDelta(delta: number, color: string): void {
    this.tweens.killTweensOf(this.electronDeltaText);
    this.electronDeltaText
      .setText(`${delta > 0 ? '+' : ''}${delta} e\u207B`)
      .setColor(color)
      .setAlpha(1)
      .setScale(1.6);
    this.tweens.add({ targets: this.electronDeltaText, scale: 1, duration: 200, ease: 'Cubic.out' });
    this.tweens.add({ targets: this.electronDeltaText, alpha: 0, delay: 650, duration: 450 });
  }

  private flashWeaponName(): void {
    const w = getWeapon(gameState.currentWeapon);
    this.weaponText.setText(`[${w.name}]`);
    this.weaponText.setAlpha(1);
    this.tweens.killTweensOf(this.weaponText);
    this.tweens.add({ targets: this.weaponText, alpha: 0, delay: 800, duration: 400 });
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
    this.addButton(layout.dashX, layout.dashY, btnSmallR, '\u00BB', 0x67e8f9, () => {
      mobileInput.dashQueued = true;
    });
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

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch) return;
      if (!persistentTouchEnabled) {
        persistentTouchEnabled = true;
        this.setTouchControlsVisible(true);
      }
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
    // 按钮标签字号按**目标 CSS 像素**给，而不是「半径 × 0.6 设计单位」：
    // 后者会被 FIT 缩放整个吃掉（真机 320×568 实测按钮标签只有 5–7 CSS px）。
    // 按钮半径不再变，标签按 11–13 CSS px 反推，视觉比例与原设计接近但可读。
    const per = displayCssPerUnit(this.scale);
    const targetCss = Math.max(11, Math.min(16, Math.round(radius * 0.6 * per)));
    const text = this.add.text(x, y, label, {
      fontFamily: FONT_STACK,
      fontSize: `${this.fs(targetCss)}px`,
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
