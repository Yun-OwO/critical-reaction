/**
 * 2:1 等距菱形晶格的**等价直线表示**。
 *
 * 背景（真机帧率诊断，见 `docs/升级实施记录/雾体积化与玩家纹理-15.md` §十四）：
 * 大堂地板原本为每个菱形各发一条路径
 * （`beginPath` → `moveTo` → `lineTo`×3 → `closePath` → `strokePath`），
 * `tileN = 30` 时是 **961 条独立路径 / 3844 条线段**，每帧都要重新三角化并提交。
 * 「显示列表里只有 1 个对象」掩盖了「每帧 3844 条线段」这件事——这正是
 * 「大厅没几个绘制对象、帧率却很低」的原因。
 *
 * 而 2:1 菱形的四条边**全部落在两组斜率 ±0.5 的直线上**（几何事实，由
 * `tests/lobbyLattice.test.ts` 用「重建原始 3844 条边」的方式逐条验证）：
 *
 *   - 每族各 `tileN + 2` 条直线；
 *   - 族 A（斜率 +0.5）与族 B（斜率 −0.5）都过 `(cx, cy + halfTileH·m)`，`m` 为奇数；
 *   - 每条直线的可见区间由菱形区域的边界决定，见下方 `u` / `span` 的推导。
 *
 * 于是整张网格可以用 **2·(tileN + 2) = 64** 条线段画完（tileN = 30），
 * 与逐菱形绘制**逐像素等价**（唯一差别：原来每条边被相邻两个菱形各画一次，
 * 于是等效不透明度为 `1-(1-a)²`；单次绘制时应把 `lineStyle` 的 alpha 调到 0.91
 * 才能与旧画面对齐）。
 */

/** 一条晶格线段的屏幕坐标（世界坐标即屏幕坐标，大堂相机只做平移与缩放）。 */
export interface LatticeSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * 把 2:1 等距菱形晶格展开成等价的两族直线段。
 *
 * @param cx 晶格原点（菱形中心的最小格点）的屏幕 x
 * @param cy 同上，屏幕 y
 * @param halfTileW 菱形半宽（2:1 中的 2）
 * @param halfTileH 菱形半高（2:1 中的 1，应为 halfTileW / 2）
 * @param tileN 每边的菱形数（原点两侧各 tileN / 2 个中心）
 */
export function isometricLatticeSegments(
  cx: number,
  cy: number,
  halfTileW: number,
  halfTileH: number,
  tileN: number
): LatticeSegment[] {
  const n = Math.max(1, Math.floor(tileN / 2));
  const odd = 2 * n + 1;              // 直线族条数 = odd + 1 = 2n + 2
  const span = odd * halfTileW;       // 每条直线沿 x 的跨度
  const out: LatticeSegment[] = [];

  for (let k = 0; k <= odd; k += 1) {
    const m = k * 2 - odd;            // m = -odd, -odd+2, …, +odd（全为奇数）
    const u = (m + odd) * halfTileH;  // 直线在 x = cx 处相对原点的水平偏移量
    const y0 = cy + m * halfTileH;    // 直线在 x = cx 处的 y

    // 族 A：斜率 +0.5，可见区间 X ∈ [-u, span - u]
    out.push({
      x1: cx - u,
      y1: y0 - u * 0.5,
      x2: cx + span - u,
      y2: y0 + (span - u) * 0.5
    });

    // 族 B：斜率 −0.5，可见区间 X ∈ [u - span, u]
    out.push({
      x1: cx + u - span,
      y1: y0 - (u - span) * 0.5,
      x2: cx + u,
      y2: y0 - u * 0.5
    });
  }

  return out;
}

/**
 * 参考实现：逐菱形展开四条边（旧写法等价物），仅用于测试对照。
 * 不要在产品代码里调用它——它正是被替换掉的那个 3844 线段版本。
 */
export function diamondEdgesReference(
  cx: number,
  cy: number,
  halfTileW: number,
  halfTileH: number,
  tileN: number
): LatticeSegment[] {
  const n = Math.max(1, Math.floor(tileN / 2));
  const out: LatticeSegment[] = [];
  for (let row = -n; row <= n; row += 1) {
    for (let col = -n; col <= n; col += 1) {
      const x = cx + (col - row) * halfTileW;
      const y = cy + (col + row) * halfTileH;
      const v = [
        { x, y: y - halfTileH },
        { x: x + halfTileW, y },
        { x, y: y + halfTileH },
        { x: x - halfTileW, y }
      ];
      for (let i = 0; i < 4; i += 1) {
        const a = v[i];
        const b = v[(i + 1) % 4];
        out.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      }
    }
  }
  return out;
}
