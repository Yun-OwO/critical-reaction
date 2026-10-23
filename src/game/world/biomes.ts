/**
 * 程序化地图生成：柏林噪声驱动的群系 / 地形 / 地物（借鉴哈迪斯的群系观）。
 *
 * 三层噪声叠加（全部种子化，同种子同地图）：
 *  - 低频 (0.09)：群系分区——固定 5 种化学群系成片分布（结晶带/腐蚀沼/催化热土/惰性灰域/溶剂海）
 *  - 中频 (0.35)：地形变化——亮块高地与暗色洼地，给地面「高低差」的视觉语言
 *  - 高频 (0.3)：地物散布——每个群系按各自密度撒装饰（纹理/液洼）
 *
 * 纯函数模块：不依赖 Phaser，输出渲染指令由 GameScene 消费（一次性绘制，无每帧成本）。
 */

/** mulberry32 种子随机（与战斗 sim 同款算法族，确定性有保证）。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 经典 Perlin 2D：种子置换表 + 梯度插值，输出约 [-1, 1]。 */
export class Perlin2D {
  private readonly perm: Uint8Array;

  public constructor(seed: number) {
    const rng = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) p[i] = i;
    for (let i = 255; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i += 1) this.perm[i] = p[i & 255];
  }

  private static fade(t: number): number {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  private static grad(hash: number, x: number, y: number): number {
    switch (hash & 7) {
      case 0: return x + y;
      case 1: return -x + y;
      case 2: return x - y;
      case 3: return -x - y;
      case 4: return x;
      case 5: return -x;
      case 6: return y;
      default: return -y;
    }
  }

  public noise(x: number, y: number): number {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = Perlin2D.fade(xf);
    const v = Perlin2D.fade(yf);
    const p = this.perm;
    const aa = p[p[xi] + yi];
    const ab = p[p[xi] + yi + 1];
    const ba = p[p[xi + 1] + yi];
    const bb = p[p[xi + 1] + yi + 1];
    const x1 = Perlin2D.grad(aa, xf, yf) * (1 - u) + Perlin2D.grad(ba, xf - 1, yf) * u;
    const x2 = Perlin2D.grad(ab, xf, yf - 1) * (1 - u) + Perlin2D.grad(bb, xf - 1, yf - 1) * u;
    return x1 * (1 - v) + x2 * v; // 约 [-1, 1]
  }
}

export interface Biome {
  id: string;
  name: string;
  /** 群系底色淡染 */
  tint: number;
  tintAlpha: number;
  /** 地形亮块（高地）强调色 */
  accent: number;
  /** 液洼颜色（null = 无液洼群系） */
  puddleColor: number | null;
  /** 装饰纹理（化学主题描边几何地物键） */
  decorKeys: string[];
  /** 装饰密度 0-1 */
  density: number;
  /**
   * 群系专属地形种类（v0.2.3）：每种地形是一块「预烘焙纹理瓦片 + 2.5D 投影」的实物，
   * 从本群系的地形池中按中频噪声二选一/三选一——同一群系内观感统一、群系之间差异鲜明。
   */
  terrainTiles: string[];
  /** 群系专属地物（大型实物：仪器残骸/晶簇/管线等，带 2.5D 倾斜投影） */
  propTiles: string[];
  /** 地形瓦片占网格的比例（1 = 完全替换网格底色，<1 时与底色混合） */
  terrainCoverage: number;
}

/**
 * 固定 5 种化学群系（组合由噪声决定，种类不随机——保证视觉语言可控）。
 * 地形/地物映射（v0.2.3）：
 *  - terrainTiles：群系专属地面瓦片（iso 菱形 2:1 投影，tloor 为中性石板，tbc 为群系色地表）
 *  - propTiles：   群系专属大型地物（斜投影 + 深度排序，Y 越大越靠前；chemic 玻璃器皿 + 化学几何地物）
 *  - decorKeys：   小型点缀（化学主题描边几何地物：晶格 / 分子球棍 / 苯环 / 滴定管 / 高分子链）
 */
export const BIOMES: readonly Biome[] = [
  {
    id: 'crystalline', name: '结晶带', tint: 0x1b3a5c, tintAlpha: 0.30, accent: 0x67e8f9, puddleColor: null,
    decorKeys: ['chem-lattice', 'chem-molecule'], density: 0.5,
    terrainTiles: ['biome-tloor', 'biome-tbc'], propTiles: ['tex-flask', 'chem-lattice'], terrainCoverage: 0.55
  },
  {
    id: 'corrosive', name: '腐蚀沼', tint: 0x14361f, tintAlpha: 0.32, accent: 0x5cffb1, puddleColor: 0x5cffb1,
    decorKeys: ['chem-molecule', 'chem-benzene'], density: 0.6,
    terrainTiles: ['biome-tloor'], propTiles: ['tex-beaker', 'chem-molecule'], terrainCoverage: 0.45
  },
  {
    id: 'catalytic', name: '催化热土', tint: 0x3a1e10, tintAlpha: 0.34, accent: 0xff8a4c, puddleColor: 0xff8a4c,
    decorKeys: ['chem-benzene', 'chem-lattice'], density: 0.45,
    terrainTiles: ['biome-tbc', 'biome-tloor'], propTiles: ['tex-beaker', 'chem-polymer'], terrainCoverage: 0.6
  },
  {
    id: 'inert', name: '惰性灰域', tint: 0x1c2126, tintAlpha: 0.28, accent: 0x64748b, puddleColor: null,
    decorKeys: ['chem-lattice', 'chem-polymer'], density: 0.3,
    terrainTiles: ['biome-tloor'], propTiles: ['chem-lattice'], terrainCoverage: 0.35
  },
  {
    id: 'solvent', name: '溶剂海', tint: 0x122a4a, tintAlpha: 0.30, accent: 0x38bdf8, puddleColor: 0x38bdf8,
    decorKeys: ['chem-burette', 'chem-benzene'], density: 0.55,
    terrainTiles: ['biome-tbc'], propTiles: ['tex-flask', 'chem-burette'], terrainCoverage: 0.5
  }
];

export interface TerrainTint {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

/** 等距棱柱（v0.2.3 体积化地形）：顶面菱形 + 挤出厚度，左右侧面分色。 */
export interface TerrainBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 顶面色（群系 accent） */
  top: number;
  /** 挤出厚度 px（12/20/28 三档） */
  height: number;
  /** 液洼/描边强调色（棱柱边缘线用） */
  rim: number;
  /** 所属群系 */
  biomeId: string;
  /** 是否有碰撞体积（仅较高棱柱；矮棱柱是可走上的浅台） */
  collidable: boolean;
}

/** 群系大型地物（v0.2.3）：多棱柱组合体，占 1-2 格，带深度排序。 */
export interface TerrainProp {
  x: number;
  y: number;
  texture: string;
  /** 投影高度偏移：origin(0.5,1) 后本体上浮，产生"立在地上"的感觉 */
  lift: number;
  biomeId: string;
}

export interface TerrainDecoration {
  x: number;
  y: number;
  texture: string;
  puddle: boolean;
  puddleColor: number;
  biomeId: string;
}

/** 地形瓦片（v0.2.3）：群系专属地面实物，iso 菱形排布。 */
export interface TerrainTile {
  x: number;
  y: number;
  texture: string;
  /** 每块瓦片的随机小角度（±6°），打破平铺感 */
  rot: number;
  biomeId: string;
}

export interface TerrainGeneration {
  /** 每格群系 id（调试/单测用） */
  biomeGrid: string[][];
  /** 群系/地形染色块（一次性 Graphics 绘制） */
  tints: TerrainTint[];
  /** 地物（纹理装饰 + 液洼） */
  decorations: TerrainDecoration[];
  /** 群系专属地形瓦片（2.5D 实物） */
  tiles: TerrainTile[];
  /** 体积化棱柱地形（高地格，顶面+厚度） */
  blocks: TerrainBlock[];
  /** 群系大型地物（棱柱组合体，深度排序渲染） */
  props: TerrainProp[];
  /** 出现过的群系（单测断言分布） */
  biomesPresent: string[];
}

export interface TerrainOptions {
  biomeScale?: number;
  terrainScale?: number;
  decorScale?: number;
  cellW?: number;
  cellH?: number;
  maxDecorations?: number;
  /** 地形瓦片数量上限（防千级 Image 对象拖累移动端） */
  maxTiles?: number;
}

const DEFAULTS: Required<TerrainOptions> = {
  biomeScale: 0.09,
  terrainScale: 0.35,
  decorScale: 0.3,
  cellW: 96,
  cellH: 48,
  maxDecorations: 34,
  maxTiles: 420
};

/**
 * 生成整张地图的群系/地形/地物。
 * 约束：地物落在菱形可行区内（isometric 菱形边界 margin 0.94）、避开中心出生区。
 */
export function generateTerrain(
  seed: number,
  worldW: number,
  worldH: number,
  diamondA: number,
  diamondB: number,
  diamondCx: number,
  diamondCy: number,
  options: TerrainOptions = {}
): TerrainGeneration {
  const opt = { ...DEFAULTS, ...options };
  const biomeNoise = new Perlin2D(seed);
  const terrainNoise = new Perlin2D(seed + 7919);
  const decorNoise = new Perlin2D(seed + 104729);
  const rng = mulberry32(seed + 999331);

  const cols = Math.floor(worldW / opt.cellW);
  const rows = Math.floor(worldH / opt.cellH);
  const biomeGrid: string[][] = [];
  const tints: TerrainTint[] = [];
  const decorations: TerrainDecoration[] = [];
  const tiles: TerrainTile[] = [];
  const blocks: TerrainBlock[] = [];
  const props: TerrainProp[] = [];
  /** 已放置碰撞棱柱的格子（切比雪夫间距 ≥2 保证通行缝隙，不产生死路） */
  const occupiedCells = new Set<string>();
  const biomesPresent = new Set<string>();

  for (let row = 0; row < rows; row += 1) {
    biomeGrid[row] = [];
    for (let col = 0; col < cols; col += 1) {
      const cx = col * opt.cellW + opt.cellW / 2;
      const cy = row * opt.cellH + opt.cellH / 2;

      // 群系：低频噪声分 5 档（成片分布）
      const bn = biomeNoise.noise(col * opt.biomeScale, row * opt.biomeScale);
      const band = Math.min(4, Math.max(0, Math.floor(((bn + 1) / 2) * 5)));
      const biome = BIOMES[band];
      biomeGrid[row][col] = biome.id;
      biomesPresent.add(biome.id);

      const inDiamond = Math.abs(cx - diamondCx) / diamondA + Math.abs(cy - diamondCy) / diamondB <= 0.94;
      if (!inDiamond) continue;

      // 地形：中频噪声 → 高地亮块 / 洼地暗块
      const tn = terrainNoise.noise(col * opt.terrainScale, row * opt.terrainScale);
      if (tn > 0.42) {
        tints.push({ x: cx, y: cy, w: opt.cellW, h: opt.cellH, color: biome.accent, alpha: 0.2 });
      } else if (tn < -0.48) {
        tints.push({ x: cx, y: cy, w: opt.cellW, h: opt.cellH, color: 0x000000, alpha: 0.16 });
      }

      // 体积化地形（v0.2.3）：高地格生成等距棱柱数据——顶面 + 左/右侧面 + 挤出厚度。
      // 高度按噪声分档（12/20/28px），群系色板三阶：顶面亮、左面中、右面暗。
      // 碰撞与死路防护：
      //  - 仅高度 ≥20 的棱柱有碰撞体积（12px 是可走上的浅台）
      //  - 中央走廊 |dx|<320 禁用（门/宝箱/祝福/水池/撤离点全在 x≈中心 的走廊上）
      //  - 碰撞棱柱之间切比雪夫间距 ≥2 格（保证通行缝隙，不产生死路）
      //  - 外圈 margin ≤0.84 禁用（边界保持畅通可绕行）
      if (tn > 0.42) {
        // 高度档（v0.2.4，用户 m03170「房间看起来太扁，改成垂直的正常样式」）：
        // 原来是 12/20/28，在 96×48 的菱形足迹上抬升 28px 只够看出「有一点点厚」，
        // 整片读作平铺的贴图而不是立起来的墙。现在把两档实体块加高到 34/48：
        // 侧壁面积大约翻倍，块与块之间的前后遮挡才建立得起来，房间才有「竖起来」的体量。
        // 12px 的走台保持不动——它是「能直接走上去」的信号，不该挤出侧壁。
        const h = tn > 0.7 ? 48 : tn > 0.55 ? 34 : 12;
        const collidable = h >= 20
          && Math.abs(cx - diamondCx) >= 320
          && Math.abs(cy - diamondCy) / diamondB <= 0.84;
        const spaced = !collidable || (() => {
          for (let dr = -2; dr <= 2; dr += 1) {
            for (let dc = -2; dc <= 2; dc += 1) {
              if (occupiedCells.has(`${row + dr}:${col + dc}`)) return false;
            }
          }
          return true;
        })();
        if (collidable && spaced) occupiedCells.add(`${row}:${col}`);
        // 三阶色板由 accent 派生：顶面原色、左面 ×0.78、右面 ×0.55
        blocks.push({
          x: cx, y: cy, w: opt.cellW, h: opt.cellH,
          top: biome.accent, height: h,
          rim: biome.puddleColor ?? biome.accent,
          biomeId: biome.id,
          collidable: collidable && spaced
        });
      }

      // 群系底色淡染：每 2×2 格画一次（成片、控制图形数量）
      if (col % 2 === 0 && row % 2 === 0) {
        tints.push({ x: cx + opt.cellW / 2, y: cy + opt.cellH / 2, w: opt.cellW * 2, h: opt.cellH * 2, color: biome.tint, alpha: biome.tintAlpha });
      }

      // 群系专属地形瓦片（v0.2.3）：按群系的地形池 + coverage 概率铺实物瓦片，
      // 出生区不铺（保持起手画面干净）；数量上限防千级 Image 对象拖累移动端
      if (tiles.length < opt.maxTiles && rng() < biome.terrainCoverage
          && Math.abs(cx - diamondCx) / diamondA + Math.abs(cy - diamondCy) / diamondB <= 0.9
          && !(Math.abs(cx - diamondCx) < 300 && Math.abs(cy - diamondCy) < 180)) {
        const texIdx = Math.floor(rng() * biome.terrainTiles.length) % biome.terrainTiles.length;
        tiles.push({ x: cx, y: cy, texture: biome.terrainTiles[texIdx], rot: (rng() - 0.5) * 0.21, biomeId: biome.id });
      }

      // 群系大型地物（v0.2.3）：低频噪声控制点位，中频噪声决定是否生成——
      // 一张大图上 props 稀疏而醒目（trap 设备残骸/棱柱组合体的纹理底座）
      if (props.length < 14) {
        const pn = biomeNoise.noise(col * opt.biomeScale * 2.5 + 31.7, row * opt.biomeScale * 2.5 - 17.3);
        if (pn > 0.55 && rng() < 0.35) {
          const px = cx + (rng() - 0.5) * opt.cellW * 0.5;
          const py = cy + (rng() - 0.5) * opt.cellH * 0.5;
          if (!(Math.abs(px - diamondCx) < 320 && Math.abs(py - diamondCy) < 200)) {
            const pIdx = Math.floor(rng() * biome.propTiles.length) % biome.propTiles.length;
            props.push({ x: px, y: py, texture: biome.propTiles[pIdx], lift: 6 + rng() * 10, biomeId: biome.id });
          }
        }
      }

      // 地物：高频噪声 + 群系密度（液洼或纹理装饰）
      if (decorations.length < opt.maxDecorations) {
        const dn = decorNoise.noise(col * opt.decorScale, row * opt.decorScale);
        if (dn > 0.52 - biome.density * 0.25 && rng() < biome.density) {
          const px = cx + (rng() - 0.5) * opt.cellW * 0.6;
          const py = cy + (rng() - 0.5) * opt.cellH * 0.6;
          if (Math.abs(px - diamondCx) < 260 && Math.abs(py - diamondCy) < 160) continue; // 出生区
          if (biome.puddleColor !== null && rng() < 0.4) {
            decorations.push({ x: px, y: py, texture: '__puddle', puddle: true, puddleColor: biome.puddleColor, biomeId: biome.id });
          } else {
            const texIdx = Math.floor(rng() * biome.decorKeys.length) % biome.decorKeys.length;
            decorations.push({ x: px, y: py, texture: biome.decorKeys[texIdx], puddle: false, puddleColor: 0, biomeId: biome.id });
          }
        }
      }
    }
  }

  return { biomeGrid, tints, decorations, tiles, blocks, props, biomesPresent: Array.from(biomesPresent) };
}
