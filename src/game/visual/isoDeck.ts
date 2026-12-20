import type Phaser from 'phaser';

// Eight cells per period keeps access plates and coolant vents off a visible checkerboard.
export const DECK = { key: 'grid-tile', tileW: 96, tileH: 48, period: 8 } as const;

/** Half-open period; the last row/column repeat the clipped cells on the opposite edge. */
export function deckCells() {
  const { tileW, tileH, period } = DECK;
  const cells = [];
  for (let row = 0; row <= 2 * period; row++) {
    for (let col = row % 2; col <= 2 * period; col += 2) {
      const u = col % (2 * period), v = row % (2 * period);
      const seed = ((u * 71 + v * 53 + u * v * 3) >> 1) % 37;
      cells.push({ x: col * tileW / 2, y: row * tileH / 2, seed });
    }
  }
  return cells;
}

/** All coordinates are in projected world pixels. The narrow dark lips are recessed,
 * not raised: walkable surfaces never acquire the silhouette of a solid wall. */
export function paintDeck(ctx: CanvasRenderingContext2D): void {
  const path = (points: number[]): void => {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  };
  const line = (color: string, width: number, ...points: number[]): void => {
    path(points); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  };
  const face = (color: string | CanvasGradient, ...points: number[]): void => {
    path(points); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  };
  ctx.save();
  ctx.lineJoin = 'bevel';
  // Projected coordinates, with both axes periodic at the texture boundary. Group
  // the small modules into larger bays so most of the arena stays visually quiet.
  for (const { x, y, seed } of deckCells()) {
    ctx.save(); ctx.translate(x, y);
    const u = (x / DECK.tileW + y / DECK.tileH) % DECK.period;
    const v = (DECK.period + y / DECK.tileH - x / DECK.tileW) % DECK.period;
    const lit = u === 1 || u === 2 || u === 6;
    face('#090d15b8', -48,0, 0,-24, 48,0, 0,24);
    face(lit ? '#424d58ab' : '#27313caa', -47,0, 0,-23.5, 47,0, 0,23.5);
    if (u === 1 || u === 6) {
      face('#9bb4c422', -46,0, 0,-23, 12,-17, -34,6);
    }
    if (seed % 4 === 2) face('#10172035', -44,0, 0,0, 22,11, 0,22);
    // Long expansion joints. Inset marks stop short of the tangent so a clipped
    // cell always meets its neighbour on the same subpixel.
    if (v % 4 === 0) {
      line('#070b12e0', 3, 0,-22, 44,0);
      line('#a2bac081', 1, 0,-20, 40,0);
      if (u % 4 === 0) {
        for (let k = 0; k < 4; k++) {
          line('#dbe3e589', 2, 9 + k*6,-15 + k*3, 9 + k*6,-9 + k*3);
        }
      } else if (u % 4 === 3) {
        line('#abc2cc8c', 1, -3,-17, -16,-10.5, -12,-8.5);
        line('#c4d2d69f', 2.2, 9,-12, 32,-.5);
      }
    }
    if (u % 4 === 0) {
      line('#070b12d9', 2, -44,0, 0,-22);
      line('#cbe2f054', 1, -40,0, -4,-18);
    }
    if (v === 5 && (u === 2 || u === 3)) {
      // A recessed continuous light, with a much wider, low-intensity spill.
      face('#4fdde819', -40,-3, -5,-20.5, 41,2.5, 6,20);
      line('#060910', 7, -21,-10.5, 21,10.5);
      line('#6be5fa82', 3, -21,-10.5, 21,10.5);
      line('#dcfeffe6', 1, -21,-10.5, 21,10.5);
    } else if (u === 5 && v === 2) {
      // Stencilled alignment target, not a directional arrow or pickup.
      line('#c5d5dc8c', 1.4, -26,0, -9,-8.5, -3,-5.5);
      line('#c5d5dc8c', 1.4, 26,0, 9,8.5, 3,5.5);
      line('#bfcfd89c', 1, -9,0, 9,0);
      line('#bfcfd89c', 1, 0,-5, 0,5);
    } else if (seed % 5 === 0) {
      line('#0a0e16a6', 2.5, 3,19, 24,8.5);
      line('#d6dfe36b', 1, 4,20, 25,9.5);
    }
    ctx.restore();
  }
  ctx.restore();
}

/** The lobby and battle share one immutable texture across scene restarts. */
export function deckKey(manager: Phaser.Textures.TextureManager): string {
  const { key, tileW, tileH, period } = DECK;
  if (!manager.exists(key)) {
    const canvas = manager.createCanvas(key, tileW * period, tileH * period);
    if (!canvas) throw new Error('Unable to allocate deck texture');
    paintDeck(canvas.getContext());
    canvas.refresh();
  }
  return key;
}
