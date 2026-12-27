import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  MAP_TERRAIN_STYLE,
  paintTerrainBlock,
  paintTerrainTint,
  planFloorTile,
  planTerrainBlock,
  terrainAccentForBiome,
  bakeTerrainLayer,
  planTerrainChunks,
  canvasGraphicsAdapter,
} from '../src/game/visual/MapStructures';
import { createTransferPortal, planTransferPortal } from '../src/game/visual/TransferPortal';

interface FillCall { color: number; alpha: number; points: number[][] }

function recordingGraphics() {
  const fills: FillCall[] = [];
  let color = 0, alpha = 1;
  let pts: number[][] = [];
  const g = {
    fillStyle(c: number, a = 1) { color = c; alpha = a; return this; },
    lineStyle() { return this; },
    beginPath() { pts = []; return this; },
    moveTo(x: number, y: number) { pts.push([x, y]); return this; },
    lineTo(x: number, y: number) { pts.push([x, y]); return this; },
    closePath() { return this; },
    fillPath() { fills.push({ color, alpha, points: pts.map((p) => [...p]) }); return this; },
    strokePath() { return this; },
    lineBetween() { return this; },
    fillEllipse() { return this; },
  };
  return { g, fills };
}

function fakeDisplayObject(extra: Record<string, unknown> = {}) {
  const obj: Record<string, any> = {
    x: 0, y: 0, alpha: 1, depth: 0, scaleX: 1, scaleY: 1, angle: 0, visible: true,
    fillColor: 0, ...extra,
    setBlendMode() { return this; },
    setDepth(d: number) { this.depth = d; return this; },
    setAlpha(a: number) { this.alpha = a; return this; },
    setAngle(a: number) { this.angle = a; return this; },
    setOrigin() { return this; },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setShadow() { return this; },
    setScale(s: number) { this.scaleX = s; this.scaleY = s; return this; },
    setFillStyle(c: number) { this.fillColor = c; return this; },
    setTint(c: number) { this.tint = c; return this; },
    setVisible(v: boolean) { this.visible = v; return this; },
    setText(t: string) { this.text = t; return this; },
    once() { return this; },
    fillStyle() { return this; },
    lineStyle() { return this; },
    beginPath() { return this; },
    moveTo() { return this; },
    lineTo() { return this; },
    closePath() { return this; },
    clear() { return this; },
    fillPath() { return this; },
    strokePath() { return this; },
    lineBetween() { return this; },
    fillRect() { return this; },
  };
  return obj;
}

function fakeScene() {
  const created: ReturnType<typeof fakeDisplayObject>[] = [];
  const push = (o: ReturnType<typeof fakeDisplayObject>) => { created.push(o); return o; };
  const scene = {
    scale: { width: 1920, height: 1080 },
    cameras: { main: { zoom: 1 } },
    add: {
      ellipse: (x: number, y: number) => push(fakeDisplayObject({ x, y })),
      circle: (x: number, y: number) => push(fakeDisplayObject({ x, y })),
      rectangle: (x: number, y: number) => push(fakeDisplayObject({ x, y, setDisplaySize() { return this; } })),
      graphics: () => push(fakeDisplayObject({ type: 'Graphics' })),
      text: (x: number, y: number, text: string) => push(fakeDisplayObject({ x, y, text })),
    },
  };
  return { scene: scene as unknown as Phaser.Scene, created, push };
}

describe('地图立体物件：赛博工业几何规划', () => {
  const cyanBlock = { x: 500, y: 300, w: 96, h: 48, height: 48, top: 0x67e8f9, rim: 0x67e8f9, collidable: true };
  const orangeBlock = { x: 700, y: 420, w: 96, h: 48, height: 34, top: 0xff8a4c, rim: 0xff8a4c, collidable: true };

  it('立方体使用暗色金属体块 + 青/橙 accent 棱线，不再整块高饱和填色', () => {
    const cyan = planTerrainBlock(cyanBlock);
    const orange = planTerrainBlock(orangeBlock);
    const channelSum = (c: number) => ((c >> 16) & 0xff) + ((c >> 8) & 0xff) + (c & 0xff);
    expect(channelSum(cyan.body.top)).toBeLessThan(channelSum(cyan.accent) * 0.42);
    expect(channelSum(cyan.body.left)).toBeLessThan(channelSum(cyan.body.top));
    expect(channelSum(orange.body.top)).toBeLessThan(channelSum(orange.accent) * 0.42);
    expect(cyan.accent).toBe(0x67e8f9);
    expect(orange.accent).toBe(0xff8a4c);
    expect(cyan.accentLight).not.toBe(orange.accentLight);

    const { g, fills } = recordingGraphics();
    paintTerrainBlock(g, cyan);
    // 没有任何面用原 accent 高饱和实填
    expect(fills.some((f) => f.color === cyan.accent && f.alpha >= 0.99)).toBe(false);
    // 侧立面数量 = 左、右两块（底面接地区分开），几何与 plan 一致
    expect(fills.some((f) => JSON.stringify(f.points) === JSON.stringify(cyan.leftFace))).toBe(true);
    expect(fills.some((f) => JSON.stringify(f.points) === JSON.stringify(cyan.rightFace))).toBe(true);
  });

  it('高度 >=20 但 collidable=false 的块也只画贴地嵌板，不生成穿模假墙', () => {
    const exempt = { ...cyanBlock, collidable: false };
    const plan = planTerrainBlock(exempt);
    expect(plan.lift).toBe(0);
    expect(plan.leftFace).toEqual([]);
    expect(plan.rightFace).toEqual([]);
    const { g, fills } = recordingGraphics();
    paintTerrainBlock(g, plan);
    // 所有填充多边形最大纵向跨度不超过格高 h（没有竖直立面）
    for (const f of fills) {
      const ys = f.points.map((p) => p[1]);
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(exempt.h);
    }
  });

  it('地面瓦片严格对齐 2:1 格心且保持对称，青/橙群系色与瓦片变体可读', () => {
    const tile = { x: 1234, y: 567, texture: 'biome-tbc' };
    const plan = planFloorTile(tile, terrainAccentForBiome('catalytic'));
    expect(plan.variant).toBe('bus');
    expect(plan.accent).toBe(0xff8a4c);
    expect(plan.outer).toHaveLength(8);
    const xs = plan.outer.map((p) => p[0]);
    const ys = plan.outer.map((p) => p[1]);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(2 * tile.x, 6);
    expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(2 * tile.y, 6);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    expect(w / h).toBeCloseTo(2, 6);
    expect(MAP_TERRAIN_STYLE.tintAccentAlphaScale).toBeLessThan(0.5);
  });

  it('传送门几何采用切角立柱 + 平直过梁（非全宽大屋顶）', () => {
    const g = planTransferPortal(2400, 340, 132, 234);
    expect(g.postBotY).toBeGreaterThan(g.postTopY);
    expect(g.archTopY).toBeLessThan(g.postTopY);
    expect(g.throatTop).toBeLessThan(g.throatBottom);
    expect(g.innerHalfW).toBeGreaterThan(30);
    expect(g.crestY).toBeLessThan(g.archTopY); // 徽章嵌在门楣上方正中
    expect(g.headerHalfW).toBeLessThan(g.span); // 过梁不超出外跨形成屋檐
  });

  it('createTransferPortal 保持 StationView 非阻挡与换房清理契约，支持近距标签与深度带', () => {
    const { scene, created, push } = fakeScene();
    const tracks: string[] = [];
    const animate = {
      breathe: vi.fn(() => ({ stop() {} })),
      interpolate: vi.fn((_target: object, t: Record<string, readonly number[]>) => {
        tracks.push(...Object.keys(t));
        return { stop() {} };
      }),
    };
    const customIcon = vi.fn((_s: Phaser.Scene, ix: number, iy: number, size: number) =>
      push(fakeDisplayObject({ x: ix, y: iy, displaySize: size })) as unknown as Phaser.GameObjects.GameObject);
    const portal = createTransferPortal(scene, {
      x: 2400, y: 340, title: '战斗房', color: 0x67e8f9, width: 132, height: 234,
      blocking: false, customIcon,
    }, animate);

    expect(portal.obstacle).toBeNull();
    expect(portal.objects.length).toBeGreaterThan(10);
    for (const o of portal.objects) expect(created).toContain(o);
    expect(customIcon).toHaveBeenCalledTimes(1);

    const labelAlpha = () => (portal.label as unknown as { alpha: number }).alpha;
    expect(labelAlpha()).toBe(0);
    const iconScale0 = (portal.icon as unknown as { scaleX: number }).scaleX;
    portal.setNear(true);
    expect(labelAlpha()).toBe(1);
    expect((portal.icon as unknown as { scaleX: number }).scaleX).toBeCloseTo(iconScale0 * 1.05, 5);
    portal.setNear(false);
    expect(labelAlpha()).toBe(0);

    portal.setDepthBand(true);
    for (const o of portal.objects) {
      const d = (o as unknown as { depth: number }).depth;
      expect(d).toBeGreaterThanOrEqual(101);
      expect(d).toBeLessThan(101.8);
    }
    portal.setDepthBand(false);
    for (const o of portal.objects) {
      expect((o as unknown as { depth: number }).depth).toBeLessThan(99);
    }

    portal.setGhosted(true);
    expect(portal.view).toBeDefined();
    portal.setUsed(true);
    expect(phaseHidden(portal)).toBe(true);
    // 门物件全部登记在 objects 里，可由 roomProps/tearDownRoomEntities 统一 destroy
    expect(tracks).toEqual(expect.arrayContaining(['y', 'angle']));
  });
});

function phaseHidden(portal: { objects: Phaser.GameObjects.GameObject[] }): boolean {
  // objects 中包含 phaseRing（第 6 个 ADD Graphics，位于 glow 之后）与 scanGfx：二者在 setUsed 后隐藏
  const graphics = portal.objects.filter((o) => o.type === 'Graphics');
  return graphics.some((g) => !(g as unknown as { visible: boolean }).visible);
}


describe('静态地形 CanvasTexture 分块烘焙', () => {
  it('planTerrainChunks 完整覆盖世界且单片不超过纹理安全上限', () => {
    const chunks = planTerrainChunks(4800, 2400, MAP_TERRAIN_STYLE.bakeChunkPx);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.width).toBeLessThanOrEqual(1024);
      expect(c.height).toBeLessThanOrEqual(1024);
      expect(c.x + c.width).toBeLessThanOrEqual(4800);
      expect(c.y + c.height).toBeLessThanOrEqual(2400);
    }
    expect(chunks[0]).toMatchObject({ x: 0, y: 0 });
    const last = chunks[chunks.length - 1];
    expect(last.x + last.width).toBe(4800);
    expect(last.y + last.height).toBe(2400);
  });

  it('canvasGraphicsAdapter 把颜色/透明度/线宽翻译到 Canvas 2D', () => {
    const calls: string[] = [];
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
      beginPath: () => calls.push('begin'),
      moveTo: (x: number, y: number) => calls.push(`m:${x},${y}`),
      lineTo: (x: number, y: number) => calls.push(`l:${x},${y}`),
      closePath: () => calls.push('close'),
      fill: () => calls.push(`fill`), stroke: () => calls.push(`stroke`),
      ellipse: (x: number, y: number) => calls.push(`ellipse:${x},${y}`),
    } as unknown as CanvasRenderingContext2D;
    const g = canvasGraphicsAdapter(ctx);
    g.fillStyle(0x123456, 0.5);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(10, 5); g.closePath(); g.fillPath();
    expect(ctx.fillStyle).toBe('#123456');
    expect(ctx.globalAlpha).toBe(0.5);
    g.lineStyle(2, 0xff8a4c, 0.75);
    g.lineBetween(0, 0, 4, 4);
    expect(ctx.strokeStyle).toBe('#ff8a4c');
    expect(ctx.globalAlpha).toBe(0.75);
    expect(calls).toContain('close');
    expect(calls).toContain('stroke');
  });

  it('bakeTerrainLayer 只生成有限静态 Image 并在 shutdown 清理纹理', () => {
    const removed: string[] = [];
    const created: string[] = [];
    const images: Array<{ x: number; y: number }> = [];
    let shutdownCb: (() => void) | null = null;
    const manager = {
      exists: (k: string) => created.includes(k) && !removed.includes(k),
      remove: (k: string) => removed.push(k),
      createCanvas: (key: string, w: number, h: number) => {
        created.push(key);
        const noop = () => {};
        const ctx = {
          fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, lineJoin: '',
          beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
          ellipse: noop, save: noop, restore: noop, clearRect: noop, translate: noop,
        };
        return { getContext: () => ctx, refresh: noop };
      },
    };
    const scene = {
      textures: manager,
      add: { image: (x: number, y: number) => { images.push({ x, y }); return { setOrigin() { return this; }, setDepth() { return this; } }; } },
      events: { once: (ev: string, cb: () => void) => { if (ev === 'shutdown') shutdownCb = cb; } },
    };
    const out = bakeTerrainLayer(scene as never, { tints: [], tiles: [], blocks: [] }, 4800, 2400, { cx: 2400, cy: 1200, a: 2400, b: 1200 }, 42);
    expect(created.length).toBeGreaterThanOrEqual(4);
    expect(created.length).toBeLessThanOrEqual(15);
    expect(out).toHaveLength(created.length);
    expect(images.every(i => i.x >= 0 && i.y >= 0)).toBe(true);
    shutdownCb!();
    expect(removed).toEqual(created);
  });
});
