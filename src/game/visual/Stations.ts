import Phaser from 'phaser';
import { iconTextureKey } from './IconBaker';
import { FONT_STACK } from './fontStack';

/**
 * 房间交互装置的统一视觉构件（用户 m04687：「地图上各个交互点较为简陋…风格不统一、
 * 可区分度与模型细节差距明显」）。
 *
 * 为什么单独立一层：此前每个装置各写一套矩形/圆形 + 描边 + 文字，结果是
 * 「宝箱有底座、终端只有一块方框、染料只有三个圆」——玩家每遇到一种新装置都要
 * 重新学一遍「这是不是可交互的」。这里把装置拆成固定四层，任何装置只换参数：
 *
 *   1. 地台 pad     —— 等距椭圆（2:1），ADD 低亮，负责「它站在地上」
 *   2. 台座 plinth  —— 双层描边矩形（外 2px 主体色 / 内 1px 提亮色），负责体量
 *   3. 图标 icon    —— 统一 34px 的几何图标，负责「这是什么东西」
 *   4. 状态灯 lamp  —— 四角刻度 + 右上小点，负责「能不能用」与呼吸
 *
 * 颜色只取 theme 里的四档（青 / 金 / 紫 / 薄荷），不额外开新色相；文字统一
 * `名称 [E]` + 一行说明，字号固定，避免每处自己挑字号。
 */

export type StationTone = 'cyan' | 'gold' | 'violet' | 'mint' | 'rose';

export interface StationPalette {
  /** 主体色（描边/图标/标签）。 */
  main: number;
  /** 提亮色（内描边/刻度/光晕）。 */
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
  /** 台座形状：矩形（默认）或圆形（染料罐）。 */
  shape?: 'rect' | 'circle';
  /** 台座尺寸（宽 × 高）。默认 96 × 72。 */
  width?: number;
  height?: number;
  /** 图标尺寸，默认 34。 */
  iconSize?: number;
  /** 是否显示四角刻度，默认 true（可交互装置都该有）。 */
  ticks?: boolean;
}

/** 台座本体：矩形或圆形，向下兼容旧的 `view` 字段类型。 */
export type StationShapeObject = Phaser.GameObjects.Rectangle | Phaser.GameObjects.Arc;

export interface StationView {
  x: number;
  y: number;
  /** 台座本体——与外层既有的 `view` 字段同义，命中检测/高亮都按它算。 */
  view: StationShapeObject;
  label: Phaser.GameObjects.Text;
  icon: Phaser.GameObjects.GameObject;
  /** 交互用尽后调用：压暗、停呼吸、状态灯变灰。 */
  setUsed(used: boolean): void;
  /** 按距离调节标签透明度（沿用旧逻辑：近处 1、远处 0.55）。 */
  setNear(near: boolean): void;
  /** 收集到 roomProps / 销毁时调用的全部对象。 */
  objects: Phaser.GameObjects.GameObject[];
}

function paletteFor(spec: StationSpec): StationPalette {
  if (spec.color !== undefined) {
    const main = spec.color;
    const css = `#${main.toString(16).padStart(6, '0').toUpperCase()}`;
    const light = Phaser.Display.Color.GetColor(
      Math.min(255, (main >> 16) + 48),
      Math.min(255, ((main >> 8) & 0xff) + 48),
      Math.min(255, (main & 0xff) + 48),
    );
    return { main, light, css };
  }
  return STATION_TONES[spec.tone ?? 'cyan'];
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

  // 等距台座几何：顶面是 2:1 菱形（与地板同源），侧面有厚度。
  const halfW = width / 2;
  const halfH = width / 4;          // 2:1，菱形在等距投影里就是 2:1
  const bodyH = height * 0.52;      // 侧面厚度
  const topY = y - height * 0.1;    // 顶面中心
  const leftShade = shade(tone.main, 0.42);
  const rightShade = shade(tone.main, 0.66);
  const topShade = shade(tone.main, 0.90);

  // 1) 落地光 + 接触影：先有「站得住」的证据，再加体积。
  const pad = scene.add.ellipse(x, topY + halfH + bodyH * 0.55, width * 1.55, width * 0.62, tone.main, 0.09)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(3);
  const shadow = scene.add.ellipse(x, topY + halfH + bodyH * 0.5, width * 0.92, width * 0.34, 0x02060c, 0.55)
    .setDepth(4);

  // 2) 台座本体：一个三面可见的棱柱（顶面菱形 + 左/右两个侧面），不是「一张卡片」。
  const body = scene.add.graphics().setDepth(6);
  const drawBody = (used: boolean): void => {
    const main = used ? 0x64748b : tone.main;
    const l = used ? 0x1f2a36 : leftShade;
    const r = used ? 0x27333f : rightShade;
    const t = used ? 0x33404d : topShade;
    body.clear();
    // 左前侧面
    body.fillStyle(l, used ? 0.5 : 0.62);
    body.fillPoints([
      new Phaser.Math.Vector2(x - halfW, topY),
      new Phaser.Math.Vector2(x, topY + halfH),
      new Phaser.Math.Vector2(x, topY + halfH + bodyH),
      new Phaser.Math.Vector2(x - halfW, topY + bodyH),
    ], true);
    // 右前侧面
    body.fillStyle(r, used ? 0.42 : 0.5);
    body.fillPoints([
      new Phaser.Math.Vector2(x, topY + halfH),
      new Phaser.Math.Vector2(x + halfW, topY),
      new Phaser.Math.Vector2(x + halfW, topY + bodyH),
      new Phaser.Math.Vector2(x, topY + halfH + bodyH),
    ], true);
    // 顶面
    body.fillStyle(t, used ? 0.10 : 0.16);
    body.fillPoints([
      new Phaser.Math.Vector2(x, topY - halfH),
      new Phaser.Math.Vector2(x + halfW, topY),
      new Phaser.Math.Vector2(x, topY + halfH),
      new Phaser.Math.Vector2(x - halfW, topY),
    ], true);
    // 描边：外轮廓 + 顶面高光边（一条亮线就能读出「棱」）
    body.lineStyle(1.5, main, used ? 0.45 : 0.95);
    body.strokePoints([
      new Phaser.Math.Vector2(x, topY - halfH),
      new Phaser.Math.Vector2(x + halfW, topY),
      new Phaser.Math.Vector2(x + halfW, topY + bodyH),
      new Phaser.Math.Vector2(x, topY + halfH + bodyH),
      new Phaser.Math.Vector2(x - halfW, topY + bodyH),
      new Phaser.Math.Vector2(x - halfW, topY),
    ], true, true);
    body.lineStyle(1, used ? 0x64748b : tone.light, used ? 0.25 : 0.8);
    body.strokePoints([
      new Phaser.Math.Vector2(x, topY - halfH),
      new Phaser.Math.Vector2(x + halfW, topY),
      new Phaser.Math.Vector2(x, topY + halfH),
      new Phaser.Math.Vector2(x - halfW, topY),
    ], true, true);
    // 顶面中缝：把顶面分成两块，进一步提示「这是一个有朝向的台」
    body.lineStyle(1, main, used ? 0.2 : 0.35);
    body.lineBetween(x - halfW, topY, x + halfW, topY);
  };
  drawBody(false);

  // 3) 四角刻度（交互语义的括号）
  const tickLen = 10;
  const tickGfx = scene.add.graphics().setDepth(7);
  const hw = halfW + 8;
  const hh = bodyH + halfH + 10;
  const tickTop = topY - halfH;
  if (spec.ticks !== false) {
    tickGfx.lineStyle(2, tone.light, 0.62);
    const pts: Array<[number, number]> = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    if (spec.shape === 'circle') {
      const r = Math.max(hw, hh);
      for (const [sx, sy] of pts) {
        const cx = x + sx * r * 0.72;
        const cy = tickTop + hh * 0.55 + sy * r * 0.72;
        tickGfx.lineBetween(cx - 5, cy - 5, cx + 5, cy + 5);
      }
    } else {
      for (const [sx, sy] of pts) {
        const cx = x + sx * hw;
        const cy = tickTop + hh * 0.55 + sy * hh * 0.62;
        tickGfx.lineBetween(cx, cy, cx - sx * tickLen, cy);
        tickGfx.lineBetween(cx, cy, cx, cy - sy * tickLen);
      }
    }
  }

  // 4) 图标站在顶面之上（不是贴在卡片里）
  const iconY = topY - iconSize * 0.34;
  const icon = spec.customIcon
    ? spec.customIcon(scene, x, iconY, iconSize, tone.main)
    : scene.add.image(x, iconY, iconTextureKey(spec.icon ?? 'core'))
      .setTint(tone.main)
      .setDisplaySize(iconSize, iconSize)
      .setDepth(8);
  if ('setDepth' in icon) (icon as Phaser.GameObjects.Image).setDepth(8);

  // 5) 状态灯：顶面右前角的一颗菱形指示灯 + 光晕
  const lampX = x + halfW * 0.62;
  const lampY = topY + halfH * 0.18;
  const lampGlow = scene.add.circle(lampX, lampY, 7, tone.light, 0.12)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(7);
  const lamp = scene.add.rectangle(lampX, lampY, 5, 5, tone.light, 0.95)
    .setAngle(45)
    .setDepth(8);

  // 6) 标签：底边贴住刻度顶端，两行（名称 [E] + 说明）
  const label = scene.add.text(x, tickTop - 10, spec.subtitle ? `${spec.title}\n${spec.subtitle}` : spec.title, {
    color: tone.css,
    fontFamily: FONT_STACK,
    fontSize: '15px',
    align: 'center',
  }).setOrigin(0.5, 1).setDepth(9);
  label.setShadow(0, 1, '#03080e', 4, true, true);

  // view 保留给旧调用方（换房清理/距离提示读 x,y），本身不可见
  const view: StationShapeObject = scene.add.rectangle(x, y, width, height, tone.main, 0)
    .setDepth(5)
    .setAlpha(0);

  if (animate) {
    animate.breathe(pad, { alphaFrom: 0.05, alphaTo: 0.16, scaleXFrom: 0.94, scaleXTo: 1.08, durationMs: 1600 });
    animate.breathe(lampGlow, { alphaFrom: 0.08, alphaTo: 0.22, durationMs: 900 });
    animate.breathe(lamp, { alphaFrom: 0.55, alphaTo: 1, durationMs: 900 });
    animate.float?.(icon, { distance: 4, durationMs: 1700 });
  }

  let used = false;
  const setLabelAlpha = (alpha: number): void => { label.setAlpha(alpha); };

  return {
    x,
    y,
    view,
    label,
    icon,
    objects: [pad, shadow, body, tickGfx, view, icon, lampGlow, lamp, label],
    setUsed(next: boolean) {
      used = next;
      drawBody(used);
      if ('setTint' in icon) (icon as Phaser.GameObjects.Image).setTint(used ? 0x64748b : tone.main);
      (icon as Phaser.GameObjects.Image & { setAlpha?: (a: number) => unknown }).setAlpha?.(used ? 0.45 : 1);
      lamp.setFillStyle(used ? 0x475569 : tone.light, used ? 0.5 : 0.95);
      lampGlow.setFillStyle(used ? 0x475569 : tone.light, used ? 0.04 : 0.12);
      tickGfx.setAlpha(used ? 0.3 : 1);
      pad.setAlpha(used ? 0.03 : 0.09);
      label.setAlpha(used ? 0.45 : 1);
    },
    setNear(near: boolean) {
      if (used) return;
      setLabelAlpha(near ? 1 : 0.55);
      tickGfx.setAlpha(near ? 1 : 0.62);
      body.setAlpha(near ? 1 : 0.86);
      if ('setScale' in icon && near) {
        // 靠近时图标微微抬起，给出「可按」的前置反馈（不改尺寸，避免抖动）
        (icon as Phaser.GameObjects.Image).setScale((icon as Phaser.GameObjects.Image).scaleX);
      }
    },
  };
}

function shade(color: number, k: number): number {
  const r = Math.round(((color >> 16) & 0xff) * k);
  const g = Math.round(((color >> 8) & 0xff) * k);
  const b = Math.round((color & 0xff) * k);
  return (r << 16) | (g << 8) | b;
}
