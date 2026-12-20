import type Phaser from 'phaser';

// Eight cells per period keep the light channels sparse, with no checkerboard.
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
    face('#07101bb8', -48,0, 0,-24, 48,0, 0,24);
    // Broad, nearly transparent glass facets; recesses read darker than the deck.
    const glass = ctx.createLinearGradient(-18, -13, 14, 14);
    glass.addColorStop(0, u % 4 === 1 ? '#35536299' : '#2c405299');
    glass.addColorStop(1, '#1826368c');
    face(glass, -47,0, 0,-23.5, 47,0, 0,23.5);
    if (seed % 4 === 2) face('#0b152125', -44,0, 0,0, 22,11, 0,22);
    // Sunken rails are parallel to tile edges. A dark inner lip and a single
    // line reflected on the near wall keep the joints below the playing plane.
    for (const sign of [-1, 1]) {
      if ((sign === -1 ? u : v) % 4 !== 0) continue;
      line('#050d18bd', 3, 0,-22, sign*44,0);
      line('#5087a166', 1, 0,-20, sign*40,0);
    }
    if (v === 5 && (u === 2 || u === 3)) {
      // Paint the bounce once into the texture; avoid a runtime glow pass.
      line('#030815db', 8, -20,-10, 20,10);
      line('#4ea4b454', 1, -20,-6, 16,12);
      ctx.shadowColor = '#2ac9ffbd';
      ctx.shadowBlur = 7;
      line('#2dadcd84', 3.8, -19,-9.5, 19,9.5);
      ctx.shadowBlur = 2;
      line('#a2edfd9c', 1, -19,-9.5, 19,9.5);
    } else if (seed % 5 === 0) {
      line('#060d1699', 2.5, 3,19, 24,8.5);
      line('#95bfd150', 1, 4,20, 25,9.5);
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
