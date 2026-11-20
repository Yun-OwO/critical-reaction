import Phaser from 'phaser';
import { iconTextureKey } from './IconBaker';
import { FONT_STACK } from './fontStack';

/**
 * 房间交互装置的统一视觉构件。
 *
 * ## 为什么要重写（用户 m05864）
 *
 * 「没有利用好游戏的 2.5D 风格，基本全是平面纹理，毫无层次和立体感，也没有和
 * 角色相称的明暗变化，只是简单的单色勾线，因此显得十分简陋。」
 *
 * 上一版的错误在于：**整台装置只有一个色相，靠 `shade(color, 0.42/0.66/0.90)`
 * 做等比压暗**。等比压暗只会改变亮度、不改变明暗结构，读起来仍然是「一块半透明
 * 的彩色板」，而不是「一个有厚度的物体」。而且它没有任何真正的垂直面——顶面菱形
 * 下面直接接两个侧面，屏幕/图标悬空，所以再多的描边也只是勾线。
 *
 * ## 这一版的画法（与玩家角色同一套语言）
 *
 * 玩家 `hydrogen-core.svg` 的规则是：**深色体块 + 三段硬边明暗 + 霓虹勾线 +
 * 极小面积的高光**，不用渐变。装置照抄这套规则：
 *
 *   1. 体块是**固定的深海军蓝**（0x0d2233 / 0x061420 / 0x14384f），不再由主题色
 *      乘出来。主题色只负责**勾线、屏幕、指示灯**——这和角色「暗色身体 + 青色霓虹」
 *      的分工完全一致，也是「和角色相称的明暗变化」的字面意思。
 *   2. 光是**有方向的**（左上，与 `materialCatalog.LIGHT_DIR` 同源）：
 *      顶面最亮、左前侧面中调、右前侧面最暗；受光棱给 1.5px 冷白高光，
 *      背光棱给 2px 近黑分隔线。这是「层次」的来源，不是描边。
 *   3. 三层垂直结构：**地台（矮）+ 机身（高）+ 屏幕板（立起来）**。
 *      屏幕是一块有厚度、有顶盖、有侧壁的**立板**，图标画在屏幕面上，
 *      不再悬空——2.5D 里「立起来的东西」比任何描边都更能读成体积。
 *   4. 接触阴影用 MULTIPLY 两层（紧贴 + 外扩），先让装置「站住」。
 *
 * 染料罐走 `shape: 'circle'`：圆柱罐体（顶面椭圆液面 + 侧壁 + 左上高光弧），
 * 同样按上面四条的明暗分工，而不是一个圆圈。
 */

export type StationTone = 'cyan' | 'gold' | 'violet' | 'mint' | 'rose';

export interface StationPalette {
  /** 主体色（勾线/图标/标签）。 */
  main: number;
  /** 提亮色（受光棱的高光/屏幕辉光）。 */
  light: number;
  /** 标签文字色（十六进制字符串，给 Phaser Text 用）。 */
  css: string;
}

export const STATION_TONES: Record<StationTone, StationPalette> = {
  cyan: { main: 0x67e8f9, light: 0xd6f8ff, css: '#67E8F9' },
  gold: { main: 0xfde047, light: 0xfff7c2, css: '#FDE047' },
  violet: { main: 0xa78bfa, light: 0xd8b4fe, css: '#D8B4FE' },
  mint: { main: 0x5cffb1, light: 0xc8ffe6, css: '#5CFFB1' },
  rose: { main: 0xe879f9, light: 0xf5c8fc, css: '#E879F9' },
};

export interface StationSpec {
  x: number;
  y: number;
  /** ICON_PATHS 里的图标 id（baked 成 `icon:<id>` 纹理）。与 `customIcon` 二选一。 */
  icon?: string;
  /** 自定义图标绘制（例如仪器用的 Graphics 矢量图），优先于 `icon`。 */
  customIcon?: (scene: Phaser.Scene, x: number, y: number, size: number, color: number) => Phaser.GameObjects.GameObject;
  /** 首行：`名称 [E]`。 */
  title: string;
  /** 次行：一句效果说明；省略则只显示首行。 */
  subtitle?: string;
  /** 主题色档位（与 `color` 二选一，`color` 优先）。 */
  tone?: StationTone;
  /** 直接指定主体色（染料房按染料色走）。 */
  color?: number;
  /** 台座形状：矩形（默认，棱柱机身）或圆形（染料罐，圆柱罐体）。 */
  shape?: 'rect' | 'circle';
  /** 台座尺寸（宽 × 高）。默认 96 × 72。 */
  width?: number;
  height?: number;
  /** 图标尺寸，默认 34。 */
  iconSize?: number;
  /** 是否显示四角刻度，默认 true（可交互装置都该有）。 */
  ticks?: boolean;
  /**
   * 是否阻挡通行，默认 true。
   *
   * 为什么默认阻挡（用户 m06293「加高有阻挡箱的地面装置『柱子』，以便玩家区分出
   * 不可通行区域」）：装置是摆在房间地面上的实体，玩家能直接穿过去才是反常的。
   * 一旦阻挡，视觉上就必须**读得出阻挡**——所以矩形装置会额外长出一根立柱
   * （地台 → 柱身 → 设备），凭着「高度」在地图上和可走的格栅地分开。
   * 染料罐本身就是一个大圆柱，不再加柱，但同样注册碰撞。
   */
  blocking?: boolean;
}

/** 装置在地面上的碰撞足迹（调用方据此建静态物理体）。 */
export interface StationObstacle {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 台座本体：矩形或圆形，向下兼容旧的 `view` 字段类型。 */
export type StationShapeObject = Phaser.GameObjects.Rectangle | Phaser.GameObjects.Arc;

export interface StationView {
  x: number;
  y: number;
  /**
   * 遮挡排序用的地面落脚点（装置脚下的 y）。
   * 与玩家 y 比较决定整台装置在玩家前还是后——见 `setDepthBand`。
   */
  sortY: number;
  /** 台座本体——与外层既有的 `view` 字段同义，命中检测/高亮都按它算。 */
  view: StationShapeObject;
  label: Phaser.GameObjects.Text;
  icon: Phaser.GameObjects.GameObject;
  /** 底座碰撞足迹；`blocking: false` 时为 null。 */
  obstacle: StationObstacle | null;
  /** 装置在屏幕上的包围盒（不含标签），用于判断它是否盖住了玩家。 */
  bounds: { left: number; right: number; top: number; bottom: number };
  /**
   * 半透明化：装置挡在玩家前面且正好盖住玩家时调用。
   * 不透明地挡住玩家会让人瞬间找不到自己（Hades 的处理也是让遮挡物变透明），
   * 只淡化体块/图标，标签与刻度保持原样——它们不挡人，也还需要读。
   */
  setGhosted(on: boolean): void;
  /**
   * 2.5D 前后关系：`true` = 装置挡在玩家前面（玩家在装置上方），
   * `false` = 装置在玩家背后。整台装置作为一个深度带整体切换，
   * 同一个值重复调用是 no-op（GameScene 每帧调用不会造成列表重排）。
   */
  setDepthBand(front: boolean): void;
  /** 交互用尽后调用：整体压成灰、停呼吸、状态灯变灰。 */
  setUsed(used: boolean): void;
  /** 按距离调节标签与勾线强度（沿用旧逻辑：近处 1、远处 0.6）。 */
  setNear(near: boolean): void;
  /** 收集到 roomProps / 销毁时调用的全部对象。 */
  objects: Phaser.GameObjects.GameObject[];
}

/** 深海军蓝体块（与角色 SVG 的 #0a2436 / #12455f 同族）。 */
const BODY = Object.freeze({
  topLit: 0x14384f,
  leftLit: 0x0d2233,
  rightDark: 0x061420,
  plinthTop: 0x0f2a3c,
  plinthLeft: 0x081a26,
  plinthRight: 0x040e16,
  screen: 0x04121b,
  screenSide: 0x030c14,
  usedTop: 0x1b2430,
  usedLeft: 0x121a24,
  usedRight: 0x0b1118,
});

/** 阴影倾向色：往这个方向压 = 冷、深、带蓝（不是纯黑，纯黑会脏）。 */
const SHADOW_TINT = 0x030a12;
/** 高光倾向色：往这个方向提 = 冷白。 */
const LIGHT_TINT = 0xe6fbff;

function mix(a: number, b: number, t: number): number {
  const k = Phaser.Math.Clamp(t, 0, 1);
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
  return (Math.round(ar + (br - ar) * k) << 16)
    | (Math.round(ag + (bg - ag) * k) << 8)
    | Math.round(ab + (bb - ab) * k);
}

/** 沿「冷阴影 ↔ 冷高光」轴取值：0 = 最深阴影，1 = 最亮高光。 */
function toneOf(color: number, t: number): number {
  return t < 0.5 ? mix(color, SHADOW_TINT, 1 - t * 2) : mix(color, LIGHT_TINT, (t - 0.5) * 2);
}

function paletteFor(spec: StationSpec): StationPalette {
  if (spec.color !== undefined) {
    const main = spec.color;
    const css = `#${main.toString(16).padStart(6, '0').toUpperCase()}`;
    const light = toneOf(main, 0.86);
    return { main, light, css };
  }
  return STATION_TONES[spec.tone ?? 'cyan'];
}

interface IsoGeometry {
  hw: number;
  hh: number;
  /** 立柱顶端（无柱时等于地台顶面）。 */
  columnTopY: number;
  columnHalfW: number;
  columnHalfH: number;
  columnHeight: number;
  bodyTopY: number;
  bodyBottomY: number;
  plinthTopY: number;
  plinthHalfW: number;
  plinthHalfH: number;
  plinthBottomY: number;
  screenHalfW: number;
  screenTopY: number;
  screenBottomY: number;
  iconY: number;
  labelY: number;
  groundY: number;
}

function layout(x: number, y: number, width: number, height: number, pillar: boolean): IsoGeometry {
  const hw = width / 2;
  const hh = width / 4;                 // 等距 2:1：菱形宽高比固定
  const plinthHalfW = hw * 1.14;
  const plinthHalfH = plinthHalfW / 2;
  const plinthThickness = Math.max(7, height * 0.1);
  const bodyHeight = height * 0.4;

  const plinthTopY = y + height * 0.24;
  // 立柱（用户 m06293「加高有阻挡箱的地面装置『柱子』」）：
  // 阻挡型装置在地台和设备之间插一根窄柱，整台高度约 1.6 倍。
  // 高度是「能不能走过去」最便宜的信号——比任何描边/贴图都直接。
  const columnHeight = pillar ? Math.round(height * 0.78) : 0;
  const columnHalfW = hw * 0.56;
  const columnHalfH = columnHalfW / 2;
  const columnTopY = plinthTopY - 1 - columnHeight;

  const bodyBottomY = columnTopY;
  const bodyTopY = bodyBottomY - bodyHeight;

  const screenHalfW = hw * 0.72;
  const screenHeight = height * 0.54;
  const screenBottomY = bodyTopY + hh * 0.5;
  const screenTopY = screenBottomY - screenHeight;

  return {
    hw,
    hh,
    columnTopY,
    columnHalfW,
    columnHalfH,
    columnHeight,
    bodyTopY,
    bodyBottomY,
    plinthTopY,
    plinthHalfW,
    plinthHalfH,
    plinthBottomY: plinthTopY + plinthThickness,
    screenHalfW,
    screenTopY,
    screenBottomY,
    iconY: (screenTopY + screenBottomY) / 2,
    labelY: screenTopY - 12,
    groundY: plinthTopY + plinthHalfH + plinthThickness * 0.5,
  };
}

/**
 * 创建一台装置。返回的对象**不**负责生命周期——调用方把 `objects` 收进
 * `roomProps`（换房统一清理），与本项目既有约定一致。
 *
 * @param animate 呼吸/浮动的驱动器（FxKit.motif）。传 null 时装置是静态的，
 *                便于截图测试与低画质档。
 */
export function createStation(
  scene: Phaser.Scene,
  spec: StationSpec,
  animate: {
    breathe(target: Phaser.GameObjects.GameObject, o: Record<string, number>): unknown;
    float?(target: Phaser.GameObjects.GameObject, o: Record<string, number>): unknown;
  } | null = null,
): StationView {
  const tone = paletteFor(spec);
  const width = spec.width ?? 96;
  const height = spec.height ?? 72;
  const iconSize = spec.iconSize ?? 34;
  const { x, y } = spec;
  const isVat = spec.shape === 'circle';
  const blocking = spec.blocking !== false;
  // 圆柱罐本身就是个大体积障碍，不再加柱（加柱会读成「花瓶」）；
  // 方形装置靠立柱把「不可通行」写进轮廓。
  const pillar = blocking && !isVat;
  const geo = layout(x, y, width, height, pillar);

  // 圆柱罐没有地台，底部与影/刻度都按罐底算，否则影子会和罐子分家。
  const vatBottomY = geo.plinthTopY + 2;
  const vatHalfW = geo.hw * 1.72 / 2;
  const groundY = isVat ? vatBottomY + vatHalfW * 0.42 : geo.groundY;
  const groundHalfW = isVat ? vatHalfW * 1.5 : geo.plinthHalfW * 1.25;

  // ── 0) 接地：两层 MULTIPLY 接触影 + 一层地面辉光 ───────────────────────
  // MULTIPLY 而不是 ADD：黑色阴影用 ADD 会变成「发亮的加法色」（见 AoBaker）。
  const shadowW = groundHalfW * 2;
  const shadowOuter = scene.add.ellipse(x, groundY + 3, shadowW, shadowW * 0.38, 0x02060c, 0.4)
    .setBlendMode(Phaser.BlendModes.MULTIPLY)
    .setDepth(3);
  const shadowInner = scene.add.ellipse(x, groundY + 1, shadowW * 0.68, shadowW * 0.26, 0x01050a, 0.5)
    .setBlendMode(Phaser.BlendModes.MULTIPLY)
    .setDepth(4);
  const pad = scene.add.ellipse(x, groundY + 1, shadowW * 0.84, shadowW * 0.3, tone.main, 0.1)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(3);

  // ── 1) 体块：地台 + 机身（棱柱）或罐体（圆柱） ────────────────────────
  const gfx = scene.add.graphics().setDepth(6);

  const rimColor = (used: boolean): number => (used ? 0x64748b : tone.main);
  const rimLight = (used: boolean): number => (used ? 0x94a3b8 : tone.light);

  const paintPrism = (used: boolean): void => {
    const top = used ? BODY.usedTop : BODY.topLit;
    const left = used ? BODY.usedLeft : BODY.leftLit;
    const right = used ? BODY.usedRight : BODY.rightDark;

    // ---- 地台：矮一档的棱柱，先把「重量」放下去 ----
    const pTop = used ? BODY.usedTop : BODY.plinthTop;
    const pLeft = used ? BODY.usedLeft : BODY.plinthLeft;
    const pRight = used ? BODY.usedRight : BODY.plinthRight;
    const px = x, pTopY = geo.plinthTopY, phw = geo.plinthHalfW, phh = geo.plinthHalfH;
    const pBot = geo.plinthBottomY;

    gfx.fillStyle(pLeft, 0.95);
    gfx.fillPoints([
      new Phaser.Math.Vector2(px - phw, pTopY),
      new Phaser.Math.Vector2(px, pTopY + phh),
      new Phaser.Math.Vector2(px, pBot + phh),
      new Phaser.Math.Vector2(px - phw, pBot),
    ], true);
    gfx.fillStyle(pRight, 0.95);
    gfx.fillPoints([
      new Phaser.Math.Vector2(px, pTopY + phh),
      new Phaser.Math.Vector2(px + phw, pTopY),
      new Phaser.Math.Vector2(px + phw, pBot),
      new Phaser.Math.Vector2(px, pBot + phh),
    ], true);
    gfx.fillStyle(pTop, 0.92);
    gfx.fillPoints([
      new Phaser.Math.Vector2(px, pTopY - phh),
      new Phaser.Math.Vector2(px + phw, pTopY),
      new Phaser.Math.Vector2(px, pTopY + phh),
      new Phaser.Math.Vector2(px - phw, pTopY),
    ], true);
    // 地台顶面受光棱：左上半圈亮、右下半圈近黑——「棱」是靠亮度差读出来的
    gfx.lineStyle(2, rimLight(used), used ? 0.3 : 0.55);
    gfx.beginPath();
    gfx.moveTo(px + phw, pTopY);
    gfx.lineTo(px, pTopY - phh);
    gfx.lineTo(px - phw, pTopY);
    gfx.strokePath();
    gfx.lineStyle(2, 0x01060c, 0.85);
    gfx.beginPath();
    gfx.moveTo(px - phw, pTopY);
    gfx.lineTo(px, pTopY + phh);
    gfx.lineTo(px + phw, pTopY);
    gfx.strokePath();

    // ---- 立柱（仅阻挡型方形装置）：地台 → 柱身 → 设备 ----
    // 这一段是用户 m06293 的「加高…柱子」。它同时解决两件事：
    // ① 轮廓上直接读得出「这里有实体、绕不过去」；
    // ② 有了竖直的柱身，装置才真正立在 2.5D 空间里（不再是贴在地上的卡片）。
    if (geo.columnHeight > 0) {
      const chw = geo.columnHalfW;
      const chh = geo.columnHalfH;
      const cTop = geo.columnTopY;
      const cBot = geo.plinthTopY - 1;
      const cLeft = mix(left, 0x01060c, 0.22);
      const cRight = mix(right, 0x01060c, 0.18);
      gfx.fillStyle(cLeft, 0.98);
      gfx.fillPoints([
        new Phaser.Math.Vector2(x - chw, cTop),
        new Phaser.Math.Vector2(x, cTop + chh),
        new Phaser.Math.Vector2(x, cBot + chh),
        new Phaser.Math.Vector2(x - chw, cBot),
      ], true);
      gfx.fillStyle(cRight, 0.98);
      gfx.fillPoints([
        new Phaser.Math.Vector2(x, cTop + chh),
        new Phaser.Math.Vector2(x + chw, cTop),
        new Phaser.Math.Vector2(x + chw, cBot),
        new Phaser.Math.Vector2(x, cBot + chh),
      ], true);
      // 三道环箍：水平方向的重复结构才把「竖直高度」读出来（纯色柱身只会读成一块长条）
      gfx.lineStyle(1, rimColor(used), used ? 0.08 : 0.18);
      for (let ring = 1; ring <= 3; ring += 1) {
        const ry = cBot - (geo.columnHeight * ring) / 4;
        gfx.beginPath();
        gfx.moveTo(x - chw, ry);
        gfx.lineTo(x, ry + chh);
        gfx.lineTo(x + chw, ry);
        gfx.strokePath();
      }
      // 受光左棱 / 背光右棱 / 中缝：与机身同一套明暗分工
      gfx.lineStyle(1.5, rimLight(used), used ? 0.22 : 0.6);
      gfx.lineBetween(x - chw, cTop, x - chw, cBot);
      gfx.lineStyle(2, 0x01060c, 0.9);
      gfx.lineBetween(x + chw, cTop, x + chw, cBot);
      gfx.lineStyle(1, rimColor(used), used ? 0.12 : 0.3);
      gfx.lineBetween(x, cTop + chh, x, cBot + chh);
      // 柱顶台面：设备从这里「坐」上去，所以要比柱身亮一档
      gfx.fillStyle(mix(used ? BODY.usedTop : BODY.topLit, 0x01060c, 0.25), 0.95);
      gfx.fillPoints([
        new Phaser.Math.Vector2(x, cTop - chh),
        new Phaser.Math.Vector2(x + chw, cTop),
        new Phaser.Math.Vector2(x, cTop + chh),
        new Phaser.Math.Vector2(x - chw, cTop),
      ], true);
    }

    // ---- 机身 ----
    const hw = geo.hw, hh = geo.hh, bTop = geo.bodyTopY, bBot = geo.bodyBottomY;
    gfx.fillStyle(left, 0.96);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x - hw, bTop),
      new Phaser.Math.Vector2(x, bTop + hh),
      new Phaser.Math.Vector2(x, bBot + hh),
      new Phaser.Math.Vector2(x - hw, bBot),
    ], true);
    gfx.fillStyle(right, 0.97);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, bTop + hh),
      new Phaser.Math.Vector2(x + hw, bTop),
      new Phaser.Math.Vector2(x + hw, bBot),
      new Phaser.Math.Vector2(x, bBot + hh),
    ], true);
    gfx.fillStyle(top, 0.9);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, bTop - hh),
      new Phaser.Math.Vector2(x + hw, bTop),
      new Phaser.Math.Vector2(x, bTop + hh),
      new Phaser.Math.Vector2(x - hw, bTop),
    ], true);

    // 机身左侧面的受光渐变带（硬边两段，不用渐变）：靠左上 34% 更亮
    gfx.fillStyle(mix(left, rimLight(used), 0.18), 0.5);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x - hw, bTop),
      new Phaser.Math.Vector2(x - hw * 0.62, bTop + hh * 0.38),
      new Phaser.Math.Vector2(x - hw * 0.62, bBot + hh * 0.38),
      new Phaser.Math.Vector2(x - hw, bBot),
    ], true);

    // 受光棱（左上两条）：冷白 1.5px —— 全图最亮的结构线
    gfx.lineStyle(1.5, rimLight(used), used ? 0.35 : 0.9);
    gfx.beginPath();
    gfx.moveTo(x - hw, bBot);
    gfx.lineTo(x - hw, bTop);
    gfx.lineTo(x, bTop - hh);
    gfx.lineTo(x + hw, bTop);
    gfx.strokePath();
    // 背光棱（右下两条）：近黑 2px，把体块从深色背景里切出来
    gfx.lineStyle(2, 0x01060c, 0.9);
    gfx.beginPath();
    gfx.moveTo(x + hw, bTop);
    gfx.lineTo(x + hw, bBot);
    gfx.lineTo(x, bBot + hh);
    gfx.lineTo(x - hw, bBot);
    gfx.strokePath();
    // 中缝（左/右面交界）：主题色 2px，交代朝向
    gfx.lineStyle(2, rimColor(used), used ? 0.35 : 0.62);
    gfx.beginPath();
    gfx.moveTo(x, bTop + hh);
    gfx.lineTo(x, bBot + hh);
    gfx.strokePath();
    // 顶面轮廓：主题色 1.5px（不封口，避免顶面像贴纸）
    gfx.lineStyle(1.5, rimColor(used), used ? 0.4 : 0.8);
    gfx.strokePoints([
      new Phaser.Math.Vector2(x, bTop - hh),
      new Phaser.Math.Vector2(x + hw, bTop),
      new Phaser.Math.Vector2(x, bTop + hh),
      new Phaser.Math.Vector2(x - hw, bTop),
    ], true, true);
    // 顶面靠后的一条淡光带：地面反射光打回来，避免顶面死黑
    gfx.lineStyle(1, rimLight(used), used ? 0.1 : 0.28);
    gfx.lineBetween(x - hw * 0.72, bTop - hh * 0.28, x + hw * 0.72, bTop - hh * 0.28);
  };

  const paintVat = (used: boolean): void => {
    const left = used ? BODY.usedLeft : BODY.leftLit;
    const right = used ? BODY.usedRight : BODY.rightDark;
    const liquid = used ? 0x3f4c5c : tone.main;
    const cx = x;
    const topY = geo.bodyTopY;
    const bottomY = geo.plinthTopY + 2;
    const rw = geo.hw * 1.72;
    const rh = rw / 2;
    const halfRw = rw / 2;
    const bodyH = bottomY - topY;

    // 罐身：不要用 arc 路径拼（Phaser 的 arc 方向与 SVG 相反，容易画出蝴蝶结），
    // 用「矩形 + 椭圆」叠出圆柱：底部椭圆 → 左右两半矩形 → 顶部液面。
    gfx.fillStyle(right, 0.97);
    gfx.fillEllipse(cx, bottomY, rw, rh);
    gfx.fillRect(cx, topY, halfRw, bodyH);
    gfx.fillStyle(left, 0.97);
    gfx.fillRect(cx - halfRw, topY, halfRw, bodyH);
    // 罐底压暗：地面反射不到罐子下缘
    gfx.fillStyle(0x01060c, 0.4);
    gfx.fillRect(cx - halfRw, bottomY - bodyH * 0.14, rw, bodyH * 0.14);
    // 液面：椭圆 + 亮边 + 左上高光弧（弧只用 strokeEllipse 的前半段近似）
    gfx.fillStyle(liquid, 0.34);
    gfx.fillEllipse(cx, topY, rw, rh);
    gfx.lineStyle(2, rimColor(used), used ? 0.35 : 0.92);
    gfx.strokeEllipse(cx, topY, rw, rh);
    // 后缘高光必须沿**椭圆**走：用圆形 arc 会画出一条悬在罐口的「提手」
    // （圆半径 = 半宽，但罐口是 2:1 椭圆，两者永远对不上）。
    const rim: Phaser.Math.Vector2[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const a = Math.PI + (i / 14) * Math.PI;   // 上半圈 = 后缘
      rim.push(new Phaser.Math.Vector2(cx + Math.cos(a) * halfRw, topY + Math.sin(a) * rh * 0.5));
    }
    gfx.lineStyle(1.5, rimLight(used), used ? 0.2 : 0.8);
    gfx.strokePoints(rim, false, false);
    // 左缘受光竖线 / 右缘背光竖线：圆柱的「两条边」就是体积的来源
    gfx.lineStyle(1.5, rimLight(used), used ? 0.28 : 0.85);
    gfx.lineBetween(cx - halfRw, topY, cx - halfRw, bottomY);
    gfx.lineStyle(2, 0x01060c, 0.9);
    gfx.lineBetween(cx + halfRw, topY, cx + halfRw, bottomY);
    // 中缝：左亮右暗的分界，避免读成一个纯色圆筒
    gfx.lineStyle(1, rimColor(used), used ? 0.12 : 0.3);
    gfx.lineBetween(cx, topY + rh * 0.5, cx, bottomY);
  };

  // ── 2) 屏幕立板（仅棱柱机身）：有厚度、有顶盖、有侧壁 ──────────────────
  const paintScreen = (used: boolean): void => {
    if (isVat) return;
    const sw = geo.screenHalfW;
    const top = geo.screenTopY;
    const bot = geo.screenBottomY;
    const depth = Math.max(4, width * 0.05);   // 板厚（右上偏移）
    const face = used ? 0x05080d : BODY.screen;

    // 右侧壁（板厚）
    gfx.fillStyle(used ? 0x0a1119 : BODY.screenSide, 0.96);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x + sw, top),
      new Phaser.Math.Vector2(x + sw + depth, top - depth * 0.55),
      new Phaser.Math.Vector2(x + sw + depth, bot - depth * 0.55),
      new Phaser.Math.Vector2(x + sw, bot),
    ], true);
    // 顶盖
    gfx.fillStyle(used ? BODY.usedTop : BODY.topLit, 0.95);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x - sw, top),
      new Phaser.Math.Vector2(x - sw + depth, top - depth * 0.55),
      new Phaser.Math.Vector2(x + sw + depth, top - depth * 0.55),
      new Phaser.Math.Vector2(x + sw, top),
    ], true);
    // 屏幕面
    gfx.fillStyle(face, 0.97);
    gfx.fillRect(x - sw, top, sw * 2, bot - top);
    // 屏内框：主题色 1.5px（内缩 4px），这是「这是一块屏幕」的语义
    gfx.lineStyle(1.5, rimColor(used), used ? 0.25 : 0.55);
    gfx.strokeRect(x - sw + 4, top + 4, sw * 2 - 8, bot - top - 8);
    // 左上受光棱（冷白 2px）+ 右下背光棱
    gfx.lineStyle(2, rimLight(used), used ? 0.28 : 0.85);
    gfx.beginPath();
    gfx.moveTo(x - sw, bot);
    gfx.lineTo(x - sw, top);
    gfx.lineTo(x - sw + depth, top - depth * 0.55);
    gfx.strokePath();
    gfx.lineStyle(2, 0x01060c, 0.85);
    gfx.beginPath();
    gfx.moveTo(x + sw, top);
    gfx.lineTo(x + sw, bot);
    gfx.strokePath();
    // 屏幕底部的一条细扫描线：让面不是纯色块
    gfx.lineStyle(1, rimColor(used), used ? 0.1 : 0.22);
    gfx.lineBetween(x - sw + 6, bot - 9, x + sw - 6, bot - 9);
  };

  const paint = (used: boolean): void => {
    gfx.clear();
    if (isVat) paintVat(used);
    else { paintPrism(used); paintScreen(used); }
  };
  paint(false);

  // ── 3) 屏幕辉光：图标背后一层 ADD 椭圆（不是边框发光，是「屏幕在亮」）────
  const glow = scene.add.ellipse(
    x, isVat ? geo.bodyTopY : geo.iconY,
    (isVat ? geo.hw * 1.5 : geo.screenHalfW * 1.5),
    (isVat ? geo.hw * 0.7 : (geo.screenBottomY - geo.screenTopY) * 0.62),
    tone.main, 0.12,
  ).setBlendMode(Phaser.BlendModes.ADD).setDepth(isVat ? 5 : 7);

  // ── 4) 图标：画在屏幕面上（不悬空）────────────────────────────────────
  const iconY = isVat ? geo.bodyTopY : geo.iconY;
  const icon = spec.customIcon
    ? spec.customIcon(scene, x, iconY, iconSize, tone.main)
    : scene.add.image(x, iconY, iconTextureKey(spec.icon ?? 'core'))
      .setTint(tone.main)
      .setDisplaySize(iconSize, iconSize)
      .setDepth(8);
  if ('setDepth' in icon) (icon as Phaser.GameObjects.Image).setDepth(8);

  // ── 5) 指示灯：机身顶面右前角一颗菱形灯 + 光晕 ─────────────────────────
  const lampX = isVat ? x + geo.hw * 0.78 : x + geo.hw * 0.6;
  const lampY = isVat ? geo.bodyTopY + geo.hw * 0.22 : geo.bodyTopY + geo.hh * 0.1;
  const lampGlow = scene.add.circle(lampX, lampY, 9, tone.light, 0.14)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(7);
  const lamp = scene.add.rectangle(lampX, lampY, 5, 5, tone.light, 0.95)
    .setAngle(45)
    .setDepth(8);

  // ── 6) 四角刻度：交互语义的括号（只画四角，不画整框）──────────────────
  const tickGfx = scene.add.graphics().setDepth(9);
  const drawTicks = (used: boolean): void => {
    tickGfx.clear();
    if (spec.ticks === false) return;
    const halfW = (isVat ? geo.hw * 1.02 : Math.max(geo.hw, geo.screenHalfW)) + 14;
    const topY = (isVat ? geo.bodyTopY - geo.hw * 0.62 : geo.screenTopY) - 4;
    const botY = (isVat ? groundY : geo.plinthBottomY + geo.plinthHalfH) + 8;
    const len = 11;
    tickGfx.lineStyle(2, used ? 0x475569 : tone.light, used ? 0.25 : 0.6);
    for (const sx of [-1, 1]) {
      for (const sy of [0, 1]) {
        const cx = x + sx * halfW;
        const cy = sy === 0 ? topY : botY;
        tickGfx.lineBetween(cx, cy, cx - sx * len, cy);
        tickGfx.lineBetween(cx, cy, cx, cy + (sy === 0 ? len : -len));
      }
    }
  };
  drawTicks(false);

  // ── 7) 标签 ────────────────────────────────────────────────────────────
  const labelY = isVat ? geo.bodyTopY - geo.hw * 0.6 - 20 : geo.labelY;
  const label = scene.add.text(x, labelY, spec.subtitle ? `${spec.title}\n${spec.subtitle}` : spec.title, {
    color: tone.css,
    fontFamily: FONT_STACK,
    fontSize: '15px',
    align: 'center',
  }).setOrigin(0.5, 1).setDepth(10);
  label.setShadow(0, 1, '#03080e', 4, true, true);
  // 副标题可能很长（染料房带「进化 Lv.0→1」）；限宽换行，否则两侧会被视口裁掉。
  label.setWordWrapWidth(Math.max(180, width * 3), true);

  // view 保留给旧调用方（换房清理/距离提示读 x,y），本身不可见
  const view: StationShapeObject = scene.add.rectangle(
    x, (geo.screenTopY + geo.plinthBottomY) / 2, width * 1.1, height * 1.7, tone.main, 0,
  ).setDepth(5).setAlpha(0);

  // ── 8) 2.5D 深度带 ────────────────────────────────────────────────────
  // 旧版把每个部件的 depth 写死成 3…10，恒小于玩家的 100——装置永远被玩家踩在
  // 脚下，既不会挡住玩家、也不会被玩家挡住，等于没有前后关系（用户 m06293
  // 「注意处理…2.5D 遮挡关系」）。
  // 这里改成**整台装置一个深度带**：要么全在玩家背后（98.x），要么全在玩家前面
  // （101.x），带内按部件顺序微调 0.06。玩家深度固定 100、敌人分带 99.4/100.5，
  // 所以两个带都不会插进敌人的前后关系里。
  type DepthPart = Phaser.GameObjects.GameObject & { setDepth(depth: number): unknown };
  const parts: DepthPart[] =
    [shadowOuter, shadowInner, pad, gfx, glow, view, icon, lampGlow, lamp, tickGfx, label] as DepthPart[];
  const DEPTH_BEHIND = 98;
  const DEPTH_FRONT = 101;
  let bandFront: boolean | null = null;
  const applyBand = (front: boolean): void => {
    if (bandFront === front) return;   // 每帧调用：同带内不再碰深度，避免列表反复标脏
    bandFront = front;
    const base = front ? DEPTH_FRONT : DEPTH_BEHIND;
    for (let i = 0; i < parts.length; i += 1) parts[i].setDepth(base + i * 0.06);
  };
  applyBand(false);

  // 地面碰撞足迹：略小于视觉底座（与地形棱柱一致的「贴边走位」留白）
  const obstacle: StationObstacle | null = blocking
    ? (isVat
      ? { x, y: groundY - 2, width: vatHalfW * 1.5, height: vatHalfW * 0.7 }
      : { x, y: groundY - 2, width: geo.plinthHalfW * 1.24, height: geo.plinthHalfH * 1.24 })
    : null;

  if (animate) {
    animate.breathe(pad, { alphaFrom: 0.06, alphaTo: 0.16, durationMs: 1600 });
    animate.breathe(lampGlow, { alphaFrom: 0.1, alphaTo: 0.26, durationMs: 900 });
    animate.breathe(lamp, { alphaFrom: 0.55, alphaTo: 1, durationMs: 900 });
  }

  const bounds = {
    left: x - geo.plinthHalfW,
    right: x + geo.plinthHalfW,
    top: isVat ? geo.bodyTopY - geo.hw * 0.6 : geo.screenTopY,
    bottom: isVat ? groundY : geo.plinthBottomY + geo.plinthHalfH,
  };
  let ghosted = false;
  let used = false;
  return {
    x,
    y,
    sortY: groundY,
    view,
    label,
    icon,
    obstacle,
    setDepthBand(front: boolean) {
      applyBand(front);
    },
    bounds,
    setGhosted(on: boolean) {
      if (ghosted === on) return;
      ghosted = on;
      const a = on ? 0.55 : 1;
      gfx.setAlpha(a);
      glow.setAlpha(a);
      (icon as Phaser.GameObjects.Image & { setAlpha(a: number): unknown }).setAlpha?.(on ? 0.5 : 1);
      lampGlow.setAlpha(a);
      lamp.setAlpha(a);
      shadowOuter.setAlpha(on ? 0.2 : 0.4);
      shadowInner.setAlpha(on ? 0.24 : 0.5);
    },
    objects: [shadowOuter, shadowInner, pad, gfx, glow, view, icon, lampGlow, lamp, tickGfx, label],
    setUsed(next: boolean) {
      used = next;
      paint(used);
      drawTicks(used);
      if ('setTint' in icon) (icon as Phaser.GameObjects.Image).setTint(used ? 0x64748b : tone.main);
      (icon as Phaser.GameObjects.Image & { setAlpha?: (a: number) => unknown }).setAlpha?.(used ? 0.4 : 1);
      glow.setFillStyle(used ? 0x475569 : tone.main, used ? 0.02 : 0.12);
      lamp.setFillStyle(used ? 0x475569 : tone.light, used ? 0.5 : 0.95);
      lampGlow.setFillStyle(used ? 0x475569 : tone.light, used ? 0.03 : 0.14);
      pad.setAlpha(used ? 0.03 : 0.1);
      shadowOuter.setAlpha(used ? 0.25 : 0.4);
      shadowInner.setAlpha(used ? 0.3 : 0.5);
      label.setAlpha(used ? 0.45 : 1);
    },
    setNear(near: boolean) {
      if (used) return;
      label.setAlpha(near ? 1 : 0.6);
      tickGfx.setAlpha(near ? 1 : 0.62);
      glow.setFillStyle(tone.main, near ? 0.18 : 0.1);
      if ('setScale' in icon) {
        const img = icon as Phaser.GameObjects.Image;
        img.setScale((img.width > 0 ? iconSize / img.width : 1) * (near ? 1.05 : 1));
      }
    },
  };
}
