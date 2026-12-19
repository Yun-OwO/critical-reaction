/**
 * 相机基准缩放的全局倍率（单一真相源）。
 *
 * 为什么需要这个常量：
 *   `GameScene` 与 `LobbyScene` 各自按窗口/内部分辨率算出一个「基准缩放」
 *   （`Math.max(scaleX, scaleY)`），它保证画面按比例填满画布。但那个值只回答
 *   「填满」，不回答「玩家想离角色多近」——用户的观感是**相机太远**。
 *   观感调整不该写死在两处场景里各乘一遍，否则以后改一次要改两处、漏一处就
 *   出现「过场后镜头突然变远」的裂缝。所以乘数只在这里定义一次。
 *
 * 量纲：对 `baseZoom` 的**乘数**（1 = 保持原视野）。
 *   当前 1.05 = 视野线尺寸缩到 1/1.05，画面里的一切放大约 5%。
 *
 * 调参历史（都是用户真机观感，别按数学直觉改回去）：
 *   2026-10-31「相机距离太远，拉近 50%」→ 1.5
 *   2026-11-01「相机缩放修复后变得太大，可减小 30%」→ 1.5 × 0.7 = 1.05
 *
 * 改这个值时视野会整体缩放：`worldView = 内部分辨率 / zoom`，
 * 1.05 对应 1920 / 1.05 ≈ 1829 世界单位宽（1.5 时是 1280）。
 *
 * 连带影响（改这个值时都要一并想）：
 *   - `punchZoom()` 以 `baseZoom` 为回弹目标，自动跟随，无需改；
 *   - `cullOffscreen()` / 屏外指示箭头都用 `cameras.main.worldView`，
 *     视野变小后它们**自动收窄**，判定依然自洽；
 *   - 内部分辨率/画质档与这里无关（缩放不吃 fill-rate，只是换个正交投影）。
 */
import { DESIGN_LONG_EDGE } from '../ui/uiScale';
import { P } from '../../config/params';

export const CAMERA_ZOOM_IN = P.camera.zoomIn;

/**
 * 按内部分辨率算相机缩放（**唯一正确算法**，两个场景都调它）。
 *
 * ## 为什么不能只乘 CAMERA_ZOOM_IN
 *
 * 相机 zoom 的语义是「**内部分辨率**像素 ÷ 世界单位」。所以固定 zoom = 1.5 时，
 * 可见世界宽度 = `内部分辨率 / 1.5`：1080 档看 1280 世界单位，540 档只看 640 ——
 * 用户切换分辨率后会发现画面「被放大了一倍」，2160 档则缩成一半（真机反馈
 * 2026-11-01「切换分辨率后缩放会出现问题」）。**分辨率只该改变清晰度，不该改变视野。**
 *
 * 正确的不变量与 HUD 几何一致（见 `src/game/ui/uiScale.ts` 的
 * `computeGeometryScale`）：**画面内容的屏幕占比恒定 ⇒ zoom ∝ 内部分辨率长边**。
 * 于是 `worldView = 内部分辨率 / zoom = DESIGN_LONG_EDGE / CAMERA_ZOOM_IN` 恒定
 * （当前 1920 / 1.05 ≈ 1829 世界单位宽），任何档位看到的世界范围、物体在屏上的大小都一样。
 *
 * @param internalWidth  画布内部分辨率宽（`game.config.width`）
 * @param internalHeight 画布内部分辨率高（`game.config.height`）
 */
export function cameraZoomFor(internalWidth: number, internalHeight: number): number {
  const longEdge = Math.max(internalWidth, internalHeight);
  if (!Number.isFinite(longEdge) || longEdge <= 0) return CAMERA_ZOOM_IN;
  return (longEdge / DESIGN_LONG_EDGE) * CAMERA_ZOOM_IN;
}
