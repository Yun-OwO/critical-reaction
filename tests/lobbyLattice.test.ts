import { describe, expect, it } from 'vitest';
import { diamondEdgesReference, isometricLatticeSegments } from '../src/game/world/lattice';

/**
 * 回归锁：大堂地板网格从「961 个菱形各自 strokePath」重写为
 * 「两族斜率 ±0.5 的直线」之后，**必须逐条覆盖原来的每一条边**。
 *
 * 这是纯几何等价性证明，不依赖渲染器：把旧写法重建出的 3844 条边，
 * 逐条验证其两个端点都落在新写法的某条直线上，且新直线的跨度与原边的
 * 极值一致（既不缺线，也不多伸出去）。
 */

const CX = 1200;
const CY = 600;
const HW = 48;
const HH = 24;

/** 点到直线的有向距离（直线由两点给出），并判断是否落在直线上。 */
function onLine(px: number, py: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const cross = (px - x1) * dy - (py - y1) * dx;
  const len = Math.hypot(dx, dy);
  return Math.abs(cross) / len < 1e-6;
}

/** 点在线段上的投影参数（0..1 之内表示在线段范围内）。 */
function projection(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  return ((px - x1) * dx + (py - y1) * dy) / len2;
}

describe('大堂地板晶格：直线表示与逐菱形绘制逐条等价', () => {
  for (const tileN of [6, 10, 30]) {
    it(`tileN=${tileN}：新写法的直线覆盖旧写法的每一条边`, () => {
      const lines = isometricLatticeSegments(CX, CY, HW, HH, tileN);
      const edges = diamondEdgesReference(CX, CY, HW, HH, tileN);

      // 线段数量级：旧 = 4·(tileN+1)²，新 = 2·(tileN+2)
      expect(edges.length).toBe(4 * (tileN + 1) ** 2);
      expect(lines.length).toBe(2 * (tileN + 2));

      // 每条旧边的两个端点都必须落在某条新直线上，且落在其线段范围内
      let matched = 0;
      for (const e of edges) {
        const hit = lines.some((l) => {
          if (!onLine(e.x1, e.y1, l.x1, l.y1, l.x2, l.y2)) return false;
          const tA = projection(e.x1, e.y1, l.x1, l.y1, l.x2, l.y2);
          const tB = projection(e.x2, e.y2, l.x1, l.y1, l.x2, l.y2);
          return tA >= -1e-9 && tA <= 1 + 1e-9 && tB >= -1e-9 && tB <= 1 + 1e-9;
        });
        if (hit) matched += 1;
      }
      expect(matched).toBe(edges.length);
    });

    it(`tileN=${tileN}：新直线不向旧网格之外延伸`, () => {
      const lines = isometricLatticeSegments(CX, CY, HW, HH, tileN);
      const edges = diamondEdgesReference(CX, CY, HW, HH, tileN);

      // 对每条新直线，收集落在它上面的所有旧边端点，确认其 x 跨度与新直线一致
      for (const l of lines) {
        const onIt = [];
        for (const e of edges) {
          if (onLine(e.x1, e.y1, l.x1, l.y1, l.x2, l.y2)) onIt.push({ x: e.x1, y: e.y1 });
          if (onLine(e.x2, e.y2, l.x1, l.y1, l.x2, l.y2)) onIt.push({ x: e.x2, y: e.y2 });
        }
        expect(onIt.length).toBeGreaterThan(0);
        const minX = Math.min(...onIt.map((p) => p.x));
        const maxX = Math.max(...onIt.map((p) => p.x));
        expect(Math.min(l.x1, l.x2)).toBeCloseTo(minX, 6);
        expect(Math.max(l.x1, l.x2)).toBeCloseTo(maxX, 6);
      }
    });
  }

  it('两族直线的斜率恰为 ±0.5，且都在 x = cx 处经过 cy + halfTileH·奇数', () => {
    const lines = isometricLatticeSegments(CX, CY, HW, HH, 30);
    const slopes = new Set<string>();
    for (const l of lines) {
      const slope = (l.y2 - l.y1) / (l.x2 - l.x1);
      slopes.add(slope.toFixed(3));
      const atCx = l.y1 + slope * (CX - l.x1);
      const m = (atCx - CY) / HH;
      expect(Number.isInteger(m)).toBe(true);
      expect(Math.abs(m % 2)).toBe(1);
    }
    expect([...slopes].sort()).toEqual(['-0.500', '0.500']);
  });

  it('直线数量是旧写法路径数的 ~1/15（tileN=30：961 → 64）', () => {
    const lines = isometricLatticeSegments(CX, CY, HW, HH, 30);
    const diamonds = (30 / 2) * 2 + 1;
    expect(diamonds * diamonds).toBe(961);
    expect(lines.length).toBe(64);
  });
});
