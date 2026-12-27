import type Phaser from 'phaser';
import type { ShapeBatch } from '../fx/ShapeBatch';

// World-space light only: no equipment sprites. The warm pin always carries mode,
// never the attack's full footprint. All lengths outside this file are gameplay data.
export const fieldLight = {
  cyan: 0x46eaff, blue: 0x3986ff, violet: 0x925eff, white: 0xdcfbff
} as const;
const { cyan, blue, violet, white } = fieldLight;
type Pen = Phaser.GameObjects.Graphics;

/** Two converging ion guides; a dashed knife-edge for cuts, induction loops for shots. */
export function drawFocus(g: Pen, length: number, melee: boolean, signal: number): void {
  const width = melee ? 9 : 15;
  const start = 31;
  const throat = length * .78;
  g.lineStyle(12, blue, .12).lineBetween(start, 0, length, 0);
  g.lineStyle(1.4, white, .85).lineBetween(start, 0, length, 0);
  for (const side of [-1, 1]) {
    const y = side * width;
    const color = side < 0 ? cyan : violet;
    g.lineStyle(4, color, .18).lineBetween(start, y, throat, y * .55);
    g.lineStyle(1.5, color, .92).lineBetween(start, y, throat, y * .55);
    g.lineBetween(throat, y * .55, length, 0);
    if (melee) {
      for (let i = 0; i < 5; i++) {
        const x = start + (throat - start) * i / 5;
        g.lineStyle(1, color, .8).lineBetween(x, y * 1.5, x + 6, y * 1.5);
      }
    }
  }
  if (!melee) {
    for (let i = 0; i < 3; i++) {
      const x = 52 + i * 19;
      g.lineStyle(2, i === 1 ? violet : cyan, .85).strokeEllipse(x, 0, 10, 36 - i * 6, 20);
    }
  }
  g.lineStyle(1.5, signal, .95).lineBetween(length - 20, 0, length - 8, 0);
}

/** A single local drawing per stroke. Progress, not a wrapped display rotation,
 * defines the sweep: crossing ±π never paints a full accidental shockwave. */
export function drawSweep(g: Pen, length: number, span: number, progress: number, signal: number, spin: boolean): void {
  const head = span * progress;
  const tail = Math.max(0, head - (spin ? 2.95 : 2.12));
  const dx = Math.cos(head), dy = Math.sin(head);
  const edge = spin ? violet : cyan;
  const shadow = spin ? blue : violet;
  g.clear();
  // Six translucent slivers leave the player's centre and the enemy tells exposed.
  for (let i = 0; i < 6; i++) {
    const a = tail + (head - tail) * i / 6;
    const b = tail + (head - tail) * (i + 1) / 6;
    if (b - a < .001) continue;
    const gain = (i + 1) / 6;
    const inner = length * (.96 - gain * .18);
    g.fillStyle(shadow, .2 * gain).beginPath().arc(0, 0, length, a, b, false)
      .arc(0, 0, inner, b, a, true).closePath().fillPath();
    g.lineStyle(10, edge, .14 * gain).beginPath().arc(0, 0, length - 4, a, b).strokePath();
    g.lineStyle(2.4, edge, .94 * gain).beginPath().arc(0, 0, length - 1, a, b).strokePath();
    g.lineStyle(1.2, white, gain).beginPath().arc(0, 0, length - 2, a, b).strokePath();
    g.lineStyle(1.6, cyan, gain * .77).beginPath().arc(0, 0, length * .91, a, b - (b-a)*.25).strokePath();
  }
  const endX = length * dx, endY = length * dy;
  g.lineStyle(15, blue, .17).lineBetween(29*dx, 29*dy, endX, endY);
  g.lineStyle(5, edge, .55).lineBetween(29*dx, 29*dy, endX, endY);
  g.lineStyle(1.8, white, .98).lineBetween(29*dx, 29*dy, endX, endY);
  g.lineStyle(1.2, violet, .95).lineBetween(45*dx+8*dy, 45*dy-8*dx, endX, endY);
  g.fillStyle(signal, .4).fillCircle(endX, endY, 8);
  g.fillStyle(white, .98).fillCircle(endX, endY, 3.5);
}

/** The outer rails track actual hit half-width. Thin moving packets run along
 * alternating banks, independent of the hit/damage tick budget. */
export function beamOptics(scene: Phaser.Scene, parent: Phaser.GameObjects.Container, length: number, signal: number) {
  const strip = (width: number, height: number, color: number, alpha: number) =>
    scene.add.rectangle(0, 0, width, height, color, alpha).setOrigin(0, .5);
  const haze = strip(length, 1, blue, .12);
  const plasma = strip(length, 1, cyan, .23);
  const core = strip(length, 1, white, .96);
  const near = strip(length, 1.8, violet, .95);
  const far = strip(length, 1.2, cyan, .83);
  const marker = strip(46, 2, signal, .95);
  const packets = Array.from({length: 10}, (_, i) => strip(i % 2 ? 58 : 32, 1.8, white, .92));
  parent.add([haze, plasma, core, near, far, marker, ...packets]);
  return (p: number, mult: number) => {
    const edge = (3 + 22 * p) * mult;
    const ease = p * p * (3 - 2 * p);
    haze.setDisplaySize(length, edge * 2.4);
    plasma.setDisplaySize(length, (3 + 10 * ease) * mult);
    core.setDisplaySize(length, (1.5 + 2 * ease) * mult);
    near.y = edge;
    far.y = -edge;
    marker.x = 38;
    marker.y = edge * .6;
    for (let i = 0; i < packets.length; i++) {
      const particle = packets[i];
      particle.x = (i + p * 2) * length / (packets.length + 2);
      particle.y = i % 2 ? edge : -edge;
    }
  };
}

/** Five SDF slots per shell, same upper bound as the previous two halos + core.
 * The leading dot stays on the simulated contact point when a shot homes. */
export function drawShell(batch: Pick<ShapeBatch, 'disc'|'ring'|'rectFill'>, shot: {
  x: number; y: number; vx: number; vy: number; color: number; primary?: boolean; r: number;
}, now: number): void {
  const {x,y,vx,vy,r} = shot;
  const angle = Math.atan2(vy, vx);
  const half = shot.primary ? 26 : 14;
  const tx = x - Math.cos(angle) * half, ty = y - Math.sin(angle) * half;
  const main = shot.primary ? cyan : violet;
  batch.rectFill(tx, ty, half, 4.5, angle, blue, .28);
  batch.rectFill(tx, ty, half, 1.2, angle, main, .84);
  batch.disc(x, y, r * 2.6, main, .22);
  batch.ring(x, y, r * (1.65 + .16 * Math.sin(now * .027)), 2, shot.color, .93);
  batch.disc(x, y, r, white, 1);
}
