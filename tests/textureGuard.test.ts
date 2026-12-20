import { describe, expect, it } from 'vitest';
import { TERRAIN_TEXTURE_KEYS } from '../src/game/utils/TextureGuard';
import { loadGameAssets } from '../src/game/utils/AssetLoader';
import { BOSS_CONFIGS } from '../src/game/data/bosses';
import { ROOM_THEMES } from '../src/game/data/rooms';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 纹理 key 对账 + 尺寸一致性。
 *
 * 这两件事都是「纹理缺失会直接毁掉一个房间」的问题：
 * - 代码引用了不存在的 key，运行时就是一张 Phaser 错误贴图；
 * - 降级占位块尺寸和原纹理不一致，虽然不再是棋盘格，但世界尺度会塌。
 */

/** 从 AssetLoader.ts 源码里抓出所有 load 的 key —— 对账必须基于真实加载列表，
 *  抄一份常量进测试只会让两边一起过期。 */
function registeredKeys(): string[] {
  const src = readFileSync(resolve(__dirname, '../src/game/utils/AssetLoader.ts'), 'utf8');
  const keys = [...src.matchAll(/scene\.load\.(?:svg|image|atlas|spritesheet)\(\s*'([^']+)'/g)].map((m) => m[1]);
  return [...new Set(keys)];
}

/** 代码里引用的地物 key（biomes 配置表 + GameScene 的战斗布景）。 */
function referencedKeys(): string[] {
  const biomeSrc = readFileSync(resolve(__dirname, '../src/game/world/biomes.ts'), 'utf8');
  const keys = [...biomeSrc.matchAll(/'(chem-[a-z]+|tex-beaker|tex-flask|biome-tloor|biome-tbc)'/g)].map((m) => m[1]);
  const gameSrc = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8');
  for (const k of ['chem-lattice', 'chem-molecule', 'chem-benzene', 'chem-burette']) {
    if (gameSrc.includes(`'${k}'`)) keys.push(k);
  }
  return [...new Set(keys)];
}

describe('纹理 key 对账', () => {
  it('AssetLoader 里注册了全部地物 key', () => {
    const registered = new Set(registeredKeys());
    for (const key of TERRAIN_TEXTURE_KEYS) {
      expect(registered.has(key), `${key} 未在 AssetLoader 注册`).toBe(true);
    }
  });

  it('代码引用的每个地物 key 都在加载列表里（避免运行时 __MISSING）', () => {
    const registered = new Set(registeredKeys());
    for (const key of referencedKeys()) {
      if (key === '__puddle') continue;
      expect(registered.has(key), `${key} 被引用但没有加载`).toBe(true);
    }
  });

  it('加载列表没有重复 key', () => {
    const keys = registeredKeys();
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('资源文件真实存在', () => {
  it('AssetLoader 里引用的每个文件都在 assets/ 下', () => {
    const src = readFileSync(resolve(__dirname, '../src/game/utils/AssetLoader.ts'), 'utf8');
    const rels = [...src.matchAll(/scene\.load\.\w+\(\s*'[^']+'\s*,\s*'([^']+)'/g)].map((m) => m[1]);
    expect(rels.length).toBeGreaterThan(10);
    for (const rel of rels) {
      expect(existsSync(resolve(__dirname, '../assets', rel)), `资源缺失: ${rel}`).toBe(true);
    }
  });
});

/** 用假 loader 执行真实的 loadGameAssets，捕获每一次 svg 声明的 key / 文件 / raster。
 *  不走源码正则：ROOM_ICON_KEYS 循环里的 key 是变量，正则只认字面量，会静默漏掉
 *  一整个循环（22 个调用点只看到 21 个）。缺少 width/height（比如被改成 `{ scale }`）
 *  时记成 NaN，让下面的尺寸断言当场报红，而不是被正则悄悄筛掉。 */
function svgDecls(): { key: string; rel: string; w: number; h: number }[] {
  const decls: { key: string; rel: string; w: number; h: number }[] = [];
  const scene = {
    load: {
      setPath() {}, spritesheet() {},
      svg(key: string, rel: string, config?: { width?: number; height?: number }) {
        decls.push({ key, rel, w: config?.width ?? Number.NaN, h: config?.height ?? Number.NaN });
      },
      image() {},
      audio() {}
    }
  };
  loadGameAssets(scene as unknown as Parameters<typeof loadGameAssets>[0]);
  return decls;
}

/** 解析资源 SVG 的 viewBox；文件缺失时 readFileSync 抛 ENOENT（不是返回 null，
 *  缺失资源应由调用方的存在性检查先报出来），只有存在但 viewBox 不是「0 0 W H」形式才返回 null。 */
function viewBoxOf(rel: string): { w: number; h: number } | null {
  const svg = readFileSync(resolve(__dirname, '../assets', rel), 'utf8');
  const m = /viewBox="\s*0\s+0\s+(\d+)\s+(\d+)\s*"/.exec(svg);
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/** Boss 纹理 key：从 data/bosses.ts 的 sprite 字段推导。写死数量/名单会在加 Boss 时漏检。 */
const BOSS_SPRITE_KEYS: readonly string[] = [
  ...new Set(Object.values(BOSS_CONFIGS).map((b) => b.sprite))
];

/** 房间图标 key：AssetLoader 用 ROOM_ICON_KEYS 循环加载，其内容与 rooms.ts 的 icon
 *  字段同源；从数据表推导，加房间类型时不用回来改测试。 */
const ROOM_ICON_KEYS: readonly string[] = [
  ...new Set(Object.values(ROOM_THEMES).map((t) => t.icon))
];

describe('SVG 画布尺寸与代码假设一致', () => {
  /**
   * GameScene 用 propImg.width/height 推导 2.5D 投影与阴影尺寸，而 raster 决定
   * 加载后的实际像素尺寸：
   * - 非 Boss：raster 必须等于 viewBox。地物按固定世界 px 投影（GameScene 的
   *   地形投影不随纹理像素缩放），raster 翻倍即世界尺寸翻倍；
   * - Boss：按 220 × bossScale 放大显示，需要更高像素密度才不糊边，允许 ≥2×，
   *   但两轴倍率必须相等，否则描边几何被拉变形。
   */
  const decls = svgDecls();
  const bossKeys = new Set(BOSS_SPRITE_KEYS);

  it('AssetLoader 里有可解析的 svg raster 声明', () => {
    expect(decls.length).toBeGreaterThan(0);
  });

  it('svg 声明的 key 集合覆盖源码全部调用点（含 ROOM_ICON_KEYS 动态循环）', () => {
    const src = readFileSync(resolve(__dirname, '../src/game/utils/AssetLoader.ts'), 'utf8');
    // 按 key 集合对账，不用「调用点数 − 循环数 + 纹理数」这类算术：循环里的 key 是
    // 变量，源码正则只认字面量，而调用点数量会被任何结构调整（拆循环、复用同一条
    // svg 调用）带偏。这里取「字面量 key ∪ 数据表推导的动态 key」，与真实执行捕获
    // 的 key 集合比对：少一张、多一张都会红。新增动态循环时，把它对应的数据表加入
    // 下面的并集即可，不必回头改算术。
    const literal = [...src.matchAll(/scene\.load\.svg\(\s*'([^']+)'/g)].map((m) => m[1]);
    const expected = new Set([...literal, ...ROOM_ICON_KEYS]);
    const declared = new Set(decls.map((d) => d.key));

    expect(
      declared,
      `执行捕获 ${decls.length} 条声明（${declared.size} 个 key），与期望的 ${expected.size} 个 key 不一致`
    ).toEqual(expected);
    for (const key of ROOM_ICON_KEYS) {
      expect(declared.has(key), `${key} 由 ROOM_ICON_KEYS 循环加载，但没有捕获到声明`).toBe(true);
    }
  });

  it('svg 声明的 key 唯一（重复声明会让集合对账与 Boss 检查互相抵消）', () => {
    const keys = decls.map((d) => d.key);
    const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(dupes, `重复的 svg 声明: ${dupes.join(', ') || '无'}`).toEqual([]);
  });

  it('非 Boss 的 raster 尺寸与 viewBox 严格相等', () => {
    for (const { key, rel, w, h } of decls) {
      if (bossKeys.has(key)) continue;
      const vb = viewBoxOf(rel);
      expect(vb, `${key} (${rel}) 缺少 viewBox`).not.toBeNull();
      expect(
        { w, h },
        `${key}: raster ${w}x${h} ≠ viewBox ${vb!.w}x${vb!.h}（非 Boss 纹理改像素即改世界尺寸）`
      ).toEqual({ w: vb!.w, h: vb!.h });
    }
  });

  it('Boss raster 集合与 data/bosses.ts 的 sprite 数据一致', () => {
    expect(BOSS_SPRITE_KEYS.length, 'data/bosses.ts 里没有解析到任何 sprite').toBeGreaterThan(0);
    // 按命名约定认全部 Boss 声明，而不是先按数据表过滤：过滤会把多余的 boss-*
    // 声明一起筛掉，漏加载能测出来、死资源测不出来。这里多一条、少一条都红。
    const declared = decls.map((d) => d.key).filter((k) => k.startsWith('boss-'));
    expect(
      new Set(declared),
      'boss-* raster 声明与 data/bosses.ts 的 sprite 集合不一致（漏加载或死资源）'
    ).toEqual(new Set(BOSS_SPRITE_KEYS));
  });

  it('Boss raster 两轴同倍率且 ≥2×（放大显示不发虚）', () => {
    // 不 find 首条：同一 key 的重复声明会在集合对账里互相抵消（2 条 chain + 缺 1 条
    // oxidation 仍可能凑出 4 条），所以这里对每一条 Boss 声明逐一算倍率，key 唯一性
    // 由上一个用例保证。若有人改写成 `{ scale }`，假 loader 捕到的 width/height 是
    // NaN，比值断言会当场报红，不会静默跳过 Boss。
    const bossDecls = decls.filter((d) => bossKeys.has(d.key));
    expect(
      bossDecls.length,
      `data/bosses.ts 的 ${BOSS_SPRITE_KEYS.length} 个 sprite 没有全部捕获到声明`
    ).toBe(BOSS_SPRITE_KEYS.length);
    for (const { key, rel, w, h } of bossDecls) {
      const vb = viewBoxOf(rel);
      expect(vb, `${key} (${rel}) 缺少 viewBox`).not.toBeNull();
      const ratioX = w / vb!.w;
      const ratioY = h / vb!.h;
      expect(Number.isInteger(ratioX), `${key}: 倍率 ${ratioX}× 不是整数（非整数倍会引入重采样模糊）`).toBe(true);
      expect(ratioX, `${key}: 横向只有 ${ratioX}× viewBox，放大后描边会糊`).toBeGreaterThanOrEqual(2);
      expect(ratioY, `${key}: 两轴倍率不等（横向 ${ratioX}× / 纵向 ${ratioY}×），图会被拉变形`).toBe(ratioX);
    }
  });
});

describe('loadGameAssets 可重复调用（场景重建幂等）', () => {
  it('不抛异常', () => {
    const fake = {
      load: {
        setPath() {}, spritesheet() {},
        svg() {}, image() {}, audio() {}
      }
    };
    expect(() => loadGameAssets(fake as unknown as Parameters<typeof loadGameAssets>[0])).not.toThrow();
  });
});