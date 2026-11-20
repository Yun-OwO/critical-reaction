import Phaser from 'phaser';

export interface HudPlacement {
  /** 世界坐标：把对象放这里，它会出现在请求的屏幕像素位置。 */
  x: number;
  y: number;
  /** 需要给对象设置的缩放（1 / 相机 zoom），让字号回到设计像素。 */
  scale: number;
}

/**
 * 屏幕像素 → HUD 对象的摆放位置（补偿相机缩放）。
 *
 * 背景（用户 m05393）：LobbyScene 用 `cameraZoomFor()` 把世界放大到 ~1.22 再取景，
 * 而左上角「反应站 / LOBBY」、右下角「跳过教程」都是 `setScrollFactor(0)` 的文本。
 * scrollFactor 只抵消滚动、**不抵消缩放**——按屏幕坐标直接摆会被放大到画面外，
 * 真机上表现为文字左侧/右侧被裁掉。这里反解缩放，并把对象自身缩到 1/zoom，
 * 使「字号 = 设计像素、位置 = 屏幕像素」在两个场景都成立。
 */
export function hudPlacement(scene: Phaser.Scene, px: number, py: number): HudPlacement {
  const cam = scene.cameras.main;
  const zoom = cam.zoom || 1;
  const w = scene.scale.width;
  const h = scene.scale.height;
  return {
    x: w / 2 + (px - w / 2) / zoom,
    y: h / 2 + (py - h / 2) / zoom,
    scale: 1 / zoom,
  };
}
