import type Phaser from 'phaser';
import sheets from './fieldSheets.json';

export interface FieldSheetPage { frameStart: number; frames: number; cols: number }
export interface FieldSheet {
  width: number;
  height: number;
  frames: number;
  cols: number;
  duration: number;
  pages?: readonly FieldSheetPage[];
}

export const fieldSheets: Readonly<Record<string, FieldSheet>> = sheets;
export const fieldKey = (key: string, pageIndex = 0) => `field:${key}${pageIndex ? `:p${pageIndex}` : ''}`;

export function fieldPageForFrame(sheet: FieldSheet, frameIndex: number): FieldSheetPage & { pageIndex: number; localFrame: number } {
  const pages = sheet.pages ?? [{ frameStart: 0, frames: sheet.frames, cols: sheet.cols }];
  const safeFrame = Math.max(0, Math.min(sheet.frames - 1, Math.floor(frameIndex)));
  const pageIndex = pages.findIndex(page => safeFrame >= page.frameStart && safeFrame < page.frameStart + page.frames);
  const index = pageIndex < 0 ? pages.length - 1 : pageIndex;
  const page = pages[index];
  return { ...page, pageIndex: index, localFrame: safeFrame - page.frameStart };
}
const motion = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
const lastFrameAt = new Map<string, number>();
const lastFrameValue = new Map<string, number>();
export function fieldFrame(key: string, ms: number, reduced = motion?.matches): number {
  const sheet = fieldSheets[key];
  if (!sheet || reduced) return 0;
  if (lastFrameAt.get(key) === ms) return lastFrameValue.get(key) ?? 0;
  // Keep exact 60Hz boundaries stable: floating-point drift can otherwise sample
  // just below an integer frame and repeat the previous image a few times per second.
  const frame = Math.floor((ms % sheet.duration) * sheet.frames / sheet.duration + 1e-9);
  lastFrameAt.set(key, ms);
  lastFrameValue.set(key, frame);
  return frame;
}

interface AnimatedField {
  image: Phaser.GameObjects.Image;
  key: string;
  pageIndex: number;
}

interface AnimatedFieldGroup {
  entries: Set<AnimatedField>;
  frame: number;
  dirty: boolean;
}

interface SceneFieldTicker {
  groups: Map<string, AnimatedFieldGroup>;
  update: () => void;
  shutdown: () => void;
}

const sceneTickers = new WeakMap<Phaser.Scene, SceneFieldTicker>();
const animatedFields = new WeakMap<Phaser.GameObjects.Image, AnimatedField>();

function stopTicker(scene: Phaser.Scene, ticker: SceneFieldTicker): void {
  scene.events.off('update', ticker.update);
  scene.events.off('shutdown', ticker.shutdown);
  if (sceneTickers.get(scene) === ticker) sceneTickers.delete(scene);
}

function createTicker(scene: Phaser.Scene): SceneFieldTicker {
  const ticker: SceneFieldTicker = {
    groups: new Map(),
    update: () => {
      const ms = scene.time.now;
      for (const [key, group] of ticker.groups) {
        const next = fieldFrame(key, ms);
        if (!group.dirty && group.frame === next) continue;
        group.frame = next;
        group.dirty = false;
        for (const entry of group.entries) {
          // Keep hidden/inactive images current so pooled objects resume in phase.
          const page = fieldPageForFrame(fieldSheets[key], next);
          if (entry.pageIndex !== page.pageIndex) {
            entry.image.setTexture(fieldKey(key, page.pageIndex), page.localFrame);
            entry.pageIndex = page.pageIndex;
          } else {
            entry.image.setFrame(page.localFrame, false, false);
          }
        }
        if (group.entries.size === 0) ticker.groups.delete(key);
      }
    },
    shutdown: () => {
      for (const group of ticker.groups.values()) {
        for (const entry of group.entries) animatedFields.delete(entry.image);
        group.entries.clear();
      }
      ticker.groups.clear();
      stopTicker(scene, ticker);
    }
  };
  scene.events.on('update', ticker.update);
  scene.events.once('shutdown', ticker.shutdown);
  sceneTickers.set(scene, ticker);
  return ticker;
}

/** A sprite sheet has exactly the same per-frame dimensions as its static fallback.
 * Keep Image instead of Sprite so depth, tint, tweens and hit geometry stay untouched. */
export function animateField(image: Phaser.GameObjects.Image): Phaser.GameObjects.Image {
  if (animatedFields.has(image)) return image;
  const key = image.texture.key;
  const scene = image.scene;
  const sheet = fieldKey(key);
  if (!fieldSheets[key] || !scene.textures.exists(sheet)) return image;
  image.setTexture(sheet, 0);
  const entry: AnimatedField = { image, key, pageIndex: 0 };
  const ticker = sceneTickers.get(scene) ?? createTicker(scene);
  let group = ticker.groups.get(key);
  if (!group) {
    group = { entries: new Set(), frame: -1, dirty: true };
    ticker.groups.set(key, group);
  }
  group.entries.add(entry);
  group.dirty = true;
  animatedFields.set(image, entry);
  image.once('destroy', () => {
    if (animatedFields.get(image) !== entry) return;
    const current = ticker.groups.get(key);
    current?.entries.delete(entry);
    if (current?.entries.size === 0) ticker.groups.delete(key);
    animatedFields.delete(image);
    if (ticker.groups.size === 0) stopTicker(scene, ticker);
  });
  return image;
}
