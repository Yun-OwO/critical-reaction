/**
 * 玩法坐标 ↔ 表现坐标。
 *
 * 战斗/世界实体用的是 2D 玩法坐标 `(x, y)`（`y` 是玩法平面上的纵深轴，
 * 不是屏幕像素）；表现事件契约（`visualEvent.ts`）要求 `SurfacePoint`
 * `{ x, z, height }`。两套坐标的换算只在这里做一次：
 *
 *   x → x，y → z，height 默认 0（地面）。
 *
 * 所有向 `VisualDirector.emit()` 投递事件的调用点都必须经过 `toFxPoint()`，
 * 不要各自拼 `SurfacePoint` —— 拼错轴不会报错，只会让特效出现在别的地方。
 */

import type { SurfacePoint } from '../../visual/viewSpace';

/** 玩法平面点 → 表现事件世界点。 */
export function toFxPoint(x: number, y: number, height = 0): SurfacePoint {
  return { x, z: y, height };
}

/** 表现事件世界点 → 玩法平面点（渲染组件用）。 */
export function fromFxPoint(point: SurfacePoint): { x: number; y: number; height: number } {
  return { x: point.x, y: point.z, height: point.height };
}
