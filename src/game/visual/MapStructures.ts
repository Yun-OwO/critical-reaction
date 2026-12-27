import type Phaser from 'phaser';
import { BIOMES } from '../world/biomes';
import type { TerrainBlock, TerrainTint, TerrainTile } from '../world/biomes';

/**
 * 地图地表瓦片与立体棱柱的赛博工业几何语言。
 *
 * 设计约束（与 §15 视觉层级、materialCatalog 地面金属一致）：
 *   - 地面/地形属于第三层：暗色海军蓝金属体块承担体积，群系青/橙 accent 只做
 *     棱线、信号轨、指示灯与少量倒角刻面，不再把整块顶面涂成高饱和色块；
 *   - 通行语义与视觉严格同源：可碰撞块（collidable）才有竖直立面与墙脚投影，
 *     不可碰撞浅台只画贴地嵌板；地面瓦片严格对齐 2:1 等距格，不随机歪角度；
 *   - 纯函数 plan* 输出几何与色板，paint* 只消费 Graphics 接口，便于行为测试。
 */

export type Point2 = readonly [number, number];

export interface TerrainBlockPlan {
  x: number;
  y: number;
  w: number;
  h: number;
  lift: number;
  collidable: boolean;
  accent: number;
  accentLight: number;
  body: { top: number; left: number; right: number; inset: number };
  topFace: Point2[];
  leftFace: Point2[];
  rightFace: Point2[];
  insetFace: Point2[];
  shadow: { x: number; y: number; width: number; height: number } | null;
}

export interface FloorTilePlan {
  x: number;
  y: number;
  variant: 'bus' | 'cross';
  accent: number;
  outer: Point2[];
  inner: Point2[];
  traces: Point2[][];
}

interface GraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath(): unknown;
  fillPath(): unknown;
  strokePath(): unknown;
  lineBetween(x1: number, y1: number, x2: number, y2: number): unknown;
  fillEllipse(x: number, y: number, width: number, height: number): unknown;
}

export const MAP_TERRAIN_STYLE = Object.freeze({
  bakeChunkPx: 1024,
  metal: Object.freeze({
    top: 0x19344a,
    left: 0x102638,
    right: 0x081622,
    inset: 0x0d1e2d,
    edgeDark: 0x030a12,
    coldLine: 0xbfefff,
    shadow: 0x02070d,
  }),
  tintAccentAlphaScale: 0.26,
  tile: Object.freeze({
    halfW: 39,
    halfH: 19.5,
    chamferRatio: 0.16,
    innerScale: 0.8,
    outerAlpha: 0.56,
    innerAlpha: 0.5,
    rimAlpha: 0.24,
    traceAlpha: 0.38,
  }),
  block: Object.freeze({
    lowHeight: 12,
    insetScale: 0.78,
    shadowAlpha: 0.42,
    hazardAlpha: 0.46,
    conduitAlpha: 0.52,
  }),
});

export function terrainAccentForBiome(biomeId: string): number {
  return BIOMES.find((b) => b.id === biomeId)?.accent ?? 0x67e8f9;
}

export function mixHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
  return (Math.round(ar + (br - ar) * k) << 16)
    | (Math.round(ag + (bg - ag) * k) << 8)
    | Math.round(ab + (bb - ab) * k);
}

function lerpPoint(a: Point2, b: Point2, t: number): Point2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function scaleAround(points: readonly Point2[], cx: number, cy: number, scale: number): Point2[] {
  return points.map(([px, py]) => [cx + (px - cx) * scale, cy + (py - cy) * scale]);
}

/** 沿菱形四边各取一段，切出四个倒角的 8 边形（严格 2:1 投影）。 */
function chamferedDiamond(cx: number, cy: number, hw: number, hh: number, chamfer: number): Point2[] {
  const top: Point2 = [cx, cy - hh];
  const right: Point2 = [cx + hw, cy];
  const bottom: Point2 = [cx, cy + hh];
  const left: Point2 = [cx - hw, cy];
  return [
    lerpPoint(top, right, chamfer),
    lerpPoint(top, right, 1 - chamfer),
    lerpPoint(right, bottom, chamfer),
    lerpPoint(right, bottom, 1 - chamfer),
    lerpPoint(bottom, left, chamfer),
    lerpPoint(bottom, left, 1 - chamfer),
    lerpPoint(left, top, chamfer),
    lerpPoint(left, top, 1 - chamfer),
  ];
}

function fillPoly(g: GraphicsLike, pts: readonly Point2[], color: number, alpha = 1): void {
  if (pts.length === 0) return;
  g.fillStyle(color, alpha);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
  g.fillPath();
}

function strokePoly(g: GraphicsLike, pts: readonly Point2[], color: number, width: number, alpha = 1, close = true): void {
  if (pts.length < 2) return;
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i][0], pts[i][1]);
  if (close) g.closePath();
  g.strokePath();
}

export function planTerrainBlock(blk: Pick<TerrainBlock, 'x' | 'y' | 'w' | 'h' | 'height' | 'top' | 'rim' | 'collidable'>): TerrainBlockPlan {
  // 浅台（12px）与非碰撞豁免块一律贴地：不抬升、不画侧壁，避免悬浮板或「假墙能穿过」。
  const lift = blk.collidable && blk.height > MAP_TERRAIN_STYLE.block.lowHeight ? blk.height : 0;
  const accent = blk.rim || blk.top;
  const halfW = blk.w / 2;
  const halfH = blk.h / 2;
  const topY = blk.y - lift;
  const topFace: Point2[] = [
    [blk.x, topY - halfH],
    [blk.x + halfW, topY],
    [blk.x, topY + halfH],
    [blk.x - halfW, topY],
  ];
  const accentMix = blk.collidable ? 0.14 : 0.08;
  const metal = MAP_TERRAIN_STYLE.metal;
  // 立面只在可碰撞时出现：这是「侧壁 = 过不去」契约的几何来源。
  const leftFace: Point2[] = blk.collidable
    ? [[blk.x - halfW, topY], [blk.x, topY + halfH], [blk.x, blk.y + halfH], [blk.x - halfW, blk.y]]
    : [];
  const rightFace: Point2[] = blk.collidable
    ? [[blk.x, topY + halfH], [blk.x + halfW, topY], [blk.x + halfW, blk.y], [blk.x, blk.y + halfH]]
    : [];
  return {
    x: blk.x,
    y: blk.y,
    w: blk.w,
    h: blk.h,
    lift,
    collidable: blk.collidable,
    accent,
    accentLight: mixHex(accent, metal.coldLine, 0.42),
    body: {
      top: mixHex(metal.top, accent, accentMix),
      left: mixHex(metal.left, accent, accentMix * 0.9),
      right: mixHex(metal.right, accent, accentMix * 0.8),
      inset: mixHex(metal.inset, accent, accentMix * 0.7),
    },
    topFace,
    leftFace,
    rightFace,
    insetFace: blk.collidable ? scaleAround(topFace, blk.x, topY, MAP_TERRAIN_STYLE.block.insetScale) : [],
    shadow: blk.collidable
      ? { x: blk.x, y: blk.y + 2, width: blk.w * 0.94, height: blk.h * 0.82 }
      : null,
  };
}

export function paintTerrainBlock(g: GraphicsLike, plan: TerrainBlockPlan): void {
  const { metal } = MAP_TERRAIN_STYLE;
  const { x, y, lift, accent } = plan;
  if (plan.shadow) {
    g.fillStyle(metal.shadow, MAP_TERRAIN_STYLE.block.shadowAlpha);
    g.fillEllipse(plan.shadow.x, plan.shadow.y, plan.shadow.width, plan.shadow.height);
  }

  if (!plan.collidable) {
    // 可走上浅台：暗色嵌板 + 受光侧青色/橙色短导光条，无侧壁、无亮实心色块。
    fillPoly(g, plan.topFace, plan.body.left, 0.72);
    fillPoly(g, scaleAround(plan.topFace, x, y, 0.86), plan.body.inset, 0.7);
    strokePoly(g, plan.topFace, accent, 1.2, 0.32);
    g.lineStyle(1.6, plan.accentLight, 0.62);
    g.lineBetween(plan.topFace[3][0] + 8, plan.topFace[3][1] - 4, x, plan.topFace[0][1] + 5);
    g.lineBetween(x, plan.topFace[0][1] + 5, plan.topFace[1][0] - 8, plan.topFace[1][1] - 4);
    fillPoly(g, [
      [x, y - 3], [x + 5, y], [x, y + 3], [x - 5, y],
    ], accent, 0.42);
    return;
  }

  // 可碰撞立方体：先画左右立面，再压顶面倒角框。
  fillPoly(g, plan.leftFace, plan.body.left, 1);
  fillPoly(g, plan.rightFace, plan.body.right, 1);

  // 立面水平结构箍（把竖直高度读出来）与竖向导轨槽。
  for (const t of [0.36, 0.7]) {
    const ly = y + plan.h / 2 - lift * t;
    strokePoly(g, [[x - plan.w / 2, ly - plan.h / 2], [x, ly], [x + plan.w / 2, ly - plan.h / 2]], metal.edgeDark, 2, 0.52, false);
    g.lineStyle(1, accent, 0.24);
    g.lineBetween(x - plan.w / 2 + 3, ly - plan.h / 2 + 2, x - 2, ly + plan.h / 4 - 2);
  }
  const topLeft = plan.leftFace[0];
  const topNear = plan.leftFace[1];
  const topRight = plan.rightFace[1];
  for (const t of [0.28, 0.68]) {
    const lx = topLeft[0] + (topNear[0] - topLeft[0]) * t;
    const ly = topLeft[1] + (topNear[1] - topLeft[1]) * t;
    const rx = topNear[0] + (topRight[0] - topNear[0]) * (1 - t);
    const ry = topNear[1] + (topRight[1] - topNear[1]) * (1 - t);
    g.lineStyle(3, metal.edgeDark, 0.6);
    g.lineBetween(lx, ly + 4, lx, ly + lift * 0.74);
    g.lineBetween(rx, ry + 4, rx, ry + lift * 0.74);
    g.lineStyle(1.2, accent, MAP_TERRAIN_STYLE.block.conduitAlpha);
    g.lineBetween(lx, ly + 5, lx, ly + lift * 0.7);
    g.lineBetween(rx, ry + 5, rx, ry + lift * 0.7);
  }

  // 前棱硬分隔：左受光、右背光。
  g.lineStyle(2, metal.edgeDark, 0.9);
  g.lineBetween(x, topNear[1], x, y + plan.h / 2);
  g.lineStyle(1.2, plan.accentLight, 0.48);
  g.lineBetween(x - 1, topNear[1] + 3, x - 1, y + plan.h / 2 - 3);

  // 顶面：金属亮面 + 内凹倒角面板。
  fillPoly(g, plan.topFace, plan.body.top, 1);
  fillPoly(g, plan.insetFace, plan.body.inset, 0.94);
  strokePoly(g, plan.insetFace, accent, 1.2, 0.45);

  // 顶面警示斜纹（不可通行信号：纹理密度差而非大面积色块）。
  const topCenterY = y - lift;
  g.lineStyle(1.6, accent, MAP_TERRAIN_STYLE.block.hazardAlpha);
  for (const offset of [-0.18, 0.04]) {
    const sx = x + plan.w * offset - plan.w * 0.1;
    const sy = topCenterY + (offset + 0.1) * plan.h * 0.5;
    g.lineBetween(sx, sy, sx + plan.w * 0.2, sy - plan.h * 0.1);
  }
  // 中心几何能量节点（小菱形）与四角铆点。
  fillPoly(g, [[x, topCenterY - 4], [x + 7, topCenterY], [x, topCenterY + 4], [x - 7, topCenterY]], accent, 0.72);
  fillPoly(g, [[x, topCenterY - 1.8], [x + 3, topCenterY], [x, topCenterY + 1.8], [x - 3, topCenterY]], plan.accentLight, 0.95);
  for (const [bx, by] of plan.insetFace) {
    fillPoly(g, [[bx, by - 2], [bx + 3.2, by], [bx, by + 2], [bx - 3.2, by]], plan.accentLight, 0.62);
  }

  // 顶面轮廓：左上受光亮棱、右下背光暗棱。2.2/1.2 线宽差是「墙 vs 地面」主信号。
  const edgeWidth = plan.collidable ? 2.2 : 1.2;
  strokePoly(g, [plan.topFace[3], plan.topFace[0], plan.topFace[1]], plan.accentLight, edgeWidth, 0.9, false);
  strokePoly(g, [plan.topFace[1], plan.topFace[2], plan.topFace[3]], metal.edgeDark, edgeWidth, 0.85, false);
  strokePoly(g, [plan.topFace[1], plan.topFace[0], plan.topFace[3]], accent, 1.1, 0.42, false);
}

/** 地面瓦片：严格对齐格心 (tile.x, tile.y) 的 2:1 倒角金属嵌板，无逐瓦片常驻补间。 */
export function planFloorTile(
  tile: Pick<TerrainTile, 'x' | 'y' | 'texture'>,
  accent: number,
): FloorTilePlan {
  const { halfW, halfH, chamferRatio, innerScale } = MAP_TERRAIN_STYLE.tile;
  const { x, y } = tile;
  const outer = chamferedDiamond(x, y, halfW, halfH, chamferRatio);
  const inner = scaleAround(outer, x, y, innerScale);
  const cross: Point2[][] = [
    [[x - halfW * 0.52, y - halfH * 0.05], [x - halfW * 0.1, y - halfH * 0.48], [x + halfW * 0.46, y - halfH * 0.02]],
    [[x - halfW * 0.36, y + halfH * 0.32], [x + halfW * 0.3, y - halfH * 0.28]],
  ];
  const bus: Point2[][] = [
    [[x - halfW * 0.56, y], [x - halfW * 0.14, y - halfH * 0.42], [x + halfW * 0.5, y - halfH * 0.02]],
    [[x - halfW * 0.46, y + halfH * 0.24], [x - halfW * 0.12, y - halfH * 0.1], [x + halfW * 0.4, y + halfH * 0.14]],
  ];
  return {
    x,
    y,
    variant: tile.texture === 'biome-tbc' ? 'bus' : 'cross',
    accent,
    outer,
    inner,
    traces: tile.texture === 'biome-tbc' ? bus : cross,
  };
}

export function paintFloorTile(g: GraphicsLike, plan: FloorTilePlan): void {
  const style = MAP_TERRAIN_STYLE.tile;
  const { metal } = MAP_TERRAIN_STYLE;
  fillPoly(g, plan.outer, mixHex(metal.inset, plan.accent, 0.08), style.outerAlpha);
  fillPoly(g, plan.inner, metal.inset, style.innerAlpha);
  strokePoly(g, plan.outer, plan.accent, 1.1, style.rimAlpha);
  for (const trace of plan.traces) strokePoly(g, trace, plan.accent, 1.2, style.traceAlpha, false);
  const [cx, cy] = plan.outer[1];
  fillPoly(g, [[cx - 2, cy], [cx, cy - 1.6], [cx + 2, cy], [cx, cy + 1.6]], plan.accent, style.traceAlpha + 0.12);
  // 受光侧两小段冷高光，交代金属倒角方向（左上光）。
  const [topLeft, topRight] = [plan.outer[0], plan.outer[1]];
  g.lineStyle(1.1, metal.coldLine, 0.22);
  g.lineBetween(topLeft[0] + 4, topLeft[1] - 1.2, topRight[0] - 6, topRight[1] - 1.2);
}

/** 群系底色淡染：压低实色菱形存在感，避免地面散落亮橙/亮绿方片。 */
export function paintTerrainTint(g: GraphicsLike, tint: TerrainTint): void {
  g.fillStyle(tint.color, tint.color === 0 ? tint.alpha : tint.alpha * MAP_TERRAIN_STYLE.tintAccentAlphaScale);
  g.beginPath();
  g.moveTo(tint.x, tint.y - tint.h / 2);
  g.lineTo(tint.x + tint.w / 2, tint.y);
  g.lineTo(tint.x, tint.y + tint.h / 2);
  g.lineTo(tint.x - tint.w / 2, tint.y);
  g.closePath();
  g.fillPath();
}

/** 兼容 Phaser.GameObjects.Graphics 类型标注的绘图入口（供场景调用处收窄类型）。 */
export type MapGraphics = Phaser.GameObjects.Graphics | GraphicsLike;

/** Canvas 2D 适配器：静态地形只在进房时烘一次，运行期零 Graphics 命令重放。 */
export function canvasGraphicsAdapter(ctx: CanvasRenderingContext2D): GraphicsLike {
  let fillAlpha = 1;
  let lineAlpha = 1;
  let lineWidth = 1;
  const hex = (c: number) => `#${(c >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`;
  return {
    fillStyle(color, alpha = 1) { ctx.fillStyle = hex(color); fillAlpha = alpha; },
    lineStyle(width, color, alpha = 1) { ctx.lineWidth = width; ctx.strokeStyle = hex(color); lineAlpha = alpha; },
    beginPath() { ctx.beginPath(); },
    moveTo(x, y) { ctx.moveTo(x, y); },
    lineTo(x, y) { ctx.lineTo(x, y); },
    closePath() { ctx.closePath(); },
    fillPath() { ctx.globalAlpha = fillAlpha; ctx.fill(); },
    strokePath() { ctx.globalAlpha = lineAlpha; ctx.lineWidth = lineWidth; ctx.stroke(); },
    lineBetween(x1, y1, x2, y2) {
      ctx.globalAlpha = lineAlpha;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    },
    fillEllipse(x, y, width, height) {
      ctx.globalAlpha = fillAlpha;
      ctx.beginPath();
      ctx.ellipse(x, y, width / 2, height / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    },
  };
}

export interface TerrainChunkPlan { x: number; y: number; width: number; height: number }

export function planTerrainChunks(worldW: number, worldH: number, chunkSize = MAP_TERRAIN_STYLE.bakeChunkPx): TerrainChunkPlan[] {
  const size = Math.max(64, Math.min(2048, chunkSize));
  const out: TerrainChunkPlan[] = [];
  for (let y = 0; y < worldH; y += size) {
    for (let x = 0; x < worldW; x += size) {
      out.push({ x, y, width: Math.min(size, worldW - x), height: Math.min(size, worldH - y) });
    }
  }
  return out;
}

function rectTouchesDiamond(cx: number, cy: number, hw: number, hh: number, rx: number, ry: number, rw: number, rh: number): boolean {
  // 矩形与菱形粗略重叠（取矩形四边中点及中心外扩）：保守不漏格。
  for (const px of [rx, rx + rw / 2, rx + rw]) {
    for (const py of [ry, ry + rh / 2, ry + rh]) {
      if (Math.abs(px - cx) / hw + Math.abs(py - cy) / hh <= 1.25) return true;
    }
  }
  return false;
}

/**
 * 把整个房间静态地形烘成若干 ≤1024px 的 CanvasTexture，再拼成少量静态 Image。
 * 避免 78k 条 Graphics commandBuffer 每帧 CPU 重新三角化，也避开 4096 纹理上限。
 */
export function bakeTerrainLayer(
  scene: Phaser.Scene,
  terrain: {
    tints: readonly TerrainTint[];
    tiles: readonly TerrainTile[];
    blocks: readonly TerrainBlock[];
  },
  worldW: number,
  worldH: number,
  diamond: { cx: number; cy: number; a: number; b: number },
  runSeed = 0,
): Phaser.GameObjects.Image[] {
  const images: Phaser.GameObjects.Image[] = [];
  const keys: string[] = [];
  const manager = scene.textures;
  const solidBlocks = terrain.blocks.filter((b) => b.collidable).sort((a, b) => a.y - b.y);
  const lowBlocks = terrain.blocks.filter((b) => !b.collidable);
  const prefix = `map-terrain-${runSeed}-${Math.round(diamond.cx)}-${Math.round(diamond.cy)}`;

  for (const [index, chunk] of planTerrainChunks(worldW, worldH).entries()) {
    if (!rectTouchesDiamond(diamond.cx, diamond.cy, diamond.a, diamond.b, chunk.x, chunk.y, chunk.width, chunk.height)) continue;
    const key = `${prefix}-${index}`;
    if (manager.exists(key)) manager.remove(key);
    const tex = manager.createCanvas(key, chunk.width, chunk.height);
    if (!tex) continue;
    const ctx = tex.getContext();
    const g = canvasGraphicsAdapter(ctx);
    ctx.save();
    ctx.clearRect(0, 0, chunk.width, chunk.height);
    ctx.translate(-chunk.x, -chunk.y);
    ctx.lineJoin = 'bevel';
    for (const t of terrain.tints) paintTerrainTint(g, t);
    for (const tile of terrain.tiles) paintFloorTile(g, planFloorTile(tile, terrainAccentForBiome(tile.biomeId)));
    for (const blk of lowBlocks) paintTerrainBlock(g, planTerrainBlock(blk));
    for (const blk of solidBlocks) paintTerrainBlock(g, planTerrainBlock(blk));
    ctx.restore();
    tex.refresh();
    keys.push(key);
    images.push(scene.add.image(chunk.x, chunk.y, key).setOrigin(0, 0).setDepth(-1.5));
  }

  scene.events.once('shutdown', () => {
    for (const key of keys) {
      if (manager.exists(key)) manager.remove(key);
    }
    keys.length = 0;
    images.length = 0;
  });
  return images;
}
