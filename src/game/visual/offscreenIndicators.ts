/**
 * 屏外指示器的纯函数层（UIScene.drawOffscreenIndicators 的几何与规格）。
 *
 * 为什么单独抽出来：指示器的位置计算（射线打到屏幕边缘的 clamp）和
 * 「谁是菱形谁是三角、什么颜色、总共画几个」原先都埋在 UIScene 的
 * 绘制回调里，只能靠浏览器截图验证。这里把两者都做成不依赖 Phaser 的
 * 纯函数，几何/容量/配色都能单测锁死，UIScene 只负责把结果画出来。
 *
 * 形状词法是用户 m05393 定下的既有约定：
 *   菱形 = 可离开（门、撤离点），三角 = 可拾取（祝福、装备掉落）。
 */

/** 屏幕矩形（CSS 像素，与 camera.worldView / scale.width 同一空间）。 */
import { P } from '../../config/params';

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 指示器的语义类别。 */
export type IndicatorKind = 'enemy' | 'boss' | 'door' | 'boon' | 'gearDrop' | 'extraction';

export interface IndicatorSpec {
  /** 填充色（0xRRGGBB）。 */
  color: number;
  /** 形状：true = 菱形（可离开），false = 三角（可拾取 / 敌对指向）。 */
  diamond: boolean;
  /** 半尺寸（px）。 */
  size: number;
  /** 填充透明度基数。 */
  alpha: number;
}

/** 只描述形状：数值一律来自 params，避免第二份副本。 */
function shape(diamond: boolean): Pick<IndicatorSpec, 'diamond'> {
  return { diamond };
}

/** 指示器容量：敌方目标的总预算。 */
export const ENEMY_INDICATOR_CAP = P.glow.enemyIndicatorCap;
/** 非敌方（门/祝福/掉落/撤离）各自上限，防止掉落物堆叠把屏幕边缘糊满。 */
export const OTHER_INDICATOR_CAP = P.glow.otherIndicatorCap;

/**
 * 类别 → 形状/颜色/尺寸。
 *
 * 数值（size/alpha/color）全部来自 `P.indicator`，这里只保留**形状语义**：
 * 菱形 = 可离开（门、撤离点），三角 = 可拾取 / 敌对指向。
 * 撤离点的颜色必须与撤离房边界一致（rooms.ts 的 extraction 主题），
 * 所以它在 params 里与门一样是可调项，改一处即全屏生效。
 */
export const INDICATOR_SPECS: Readonly<Record<IndicatorKind, IndicatorSpec>> = Object.freeze({
  enemy: { ...shape(false), ...P.indicator.enemy },
  boss: { ...shape(false), ...P.indicator.boss },
  door: { ...shape(true), ...P.indicator.door },
  boon: { ...shape(false), ...P.indicator.boon },
  gearDrop: { ...shape(false), ...P.indicator.gearDrop },
  extraction: { ...shape(true), ...P.indicator.extraction }
});

/** 指示器内缩（CSS px），与 UIScene 的绘制共用同一份。 */
export const INDICATOR_MARGIN = P.indicator.margin;

/** 屏幕上的一条指示：画在哪、朝向哪、画成什么样。 */
export interface ScreenIndicator {
  kind: IndicatorKind;
  x: number;
  y: number;
  /**
   * 朝向（弧度，屏幕上从视野中心指向目标的方向）。
   *
   * 必须在这里算：`x/y` 是**屏幕**坐标，而求方向要用**世界**坐标
   * （`c.x - viewCx`）。调用方拿屏幕坐标去求 atan2 会得到一个完全错误的角度
   * ——这正是「箭头方向不太准」的成因（见 UIScene.drawOffscreenIndicators 的注释）。
   */
  angle: number;
  spec: IndicatorSpec;
}

/**
 * 世界坐标 → 屏幕边缘坐标（越过 view 的射线与 margin 内框求交）。
 *
 * 数学与 UIScene 原实现一致：从屏幕中心沿目标方向射出，分别除以
 * |cos|/|sin| 得到到达左右/上下边的距离并取小值。view 用 `centerX/
 * centerY/contains` 的方法形式是最省调用的写法，但这里显式给矩形，
 * 以便单测不依赖 Phaser.Geom.Rectangle。
 */
export function clampToScreenEdge(
  worldX: number,
  worldY: number,
  view: ScreenRect,
  width: number,
  height: number,
  margin: number
): { x: number; y: number } {
  const viewCx = (view.left + view.right) / 2;
  const viewCy = (view.top + view.bottom) / 2;
  const cx = width / 2;
  const cy = height / 2;
  const maxX = width - margin;
  const maxY = height - margin;
  const dx = worldX - viewCx;
  const dy = worldY - viewCy;
  const ang = Math.atan2(dy, dx);
  // 分母下限 1e-4：正下方/正右方的目标不能把 t 撑成 Infinity。
  const cos = Math.abs(Math.cos(ang)) < 1e-4 ? 1e-4 : Math.abs(Math.cos(ang));
  const sin = Math.abs(Math.sin(ang)) < 1e-4 ? 1e-4 : Math.abs(Math.sin(ang));
  const t = Math.min((maxX - cx) / cos, (maxY - cy) / sin);
  return { x: cx + Math.cos(ang) * t, y: cy + Math.sin(ang) * t };
}

/** 目标是否已在视野内（视野内不需要屏外指示）。 */
export function isInsideView(worldX: number, worldY: number, view: ScreenRect): boolean {
  return worldX >= view.left && worldX <= view.right && worldY >= view.top && worldY <= view.bottom;
}

/** 优先级：越靠前越先占预算。敌人/Boss 是生存威胁，门是唯一出路，其次拾取物，撤离点最后。 */
const KIND_ORDER: readonly IndicatorKind[] = ['enemy', 'boss', 'door', 'boon', 'gearDrop', 'extraction'];

export interface IndicatorCandidate {
  kind: IndicatorKind;
  x: number;
  y: number;
  /** 覆盖该类别的默认色（如门按房间主题着色）。 */
  color?: number;
}

/**
 * 筛选 + 截断 + 换算：输入世界坐标候选，输出应当绘制在屏幕上的指示。
 *
 * 截断顺序固定为 敌 → Boss → 门 → 祝福 → 掉落 → 撤离（KIND_ORDER），
 * 理由是这个顺序本身就是现有的既有行为（敌人在前、Boss、门、祝福），
 * 新加的掉落与撤离只占用剩余预算——绝不能把「正在追你的敌人」或
 * 「唯一出路」挤掉。敌方合计仍受 ENEMY_INDICATOR_CAP 约束，
 * 其余每类各自受 OTHER_INDICATOR_CAP 约束。
 */
export function planOffscreenIndicators(
  candidates: readonly IndicatorCandidate[],
  view: ScreenRect,
  width: number,
  height: number,
  margin: number
): ScreenIndicator[] {
  const sorted = [...candidates].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const out: ScreenIndicator[] = [];
  const perKind: Record<IndicatorKind, number> = {
    enemy: 0, boss: 0, door: 0, boon: 0, gearDrop: 0, extraction: 0
  };
  let enemyTotal = 0;
  for (const c of sorted) {
    if (isInsideView(c.x, c.y, view)) continue;
    if (c.kind === 'enemy' || c.kind === 'boss') {
      if (enemyTotal >= ENEMY_INDICATOR_CAP) continue;
      enemyTotal += 1;
    } else if (perKind[c.kind] >= OTHER_INDICATOR_CAP) {
      continue;
    }
    perKind[c.kind] += 1;
    const pos = clampToScreenEdge(c.x, c.y, view, width, height, margin);
    const spec = c.color !== undefined
      ? { ...INDICATOR_SPECS[c.kind], color: c.color }
      : INDICATOR_SPECS[c.kind];
    // 方向在这里算（世界坐标系），屏幕位置由 clamp 给出——两者不能混用坐标系。
    const angle = Math.atan2(
      c.y - (view.top + view.bottom) / 2,
      c.x - (view.left + view.right) / 2
    );
    out.push({ kind: c.kind, x: pos.x, y: pos.y, angle, spec });
  }
  return out;
}
