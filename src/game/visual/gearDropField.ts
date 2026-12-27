import type Phaser from 'phaser';
import { GEAR_RARITY_META, type GearDef, type GearRarity } from '../data/gear';
import { FIELD_TEXTURE_SCALE } from './fieldScale';

// Projection coordinates: 96² with a quiet margin for the two glow radii.
// Each item has a distinct outer tube and a secondary, inset light circuit.
export const GEAR_TUBES: Record<string, readonly [string, string]> = {
  'armor-plate': [
    'M14 37L26 19 35 17Q46 35 60 17L71 19 82 37 70 43 66 75Q48 81 30 75L26 43Z',
    'M28 23L33 40 48 45 63 40 68 23M32 53L48 59 64 53M34 64L48 69 62 64'
  ],
  'armor-lead': [
    'M18 24L35 17Q47 32 60 17L77 24 69 41 27 41ZM27 49H69L72 58 58 63H38L24 58ZM27 66L48 71 69 66',
    'M35 26L44 35H53L61 26M19 34L13 45 21 57M77 34L83 45 75 57M38 49V58M58 49V58M29 74L48 79 67 74'
  ],
  'armor-tungsten': [
    'M11 40L15 22 32 17 38 34 34 48 16 44ZM85 40L81 22 64 17 58 34 62 48 80 44ZM27 52L48 58 69 52 65 76H31Z',
    'M38 20Q48 32 58 20M19 27L29 25 31 35M77 27L67 25 65 35M41 44L48 48 55 44M39 61V76M57 61V76M47 65H49'
  ],
  'core-platinum': [
    'M20 48A28 28 0 1 1 76 48A28 28 0 1 1 20 48ZM36 48A12 12 0 1 1 60 48A12 12 0 1 1 36 48Z',
    'M12 54Q19 69 51 45T84 42M48 12V24M48 72V84M43 47H53'
  ],
  'core-iridium': [
    'M31 19Q58 8 68 36T51 77Q25 85 19 54T31 19ZM34 42L46 32 61 39 62 54 50 64 35 57Z',
    'M17 19C42 10 84 60 76 77S11 42 17 19ZM16 77C-1 62 75 5 80 25S25 94 16 77ZM45 48H51'
  ],
  'core-palladium': [
    'M48 39C15 1 8 47 21 61L40 51M53 42C103 27 56 2 43 18L44 31M56 51C51 99 90 72 79 51L66 46M43 55C2 66 35 90 51 76L52 64',
    'M39 48A9 9 0 1 1 57 48A9 9 0 1 1 39 48ZM24 29Q32 26 34 30M56 22Q61 26 60 31M72 61L65 66M38 73L33 68'
  ],
  'bag-canvas': [
    'M31 26V21Q48 9 65 21V26M21 73V43Q21 24 40 24H56Q75 24 75 43V73Q48 82 21 73Z',
    'M23 44H74M31 56Q48 50 65 56V70H31ZM42 44V49M16 52V68M80 52V68'
  ],
  'bag-crate': [
    'M14 30L32 21H80V64L64 75H14ZM14 30H64L80 21M64 30V75M33 28V17H56V23',
    'M15 45H64L80 36M23 39V52H31V39M47 39V52H55V39M22 59V68H29M55 59V68H48M72 52V61'
  ],
  'bag-cryo': [
    'M23 25C23 12 73 12 73 25V69C73 84 23 84 23 69ZM23 25C23 37 73 37 73 25M23 63Q48 75 73 63',
    'M48 38V62M37 44L59 56M37 56L59 44M15 34V59M81 34V59M39 23H57'
  ],
  'boots-grip': [
    'M20 16H47V41L63 52 76 55Q83 56 83 68H17V52L21 43Z',
    'M23 26H46M36 37H48M41 45H54M49 52H61M17 76H27M38 76H48M59 76H69M21 49Q35 49 36 65'
  ],
  'boots-maglev': [
    'M24 19H52L48 40 61 47 79 50 85 59H16L20 43ZM23 68H77',
    'M31 27H44M27 35H40M29 45L38 52 53 51M14 77H33M44 77H64M9 40H17M12 30H18M73 70H83'
  ],
  'boots-plasma': [
    'M31 15H60L53 38 66 45 82 49 86 58H24L27 40ZM30 43L15 49 11 62 25 56M36 64H76',
    'M39 22H56M29 31H49L37 46M48 47L59 53H72M42 70L29 82M56 70L44 81M71 70L64 77M21 66L12 75'
  ]
};

const rank: Record<GearRarity, number> = { common: 1, rare: 2, epic: 3 };
const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');

/** White filament over tinted glass. Bake on first use, not in the magnetic pull loop. */
export function drawGearTube(ctx: CanvasRenderingContext2D, def: GearDef): void {
  const color = GEAR_RARITY_META[def.rarity].color;
  const [shell, detail] = GEAR_TUBES[def.id].map(d => new Path2D(d));
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.save();
  ctx.translate(1, 5);
  ctx.strokeStyle = '#07131f'; ctx.lineWidth = 6; ctx.stroke(shell);
  ctx.strokeStyle = color + '91'; ctx.lineWidth = 2; ctx.stroke(shell);
  ctx.restore();
  ctx.fillStyle = '#03163088'; ctx.fill(shell, 'evenodd');
  ctx.shadowColor = color; ctx.shadowBlur = 14;
  ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.stroke(shell);
  ctx.shadowBlur = 6; ctx.lineWidth = 3; ctx.stroke(detail);
  ctx.shadowBlur = 0; ctx.strokeStyle = '#eeffff'; ctx.lineWidth = 2.1; ctx.stroke(shell);
  ctx.lineWidth = 1.15; ctx.stroke(detail);
}

function drawBeacon(ctx: CanvasRenderingContext2D, color: string): void {
  const light = ctx.createLinearGradient(0, 0, 0, 240);
  light.addColorStop(0, color + '00');
  light.addColorStop(.48, color + '94');
  light.addColorStop(.72, color + '27');
  light.addColorStop(1, color + 'ba');
  ctx.fillStyle = light; ctx.shadowColor = color; ctx.shadowBlur = 14;
  ctx.fillRect(30, 0, 4, 240);
  ctx.globalAlpha = .52;
  ctx.fillRect(24, 0, 1, 240); ctx.fillRect(39, 0, 1, 240);
  ctx.fillRect(16, 104, 1, 18); ctx.fillRect(48, 85, 1, 24);
}

function drawFootprint(ctx: CanvasRenderingContext2D, color: string, count: number): void {
  ctx.shadowColor = color; ctx.shadowBlur = 10;
  ctx.strokeStyle = color; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(48, 24, 38, 11, 0, .34, Math.PI - .34);
  ctx.moveTo(10, 24); ctx.ellipse(48, 24, 38, 11, 0, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 3; ctx.fillStyle = '#efffff';
  for (let i = 0; i < count; i++) ctx.fillRect(45 + 10 * (i - (count - 1) / 2), 31, 6, 5);
}

export function spawnGearField(scene: Phaser.Scene, def: GearDef, x: number, y: number, pulseMs: number) {
  const color = GEAR_RARITY_META[def.rarity].color;
  const layer = (key: string, w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void) => {
    if (!scene.textures.exists(key)) {
      const texture = scene.textures.createCanvas(key, w * 2, h * 2);
      if (texture) {
        const ctx = texture.getContext();
        ctx.scale(2, 2); paint(ctx); texture.refresh();
      }
    }
    return scene.add.image(x, y, key).setDisplaySize(w, h).setDepth(7);
  };
  const beam = layer(`gear-column:${def.rarity}`, 64, 240, ctx => drawBeacon(ctx, color)).setOrigin(.5, 1);
  const halo = layer(`gear-floor:${def.rarity}`, 96, 48, ctx => drawFootprint(ctx, color, rank[def.rarity]));
  const icon = layer(`gear-field:${def.id}`, 96, 96, ctx => drawGearTube(ctx, def))
    .setDisplaySize(70 * FIELD_TEXTURE_SCALE, 70 * FIELD_TEXTURE_SCALE).setDepth(8);
  return { beam, halo, icon, def, x, y, pulseMs, born: scene.time.now };
}

export type GearField = ReturnType<typeof spawnGearField> & { deniedAt?: number };

export function moveGearField(drop: GearField, now: number): void {
  const elapsed = now - drop.born;
  const still = reduced && reduced.matches;
  const pulse = still ? 0 : Math.sin(elapsed * Math.PI / drop.pulseMs);
  const bob = still ? 0 : Math.sin(elapsed * .004) * 5;
  drop.beam.setPosition(drop.x, drop.y).setAlpha(.78 + pulse * .16);
  drop.halo.setPosition(drop.x, drop.y).setScale(still ? .5 : .5 + .7 * Math.max(0, 1 - elapsed / 320) ** 3);
  drop.icon.setPosition(drop.x, drop.y - 43 - bob);
}
