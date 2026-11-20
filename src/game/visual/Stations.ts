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

  // 1) 地台：等距椭圆，2:1，和地图菱形同源
  const pad = scene.add.ellipse(x, y + height * 0.46, width * 1.7, height * 0.8, tone.main, 0.1)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(4);

  // 4a) 外圈刻度：四角短线，等于「这是个装置」的括号
  const tickLen = 10;
  const tickGfx = scene.add.graphics().setDepth(6);
  tickGfx.lineStyle(2, tone.light, 0.72);
  const hw = width / 2 + 6;
  const hh = height / 2 + 6;
  if (spec.ticks !== false) {
    if (spec.shape === 'circle') {
      // 圆形台座的四角刻度沿 45° 放，保持「括号」语义又不切到圆边
      const r = width / 2 + 7;
      const d = Math.SQRT1_2;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const cx = x + sx * r * d;
        const cy = y + sy * r * d;
        // 每条刻度垂直于半径方向，读起来像一圈短划线
        const tx = sx * d, ty = sy * d;
        tickGfx.lineBetween(cx - tx * tickLen * 0.5 - ty * tickLen * 0.5, cy - ty * tickLen * 0.5 + tx * tickLen * 0.5,
          cx + tx * tickLen * 0.5 + ty * tickLen * 0.5, cy + ty * tickLen * 0.5 - tx * tickLen * 0.5);
      }
    } else {
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        tickGfx.lineBetween(x + sx * hw, y + sy * hh, x + sx * (hw - tickLen), y + sy * hh);
        tickGfx.lineBetween(x + sx * hw, y + sy * hh, x + sx * hw, y + sy * (hh - tickLen));
      }
    }
  }

  // 2) 台座：外描边（主体色）+ 内描边（提亮色）+ 极低填充
  const view: StationShapeObject = spec.shape === 'circle'
    ? scene.add.circle(x, y, width / 2, tone.main, 0.16).setStrokeStyle(3, tone.main, 1).setDepth(6)
    : scene.add.rectangle(x, y, width, height, tone.main, 0.1).setStrokeStyle(2, tone.main, 0.92).setDepth(6);
  const inner: StationShapeObject = spec.shape === 'circle'
    ? scene.add.circle(x, y, width / 2 - 8, tone.light, 0).setStrokeStyle(1, tone.light, 0.42).setDepth(6)
    : scene.add.rectangle(x, y, width - 16, height - 16, tone.light, 0).setStrokeStyle(1, tone.light, 0.42).setDepth(6);

  // 3) 图标
  const icon = spec.customIcon
    ? spec.customIcon(scene, x, y - 2, iconSize, tone.main)
    : scene.add.image(x, y - 2, iconTextureKey(spec.icon ?? 'core'))
      .setTint(tone.main)
      .setDisplaySize(iconSize, iconSize)
      .setDepth(7);
  if ('setDepth' in icon) (icon as Phaser.GameObjects.Image).setDepth(7);

  // 4b) 状态灯：右上角小点，呼吸
  const lamp = scene.add.circle(x + hw - 8, y - hh + 8, 3, tone.light, 0.9)
    .setBlendMode(Phaser.BlendModes.ADD)
    .setDepth(7);

  // 标签以「底边贴住台座上方」定位：两行文字的重心不能落在台座上，否则会压住描边
  const label = scene.add.text(x, y - height / 2 - 14, spec.subtitle ? `${spec.title}\n${spec.subtitle}` : spec.title, {
    color: tone.css,
    fontFamily: FONT_STACK,
    fontSize: '15px',
    align: 'center',
  }).setOrigin(0.5, 1).setDepth(7);
  // 地图底色本身有菱形纹理，纯色文字容易被吃掉；加一层同色系暗描边保证可读（不引入新色相）
  label.setShadow(0, 1, '#03080e', 4, true, true);

  if (animate) {
    animate.breathe(pad, { alphaFrom: 0.06, alphaTo: 0.2, scaleXFrom: 0.92, scaleXTo: 1.12, durationMs: 1500 });
    animate.breathe(lamp, { alphaFrom: 0.45, alphaTo: 1, durationMs: 900 });
    animate.float?.(icon, { distance: 5, durationMs: 1500 });
  }

  let used = false;
  return {
    x,
    y,
    view,
    label,
    icon,
    objects: [pad, tickGfx, view, inner, icon, lamp, label],
    setUsed(next: boolean) {
      used = next;
      const dim = 0x64748b;
      if (view instanceof Phaser.GameObjects.Arc) {
        view.setStrokeStyle(3, used ? dim : tone.main, used ? 0.5 : 1);
        view.setFillStyle(used ? 0x1e293b : tone.main, used ? 0.22 : 0.16);
      } else {
        view.setStrokeStyle(2, used ? dim : tone.main, used ? 0.5 : 0.92);
        view.setFillStyle(used ? 0x1e293b : tone.main, used ? 0.16 : 0.1);
      }
      if ('setTint' in icon) (icon as Phaser.GameObjects.Image).setTint(used ? dim : tone.main);
      (icon as Phaser.GameObjects.Image & { setAlpha?: (a: number) => unknown }).setAlpha?.(used ? 0.42 : 1);
      lamp.setFillStyle(used ? 0x475569 : tone.light, used ? 0.5 : 0.9);
      tickGfx.setAlpha(used ? 0.35 : 1);
      label.setAlpha(used ? 0.45 : 1);
    },
    setNear(near: boolean) {
      if (used) return;
      label.setAlpha(near ? 1 : 0.55);
    },
  };
}
