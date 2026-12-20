import type Phaser from 'phaser';
import sheets from './fieldSheets.json';

export const fieldSheets: Readonly<Record<string, (typeof sheets)['hydrogen-core']>> = sheets;
export const fieldKey = (key: string) => `field:${key}`;
const motion = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
export function fieldFrame(key: string, ms: number, reduced = motion?.matches): number {
  const sheet = fieldSheets[key];
  if (!sheet || reduced) return 0;
  return Math.floor((ms % sheet.duration) * sheet.frames / sheet.duration);
}

/** A sprite sheet has exactly the same per-frame dimensions as its static fallback.
 * Keep Image instead of Sprite so depth, tint, tweens and hit geometry stay untouched. */
export function animateField(image: Phaser.GameObjects.Image): Phaser.GameObjects.Image {
  const key = image.texture.key;
  const scene = image.scene;
  const sheet = fieldKey(key);
  if (!fieldSheets[key] || !scene.textures.exists(sheet)) return image;
  image.setTexture(sheet, 0);
  const tick = () => {
    if (!image.visible || !image.active) return;
    const next = fieldFrame(key, scene.time.now);
    if (Number(image.frame.name) !== next) image.setFrame(next, false, false);
  };
  scene.events.on('update', tick);
  image.once('destroy', () => scene.events.off('update', tick));
  return image;
}
