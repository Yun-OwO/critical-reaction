import Phaser from 'phaser';
import { FIELD_TEXTURE_SCALE } from './fieldScale';
import { iconTextureKey } from './IconBaker';
import { FONT_STACK } from './fontStack';
import { currentViewportMetrics, designPxForCssPx, isTouchDevice, minReadableCssPx } from '../ui/uiScale';
import { P } from '../../config/params';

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

/** 构件形状名（见 `StationSpec.shape` 的注释）。 */
export type StationShapeName = 'rect' | 'circle' | 'crate' | 'gate' | 'basin' | 'stall' | 'plinth';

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
  /** 装置名称。世界内只显示这一行（用户 2026-11-28：只留名称，不要描述）。 */
  title: string;
  /**
   * 名称在**屏幕上**的目标字号（CSS px），省略时按形制取默认：
   * 门/水池/摊位 13、终端 12.5、罐/箱/小台座 12。
   *
   * 注意这里不是设计像素：实际 Phaser 字号由 `designPxForCssPx()` 按当前
   * 内部分辨率/窗口比例/相机 zoom 反算，保证换设备后落屏大小一致。
   */
  labelSize?: number;
  /** 主题色档位（与 `color` 二选一，`color` 优先）。 */
  tone?: StationTone;
  /** 直接指定主体色（染料房按染料色走）。 */
  color?: number;
  /**
   * 构件形状。
   *
   * 为什么不止两种（用户 m07910「交互点立体化覆盖不全，大厅各个『柜子』，房间
   * 出口、宝箱、商店等未重做」）：上一轮只把局内三台设备（事件终端 / 仪器 / 染料罐）
   * 换成了棱柱语言，其余交互点仍是「一个矩形 + 一圈描边」，同一张地图里两种画法
   * 并存，读起来就像半成品。这一版把剩下的交互点全部收进同一套构件：
   *
   *   - `rect`   立式终端：地台 + 立柱 + 机身 + 屏幕立板（默认）
   *   - `circle` 圆柱罐体（染料）
   *   - `crate`  宝箱：矮台座 + 箱体 + 外挑箱盖 + 束带 + 锁扣
   *   - `gate`   房间出口：两根门柱 + 过梁 + 门槛菱形 + 门内光幕
   *   - `basin`  恢复水池：外圈石沿 + 内凹水面 + 前缘受光
   *   - `stall`  诡商摊位：柜台 + 后立招牌板 + 台面上的货箱
   *   - `plinth` 投资台：单层台座 + 台面刻纹（比 stall 矮一档）
   *
   * 全部共用同一套明暗分工（左上主光、顶面最亮、左前中调、右前最暗、受光棱冷白、
   * 背光棱近黑）与同一套接地（两层 MULTIPLY 接触影 + ADD 地面辉光）。
   */
  shape?: StationShapeName;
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
  /**
   * 绝对深度基准。省略时用局内的固定双带（98/101，玩家深度固定 100）；
   * 大厅等玩家深度随 y 变化的场景传 `depthFromXZ(y, 100)`，装置就与玩家
   * 按 y 自然排序（世界是静态的，排序在创建时定死即可）。
   */
  depthBase?: number;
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
  plinthThickness: number;
  screenHalfW: number;
  screenTopY: number;
  screenBottomY: number;
  iconY: number;
  labelY: number;
  groundY: number;
  /** `shape:'gate'`：两根门柱。 */
  post?: { span: number; halfW: number; topY: number; botY: number };
  /** `shape:'gate'`：横跨门柱的过梁。 */
  lintel?: { halfW: number; topY: number; thick: number };
  /** `shape:'crate'`：外挑的箱盖。 */
  lid?: { halfW: number; topY: number; thick: number };
  /** `shape:'basin'`：石沿与内凹。 */
  basin?: { halfW: number; topY: number; thick: number; inner: number };
  /** `shape:'stall'`：后立招牌板。 */
  board?: { halfW: number; topY: number; botY: number; thick: number };
}

function layout(
  x: number,
  y: number,
  width: number,
  height: number,
  pillar: boolean,
  form: StationShapeName,
): IsoGeometry {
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

  const base: IsoGeometry = {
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
    plinthThickness,
    screenHalfW,
    screenTopY,
    screenBottomY,
    iconY: (screenTopY + screenBottomY) / 2,
    labelY: screenTopY - 12,
    groundY: plinthTopY + plinthHalfH + plinthThickness * 0.5,
  };

  // ── 其余构件：各自的重心比终端低，都不长立柱 ──────────────────────────
  if (form === 'crate') {
    // 宝箱：矮台座 → 箱体 → 外挑箱盖。整体压在地图上，读作「可以蹲下打开的箱子」。
    const pTop = y + height * 0.30;
    const pHalfW = hw * 1.06;
    const pThick = Math.max(5, height * 0.07);
    const bTop = pTop - 1 - height * 0.40;
    const bBot = pTop - 1;
    const lidThick = Math.max(6, height * 0.13);
    const lidHalfW = hw * 1.16;
    return {
      ...base,
      plinthTopY: pTop,
      plinthHalfW: pHalfW,
      plinthHalfH: pHalfW / 2,
      plinthBottomY: pTop + pThick,
      plinthThickness: pThick,
      bodyTopY: bTop,
      bodyBottomY: bBot,
      screenHalfW: hw * 0.8,
      screenTopY: bTop - hh * 0.4,
      screenBottomY: bTop + (bBot - bTop) * 0.52,
      iconY: bTop + (bBot - bTop) * 0.52,
      labelY: bTop - lidThick - hh * 0.5 - 12,
      groundY: pTop + pHalfW / 2 + pThick * 0.5,
      lid: { halfW: lidHalfW, topY: bTop - lidThick, thick: lidThick },
    };
  }

  if (form === 'gate') {
    // 房间出口：两根门柱 + 过梁 + 门内光幕。不阻挡（玩家要能走进去）。
    const postHalfW = hw * 0.19;
    const span = hw * 0.8;
    const postTop = y - height * 0.44;
    const postBot = y + height * 0.14;
    const lintelThick = Math.max(8, height * 0.13);
    return {
      ...base,
      plinthTopY: postBot,
      plinthHalfW: span + postHalfW,
      plinthHalfH: (span + postHalfW) / 2,
      plinthBottomY: postBot + lintelThick * 0.4,
      plinthThickness: lintelThick * 0.4,
      bodyTopY: postTop,
      bodyBottomY: postBot,
      screenHalfW: span - postHalfW * 0.4,
      screenTopY: postTop - lintelThick - 4,
      screenBottomY: postTop,
      iconY: postTop - lintelThick * 0.5,
      labelY: postTop - lintelThick - hh * 0.5 - 14,
      groundY: postBot + (span + postHalfW) / 2 * 0.5,
      post: { span, halfW: postHalfW, topY: postTop, botY: postBot },
      lintel: { halfW: span + postHalfW, topY: postTop - lintelThick, thick: lintelThick },
    };
  }

  if (form === 'basin') {
    // 恢复水池：一圈石沿 + 内凹的暗腔 + 水面。不阻挡（玩家要踩进水里）。
    const rimHalfW = hw * 1.0;
    const rimTop = y - height * 0.06;
    const rimThick = Math.max(7, height * 0.18);
    return {
      ...base,
      plinthTopY: rimTop,
      plinthHalfW: rimHalfW,
      plinthHalfH: rimHalfW / 2,
      plinthBottomY: rimTop + rimThick,
      plinthThickness: rimThick,
      bodyTopY: rimTop,
      bodyBottomY: rimTop + rimThick,
      screenHalfW: rimHalfW * 0.74,
      screenTopY: rimTop - rimHalfW * 0.5,
      screenBottomY: rimTop + 2,
      iconY: rimTop,
      labelY: rimTop - rimHalfW * 0.5 - 14,
      groundY: rimTop + rimHalfW / 2 + rimThick * 0.5,
      basin: { halfW: rimHalfW, topY: rimTop, thick: rimThick, inner: 0.74 },
    };
  }

  if (form === 'stall') {
    // 诡商柜台：宽而矮的台面 + 后立招牌板 + 台面货箱。阻挡（绕着走）。
    const cHalfW = hw * 1.12;
    const cTop = y - height * 0.12;
    const cThick = Math.max(9, height * 0.4);
    const boardThick = Math.max(5, width * 0.06);
    return {
      ...base,
      plinthTopY: cTop + cThick * 0.34,
      plinthHalfW: cHalfW * 0.9,
      plinthHalfH: cHalfW * 0.9 / 2,
      plinthBottomY: cTop + cThick * 1.34,
      plinthThickness: cThick,
      bodyTopY: cTop,
      bodyBottomY: cTop + cThick,
      screenHalfW: cHalfW * 0.62,
      screenTopY: cTop - height * 0.5,
      screenBottomY: cTop - boardThick,
      iconY: cTop - height * 0.5 + (height * 0.5 - boardThick) * 0.5,
      labelY: cTop - height * 0.5 - cHalfW * 0.5 - 10,
      groundY: cTop + cThick + cHalfW * 0.5 * 0.5,
      board: { halfW: cHalfW * 0.62, topY: cTop - height * 0.5, botY: cTop - boardThick, thick: boardThick },
    };
  }

  if (form === 'plinth') {
    // 投资台：单层台座 + 台面刻纹，比柜台矮一档。
    const pHalfW = hw * 1.0;
    const pThick = Math.max(8, height * 0.34);
    const pTop = y - height * 0.06;
    return {
      ...base,
      plinthTopY: pTop,
      plinthHalfW: pHalfW,
      plinthHalfH: pHalfW / 2,
      plinthBottomY: pTop + pThick,
      plinthThickness: pThick,
      bodyTopY: pTop,
      bodyBottomY: pTop + pThick,
      screenHalfW: pHalfW * 0.7,
      screenTopY: pTop - pHalfW * 0.5,
      screenBottomY: pTop,
      iconY: pTop - height * 0.16,
      labelY: pTop - pHalfW * 0.5 - 12,
      groundY: pTop + pHalfW / 2 + pThick * 0.5,
    };
  }

  return base;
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
    interpolate(
      target: object | object[],
      tracks: Readonly<Record<string, readonly number[]>>,
      options?: { durationMs?: number; delayMs?: number; ease?: string },
    ): unknown;
    float?(target: Phaser.GameObjects.GameObject, o: Record<string, number>): unknown;
  } | null = null,
): StationView {
  const tone = paletteFor(spec);
  const width = spec.width ?? 96;
  const height = spec.height ?? 72;
  const iconSize = spec.iconSize ?? 34;
  const { x, y } = spec;
  const form = spec.shape ?? 'rect';
  const isVat = form === 'circle';
  // 门与水池**必须**能走进去（玩家踩进水里才回血、走到门口才换房），
  // 所以这两类默认不阻挡；其余构件默认是实体。
  const blocking = spec.blocking ?? (form !== 'gate' && form !== 'basin');
  // 圆柱罐本身就是个大体积障碍，不再加柱（加柱会读成「花瓶」）；
  // 只有立式终端靠立柱把「不可通行」写进轮廓——宝箱/柜台自身的轮廓已经够厚。
  const pillar = blocking && form === 'rect';
  const geo = layout(x, y, width, height, pillar, form);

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

  /** 通用等距箱体：顶面菱形 + 左/右前侧面 + 三向棱线。 */
  const paintBox = (
    bx: number,
    cy: number,
    boxHw: number,
    thickness: number,
    cols: { top: number; left: number; right: number },
    used: boolean,
    opts?: { seam?: boolean; alpha?: number },
  ): void => {
    const bhh = boxHw / 2;
    const a = opts?.alpha ?? 0.96;
    // 左前侧面（受光中调）
    gfx.fillStyle(cols.left, a);
    gfx.fillPoints([
      new Phaser.Math.Vector2(bx - boxHw, cy),
      new Phaser.Math.Vector2(bx, cy + bhh),
      new Phaser.Math.Vector2(bx, cy + bhh + thickness),
      new Phaser.Math.Vector2(bx - boxHw, cy + thickness),
    ], true);
    // 右前侧面（最暗）
    gfx.fillStyle(cols.right, a);
    gfx.fillPoints([
      new Phaser.Math.Vector2(bx, cy + bhh),
      new Phaser.Math.Vector2(bx + boxHw, cy),
      new Phaser.Math.Vector2(bx + boxHw, cy + thickness),
      new Phaser.Math.Vector2(bx, cy + bhh + thickness),
    ], true);
    // 顶面（最亮）
    gfx.fillStyle(cols.top, 0.92);
    gfx.fillPoints([
      new Phaser.Math.Vector2(bx, cy - bhh),
      new Phaser.Math.Vector2(bx + boxHw, cy),
      new Phaser.Math.Vector2(bx, cy + bhh),
      new Phaser.Math.Vector2(bx - boxHw, cy),
    ], true);
    // 受光棱（左上两条）+ 背光棱（右下两条）+ 中缝
    gfx.lineStyle(1.5, rimLight(used), used ? 0.3 : 0.8);
    gfx.beginPath();
    gfx.moveTo(bx - boxHw, cy + thickness);
    gfx.lineTo(bx - boxHw, cy);
    gfx.lineTo(bx, cy - bhh);
    gfx.lineTo(bx + boxHw, cy);
    gfx.strokePath();
    gfx.lineStyle(2, 0x01060c, 0.88);
    gfx.beginPath();
    gfx.moveTo(bx + boxHw, cy);
    gfx.lineTo(bx + boxHw, cy + thickness);
    gfx.lineTo(bx, cy + bhh + thickness);
    gfx.lineTo(bx - boxHw, cy + thickness);
    gfx.strokePath();
    if (opts?.seam !== false) {
      gfx.lineStyle(2, rimColor(used), used ? 0.3 : 0.55);
      gfx.beginPath();
      gfx.moveTo(bx, cy + bhh);
      gfx.lineTo(bx, cy + bhh + thickness);
      gfx.strokePath();
    }
  };

  const boxCols = (used: boolean): { top: number; left: number; right: number } => ({
    top: used ? BODY.usedTop : BODY.topLit,
    left: used ? BODY.usedLeft : BODY.leftLit,
    right: used ? BODY.usedRight : BODY.rightDark,
  });
  const plinthCols = (used: boolean): { top: number; left: number; right: number } => ({
    top: used ? BODY.usedTop : BODY.plinthTop,
    left: used ? BODY.usedLeft : BODY.plinthLeft,
    right: used ? BODY.usedRight : BODY.plinthRight,
  });

  // ── 宝箱（shape:'crate'）：矮台座 + 箱体 + 外挑箱盖 + 束带 + 锁扣 ─────────
  const paintCrate = (used: boolean): void => {
    const p = geo.plinthThickness;
    paintBox(x, geo.plinthTopY, geo.plinthHalfW, p, plinthCols(used), used, { alpha: 0.95 });
    const c = boxCols(used);
    const bodyH = geo.bodyBottomY - geo.bodyTopY;
    paintBox(x, geo.bodyTopY, geo.hw, bodyH, c, used, { alpha: 0.97 });
    // 箱盖：更宽更薄，坐在箱体顶面之上；前缘悬出是「可以打开」的暗示
    if (geo.lid) {
      const lidCols = {
        top: mix(c.top, rimLight(used), 0.16),
        left: mix(c.left, rimLight(used), 0.1),
        right: c.right,
      };
      paintBox(x, geo.lid.topY, geo.lid.halfW, geo.lid.thick, lidCols, used, { seam: false });
      // 盖沿受光棱：箱盖上多走一圈亮线，与箱体分层
      gfx.lineStyle(1.5, rimLight(used), used ? 0.3 : 0.75);
      gfx.beginPath();
      gfx.moveTo(x - geo.lid.halfW, geo.lid.topY + geo.lid.thick);
      gfx.lineTo(x - geo.lid.halfW, geo.lid.topY);
      gfx.lineTo(x, geo.lid.topY - geo.lid.halfW / 2);
      gfx.lineTo(x + geo.lid.halfW, geo.lid.topY);
      gfx.strokePath();
    }
    // 束带：左右前侧面各一条竖直主题色带，把「箱子」从「方块」里区分出来
    const strapA = used ? 0.2 : 0.5;
    gfx.lineStyle(3, rimColor(used), strapA);
    gfx.lineBetween(x - geo.hw * 0.62, geo.bodyTopY, x - geo.hw * 0.62, geo.bodyBottomY);
    gfx.lineBetween(x + geo.hw * 0.62, geo.bodyTopY, x + geo.hw * 0.62, geo.bodyBottomY);
    // 锁扣：正面中缝一颗菱形（箱体唯一的高饱和点，视线焦点）
    const lockY = geo.iconY + 2;
    gfx.fillStyle(used ? 0x64748b : tone.main, used ? 0.5 : 0.95);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, lockY - 5),
      new Phaser.Math.Vector2(x + 4, lockY),
      new Phaser.Math.Vector2(x, lockY + 5),
      new Phaser.Math.Vector2(x - 4, lockY),
    ], true);
    gfx.lineStyle(1, rimLight(used), used ? 0.3 : 0.7);
    gfx.strokePoints([
      new Phaser.Math.Vector2(x, lockY - 5),
      new Phaser.Math.Vector2(x + 4, lockY),
      new Phaser.Math.Vector2(x, lockY + 5),
      new Phaser.Math.Vector2(x - 4, lockY),
    ], true, true);
  };

  // ── 房间出口（shape:'gate'）：两根门柱 + 过梁 + 门内光幕 + 门槛菱形 ───────
  const paintGate = (used: boolean): void => {
    if (!geo.post || !geo.lintel) return;
    const c = boxCols(used);
    const postCols = {
      top: mix(c.top, 0x01060c, 0.18),
      left: mix(c.left, 0x01060c, 0.14),
      right: mix(c.right, 0x01060c, 0.1),
    };
    for (const sx of [-1, 1]) {
      paintBox(x + sx * geo.post.span, geo.post.topY, geo.post.halfW, geo.post.botY - geo.post.topY, postCols, used);
      // 门柱上的竖直主题色带：柱身细节，避免两根柱读成一根
      gfx.lineStyle(2, rimColor(used), used ? 0.25 : 0.45);
      const px = x + sx * geo.post.span;
      gfx.lineBetween(px - sx * geo.post.halfW * 0.4, geo.post.topY, px - sx * geo.post.halfW * 0.4, geo.post.botY);
    }
    // 过梁：横跨两柱，门洞的「上沿」
    paintBox(x, geo.lintel.topY, geo.lintel.halfW, geo.lintel.thick, {
      top: mix(c.top, rimLight(used), 0.14),
      left: mix(c.left, rimLight(used), 0.08),
      right: c.right,
    }, used, { seam: false });
    // 门内光幕：门洞里的竖板（比光幕用 ADD 椭圆更「墙」——玩家要走进去）
    const curtainTop = geo.lintel.topY + geo.lintel.thick;
    const curtainBot = geo.post.botY;
    const curtainW = (geo.post.span - geo.post.halfW) * 1.62;
    gfx.fillStyle(tone.main, used ? 0.05 : 0.13);
    gfx.fillRect(x - curtainW / 2, curtainTop, curtainW, curtainBot - curtainTop);
    gfx.fillStyle(tone.light, used ? 0.04 : 0.09);
    gfx.fillRect(x - curtainW * 0.28, curtainTop + 6, curtainW * 0.56, curtainBot - curtainTop - 12);
    // 门槛：地面菱形，把门「钉」在地上
    const th = (geo.post.botY - geo.post.topY) * 0.06 + 4;
    gfx.fillStyle(tone.main, used ? 0.1 : 0.2);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, geo.post.botY - th * 0.4),
      new Phaser.Math.Vector2(x + curtainW * 0.62, geo.post.botY),
      new Phaser.Math.Vector2(x, geo.post.botY + th * 0.4),
      new Phaser.Math.Vector2(x - curtainW * 0.62, geo.post.botY),
    ], true);
  };

  // ── 恢复水池（shape:'basin'）：外圈石沿 + 内凹暗腔 + 水面 ─────────────────
  const paintBasin = (used: boolean): void => {
    if (!geo.basin) return;
    const b = geo.basin;
    const bhh = b.halfW / 2;
    // 石沿：一圈矮棱柱（顶面菱形 + 侧面环带）
    const c = plinthCols(used);
    paintBox(x, b.topY, b.halfW, b.thick, c, used, { seam: false });
    // 内凹：顶面里再挖一个更暗的菱形 = 内壁
    const iw = b.halfW * b.inner;
    const ihh = iw / 2;
    const sink = Math.max(3, b.thick * 0.55);
    gfx.fillStyle(0x01060c, used ? 0.6 : 0.72);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, b.topY - ihh + sink),
      new Phaser.Math.Vector2(x + iw, b.topY + sink),
      new Phaser.Math.Vector2(x, b.topY + ihh + sink),
      new Phaser.Math.Vector2(x - iw, b.topY + sink),
    ], true);
    // 水面：比内沿小一号的菱形（tone 半透明），加上后缘亮边
    // alpha 0.34 → 0.68：深色内腔上做半透明，读出来是「一个黑洞」。
    // 水池最该被读出来的是「那里有水」，而不是「那里凹下去」。
    const ww = iw * 0.86;
    const whh = ww / 2;
    gfx.fillStyle(used ? 0x3f4c5c : tone.main, used ? 0.24 : 0.68);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, b.topY + sink - whh * 0.9),
      new Phaser.Math.Vector2(x + ww, b.topY + sink),
      new Phaser.Math.Vector2(x, b.topY + sink + whh * 0.9),
      new Phaser.Math.Vector2(x - ww, b.topY + sink),
    ], true);
    // 水面中心一道浅高光：静止的水靠「离观察者近的一侧更亮」交代液面朝向
    const cw = ww * 0.52;
    gfx.fillStyle(used ? 0x64748b : tone.light, used ? 0.14 : 0.4);
    gfx.fillPoints([
      new Phaser.Math.Vector2(x, b.topY + sink - whh * 0.42),
      new Phaser.Math.Vector2(x + cw, b.topY + sink),
      new Phaser.Math.Vector2(x, b.topY + sink + whh * 0.42),
      new Phaser.Math.Vector2(x - cw, b.topY + sink),
    ], true);
    gfx.lineStyle(1.5, rimLight(used), used ? 0.2 : 0.6);
    gfx.beginPath();
    gfx.moveTo(x - ww, b.topY + sink);
    gfx.lineTo(x, b.topY + sink - whh * 0.9);
    gfx.lineTo(x + ww, b.topY + sink);
    gfx.strokePath();
    // 沿口受光棱：外沿左上两条（石头的棱）
    gfx.lineStyle(1.5, rimLight(used), used ? 0.3 : 0.7);
    gfx.beginPath();
    gfx.moveTo(x - b.halfW, b.topY + b.thick);
    gfx.lineTo(x - b.halfW, b.topY);
    gfx.lineTo(x, b.topY - bhh);
    gfx.lineTo(x + b.halfW, b.topY);
    gfx.strokePath();
  };

  // ── 诡商柜台（shape:'stall'）：宽矮台面 + 后立招牌板 + 台面货箱 ───────────
  const paintStall = (used: boolean): void => {
    if (!geo.board) return;
    const b = geo.board;
    const c = boxCols(used);
    // 柜台主体：宽而矮
    paintBox(x, geo.bodyTopY, geo.plinthHalfW * 1.05, geo.bodyBottomY - geo.bodyTopY, c, used, { alpha: 0.97 });
    // 柜台顶面的主题色包边（台面是「操作面」，要亮一档）
    gfx.lineStyle(1.5, rimColor(used), used ? 0.3 : 0.6);
    gfx.strokePoints([
      new Phaser.Math.Vector2(x, geo.bodyTopY - geo.plinthHalfW * 1.05 / 2),
      new Phaser.Math.Vector2(x + geo.plinthHalfW * 1.05, geo.bodyTopY),
      new Phaser.Math.Vector2(x, geo.bodyTopY + geo.plinthHalfW * 1.05 / 2),
      new Phaser.Math.Vector2(x - geo.plinthHalfW * 1.05, geo.bodyTopY),
    ], true, true);
    // 台面上的两只货箱（比柜台小一号，错开摆）
    const crateW = geo.hw * 0.34;
    for (const [sx, sy] of [[-1, 0], [1, 1]] as const) {
      const cx2 = x + sx * geo.hw * 0.52;
      const cy2 = geo.bodyTopY + sy * geo.hh * 0.34;
      paintBox(cx2, cy2 - crateW / 2, crateW, crateW * 0.62, {
        top: mix(c.top, rimLight(used), 0.12),
        left: mix(c.left, rimLight(used), 0.06),
        right: c.right,
      }, used, { seam: false });
    }
    // 后立招牌板：竖着的一块薄板，图标挂在这里
    paintBox(x, b.topY, b.halfW, b.thick, {
      top: mix(c.top, 0x01060c, 0.1),
      left: mix(BODY.screen, 0x01060c, 0.1),
      right: BODY.screenSide,
    }, used, { seam: false });
    gfx.lineStyle(1.5, rimColor(used), used ? 0.25 : 0.5);
    gfx.strokeRect(x - b.halfW + 3, b.topY + 2, b.halfW * 2 - 6, b.botY - b.topY - 2);
    // 板下的支撑脚：两根短棱柱，交代「立着」
    const legW = b.halfW * 0.16;
    for (const sx of [-1, 1]) {
      paintBox(x + sx * b.halfW * 0.66, b.botY, legW, (geo.bodyTopY - b.botY) * 0.5, postLegCols(used), used, { seam: false });
    }
  };
  const postLegCols = (used: boolean): { top: number; left: number; right: number } => ({
    top: mix(plinthCols(used).top, 0x01060c, 0.2),
    left: mix(plinthCols(used).left, 0x01060c, 0.15),
    right: mix(plinthCols(used).right, 0x01060c, 0.1),
  });

  // ── 投资台（shape:'plinth'）：单层台座 + 台面刻纹 ─────────────────────────
  const paintPlinth = (used: boolean): void => {
    const p = geo.plinthThickness;
    paintBox(x, geo.plinthTopY, geo.plinthHalfW, p, plinthCols(used), used, { alpha: 0.96 });
    // 台面刻纹：两圈同心菱形，交代「这里可以放东西/按下去」
    const rim = rimColor(used);
    gfx.lineStyle(1.5, rim, used ? 0.3 : 0.6);
    gfx.strokePoints([
      new Phaser.Math.Vector2(x, geo.plinthTopY - geo.plinthHalfW * 0.3),
      new Phaser.Math.Vector2(x + geo.plinthHalfW * 0.6, geo.plinthTopY),
      new Phaser.Math.Vector2(x, geo.plinthTopY + geo.plinthHalfW * 0.3),
      new Phaser.Math.Vector2(x - geo.plinthHalfW * 0.6, geo.plinthTopY),
    ], true, true);
    gfx.lineStyle(1, rim, used ? 0.15 : 0.3);
    gfx.strokePoints([
      new Phaser.Math.Vector2(x, geo.plinthTopY - geo.plinthHalfW * 0.18),
      new Phaser.Math.Vector2(x + geo.plinthHalfW * 0.36, geo.plinthTopY),
      new Phaser.Math.Vector2(x, geo.plinthTopY + geo.plinthHalfW * 0.18),
      new Phaser.Math.Vector2(x - geo.plinthHalfW * 0.36, geo.plinthTopY),
    ], true, true);
  };

  const paint = (used: boolean): void => {
    gfx.clear();
    if (isVat) paintVat(used);
    else if (form === 'crate') paintCrate(used);
    else if (form === 'gate') paintGate(used);
    else if (form === 'basin') paintBasin(used);
    else if (form === 'stall') paintStall(used);
    else if (form === 'plinth') paintPlinth(used);
    else { paintPrism(used); paintScreen(used); }
  };
  paint(false);

  // ── 3) 辉光焦点：按构件形制给位置与尺寸（屏幕 / 液面 / 门洞 / 台面）──────
  const focal = {
    glowY: isVat ? geo.bodyTopY : geo.iconY,
    glowW: isVat ? geo.hw * 1.5 : geo.screenHalfW * 1.5,
    glowH: isVat ? geo.hw * 0.7 : Math.max(12, (geo.screenBottomY - geo.screenTopY) * 0.62),
    glowDepth: isVat ? 5 : 7,
    lampX: isVat ? x + geo.hw * 0.78 : x + geo.hw * 0.6,
    lampY: isVat ? geo.bodyTopY + geo.hw * 0.22 : geo.bodyTopY + geo.hh * 0.1,
  };
  if (form === 'gate' && geo.post && geo.lintel) {
    focal.glowY = (geo.post.topY + geo.post.botY) / 2;
    focal.glowW = (geo.post.span - geo.post.halfW) * 1.9;
    focal.glowH = (geo.post.botY - geo.post.topY) * 0.82;
    focal.glowDepth = 5;
    focal.lampX = x + geo.lintel.halfW * 0.8;
    focal.lampY = geo.lintel.topY + geo.lintel.thick * 0.5;
  } else if (form === 'basin' && geo.basin) {
    focal.glowY = geo.basin.topY + 2;
    focal.glowW = geo.basin.halfW * geo.basin.inner * 1.5;
    focal.glowH = geo.basin.halfW * geo.basin.inner * 0.5;
    focal.glowDepth = 5;
    focal.lampX = x + geo.basin.halfW * 0.86;
    focal.lampY = geo.basin.topY + geo.basin.thick * 0.4;
  } else if (form === 'crate') {
    focal.glowY = geo.iconY;
    focal.glowW = geo.hw * 1.5;
    focal.glowH = Math.max(14, (geo.bodyBottomY - geo.bodyTopY) * 0.7);
    focal.glowDepth = 5;
    focal.lampX = x + geo.hw * 0.74;
    focal.lampY = geo.bodyTopY + 2;
  } else if (form === 'plinth') {
    focal.glowY = geo.iconY;
    focal.glowW = geo.plinthHalfW * 1.4;
    focal.glowH = geo.plinthHalfW * 0.5;
    focal.glowDepth = 5;
    focal.lampX = x + geo.plinthHalfW * 0.8;
    focal.lampY = geo.plinthTopY;
  } else if (form === 'stall' && geo.board) {
    focal.glowY = geo.iconY;
    focal.glowW = geo.board.halfW * 1.6;
    focal.glowH = Math.max(14, (geo.board.botY - geo.board.topY) * 0.7);
    focal.glowDepth = 7;
    focal.lampX = x + geo.board.halfW * 1.1;
    focal.lampY = geo.board.topY + 4;
  }

  // 图标背后一层 ADD 椭圆（不是边框发光，是「屏幕/水面在亮」）
  const glow = scene.add.ellipse(
    x, focal.glowY, focal.glowW, focal.glowH, tone.main, 0.12,
  ).setBlendMode(Phaser.BlendModes.ADD).setDepth(focal.glowDepth);

  // ── 4) 图标：画在屏幕面上（不悬空）────────────────────────────────────
  const iconY = focal.glowY;
  const icon = spec.customIcon
    ? spec.customIcon(scene, x, iconY, iconSize * FIELD_TEXTURE_SCALE, tone.main)
    : scene.add.image(x, iconY, iconTextureKey(spec.icon ?? 'core'))
      .setTint(tone.main)
      .setDisplaySize(iconSize * FIELD_TEXTURE_SCALE, iconSize * FIELD_TEXTURE_SCALE)
      .setDepth(8);
  const iconBaseScale = 'scaleX' in icon ? Number((icon as Phaser.GameObjects.Image).scaleX) : FIELD_TEXTURE_SCALE;
  if ('setDepth' in icon) (icon as Phaser.GameObjects.Image).setDepth(8);

  // ── 5) 指示灯：机身顶面右前角一颗菱形灯 + 光晕 ─────────────────────────
  const lampX = focal.lampX;
  const lampY = focal.lampY;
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
  const metrics = currentViewportMetrics(scene.scale.width, scene.scale.height, isTouchDevice());
  const labelY = isVat ? geo.bodyTopY - geo.hw * 0.6 - 20 : geo.labelY;
  // 名称字号是**自适应**的（用户 2026-11-28：在我的设备上大概 12~13px）：
  // 目标值以屏幕 CSS px 表示（按形制分级），再用 designPxForCssPx() 反算成
  // 当前内部分辨率下的 Phaser 字号。这样换分辨率/窗口/设备，落屏尺寸不变；
  // 物理可读下限 minReadableCssPx() 兜底，小屏高 PPI 设备不会为「12px」把字压糊。
  const SHAPE_LABEL_CSS: Record<StationShapeName, number> = {
    gate: 13, basin: 13, stall: 13,
    rect: 12.5,
    circle: 12, crate: 12, plinth: 12,
  };
  // 物理下限只对触屏生效：computeFontScale 同样只在 touch 时叠加可读性补偿。
  // 桌面 1600 宽的屏幕被「6.3 英寸对角线」的兜底估算当成高 PPI 手机，
  // 会把 13 CSS px 的下限抬到 22+，反而破坏用户要的 12~13px。
  const readableCss = metrics.touch ? minReadableCssPx(metrics) : 0;
  const targetCss = spec.labelSize ?? Math.max(SHAPE_LABEL_CSS[form], readableCss);
  const zoom = scene.cameras.main?.zoom ?? 1;
  const labelPx = Math.round(designPxForCssPx(metrics, targetCss, zoom));
  const label = scene.add.text(x, labelY, spec.title, {
    color: tone.css,
    fontFamily: FONT_STACK,
    fontSize: `${labelPx}px`,
    fontStyle: 'bold',
    letterSpacing: Math.max(1, Math.round(labelPx * 0.1)),
    align: 'center',
  }).setOrigin(0.5, 1).setDepth(10).setAlpha(0);
  // 阴影也按屏幕尺寸换算：否则手机上设计字号很大，阴影会糊成一片暗边。
  label.setShadow(
    0,
    Math.max(1, Math.round(designPxForCssPx(metrics, 1, zoom))),
    '#03080e',
    Math.max(2, Math.round(designPxForCssPx(metrics, 2.5, zoom))),
    true,
    true,
  );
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
  const DEPTH_BEHIND = P.world.stationDepthBehind;
  const DEPTH_FRONT = P.world.stationDepthFront;
  let bandFront: boolean | null = null;
  const applyBand = (front: boolean): void => {
    // 大厅等场景传 depthBase（= 装置自己的 depthFromXZ(y,100)）：玩家深度也随 y 走，
    // 两边同一公式，创建时定死就能自然排序，不需要每帧切换。
    if (spec.depthBase !== undefined) {
      // 向下展开，不是向上：depthBase 是装置**落脚线**的深度，和玩家用同一公式。
      // 若往上加，同一行的装置部件会全部压到玩家之上（玩家站到机器前面也被挡住）。
      // 往下留 0.6 的余量，装置内部顺序不变（阴影最下、标签最上），
      // 而 y 相同的玩家因为更晚加入 display list，自然画在前面。
      const b = spec.depthBase;
      const n = parts.length;
      for (let i = 0; i < n; i += 1) parts[i].setDepth(b - (n - 1 - i) * 0.06);
      return;
    }
    if (bandFront === front) return;   // 每帧调用：同带内不再碰深度，避免列表反复标脏
    bandFront = front;
    const base = front ? DEPTH_FRONT : DEPTH_BEHIND;
    for (let i = 0; i < parts.length; i += 1) parts[i].setDepth(base + i * 0.06);
  };
  applyBand(false);

  // 地面碰撞足迹：略小于视觉底座（与地形棱柱一致的「贴边走位」留白）
  const obstacle: StationObstacle | null = !blocking
    ? null
    : isVat
      ? { x, y: groundY - 2, width: vatHalfW * 1.5, height: vatHalfW * 0.7 }
      : form === 'crate'
        // 宝箱：按箱体（不含外挑盖）给足迹，玩家能贴到箱前
        ? { x, y: geo.bodyBottomY + geo.hh * 0.5, width: geo.hw * 1.7, height: geo.hh * 1.1 }
        : form === 'stall'
          // 柜台是横长条：宽足迹 + 浅纵深，绕着走
          ? { x, y: geo.bodyBottomY + geo.plinthHalfW * 0.25, width: geo.plinthHalfW * 1.9, height: geo.plinthHalfW * 0.62 }
          : form === 'plinth'
            ? { x, y: geo.plinthTopY + geo.plinthHalfH * 0.9, width: geo.plinthHalfW * 1.5, height: geo.plinthHalfH * 1.1 }
            : { x, y: groundY - 2, width: geo.plinthHalfW * 1.24, height: geo.plinthHalfH * 1.24 };

  if (animate) {
    // 世界物件的轮廓保持清晰；只让中心识别件轻微漂移/摆角。
    // 使用 Phaser Catmull-Rom 属性插值，60Hz 渲染时连续采样，不增加贴图帧数。
    animate.interpolate(icon, {
      x: [x, x + 1.2, x, x - 1.2, x],
      y: [iconY, iconY - 2.2, iconY, iconY + 1.2, iconY],
      angle: [0, 1.6, 0, -1.2, 0],
    }, { durationMs: 2100 });
    animate.breathe(pad, { alphaFrom: 0.06, alphaTo: 0.16, durationMs: 1600 });
    animate.breathe(lampGlow, { alphaFrom: 0.1, alphaTo: 0.26, durationMs: 900 });
    animate.breathe(lamp, { alphaFrom: 0.55, alphaTo: 1, durationMs: 900 });
  }

  const bounds = {
    left: x - (form === 'gate' && geo.lintel ? geo.lintel.halfW : geo.plinthHalfW),
    right: x + (form === 'gate' && geo.lintel ? geo.lintel.halfW : geo.plinthHalfW),
    top: isVat ? geo.bodyTopY - geo.hw * 0.6 : geo.labelY + 12,
    bottom: isVat ? groundY : groundY + geo.plinthHalfH * 0.5,
  };
  let ghosted = false;
  let used = false;
  // 地图不留常驻文字（用户 2026-11-28：哈迪斯式地图几乎没有文字，文字多了破坏沉浸感）：
  // 标签默认透明，只有玩家进入交互半径（setNear）才显形；靠近时才知道这是什么，
  // 远处只靠图标、色相、地面光池辨认。用过之后靠近只显示半透明状态字。
  let nearPlayer = false;
  const paintLabel = (): void => {
    label.setAlpha(nearPlayer ? (used ? 0.6 : 1) : 0);
  };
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
      paintLabel();
    },
    setNear(near: boolean) {
      nearPlayer = near;
      paintLabel();
      if (used) return;
      tickGfx.setAlpha(near ? 1 : 0.62);
      glow.setFillStyle(tone.main, near ? 0.18 : 0.1);
      if ('setScale' in icon) {
        const img = icon as Phaser.GameObjects.Image;
        img.setScale(iconBaseScale * (near ? 1.05 : 1));
      }
    },
  };
}
