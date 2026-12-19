import { describe, expect, it } from 'vitest';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { allSfxFiles } from '../src/game/data/sfx';

/**
 * 载入路径必须指向真实存在的文件。
 *
 * ## 为什么需要这条测试
 *
 * 开发服务器对不存在的路径会 **SPA fallback**：返回 200 + `index.html`。
 * 于是「文件名写错」在浏览器里表现为 200，看起来一切正常，
 * 但 Phaser 的 SVGFile 把 HTML 丢进 `DOMParser` 当 XML 解析，
 * 报出来的是 `Cannot read properties of undefined (reading 'hasAttribute')`
 * ——和「文件不存在」毫无关系，排查成本极高（实际踩过：房间图标全部
 * 写成 `combat.svg` 而文件叫 `room-combat.svg`，9 张图静默全灭）。
 *
 * 与其依赖运行时排查，不如在单测里把「路径 → 文件」这条映射钉死。
 */

const ROOT = resolve(__dirname, '..');
const SRC = readFileSync(resolve(ROOT, 'src/game/utils/AssetLoader.ts'), 'utf8');

/**
 * 展开 AssetLoader 里的载入路径。
 *
 * `${var}` 会被还原成通配符 `*`，再由 `expandWildcards` 按真实数据源展开
 * （音频用 `allSfxFiles()`，图标用目录清单）。这样新增载入项时
 * 若忘了同步真实来源，测试会失败而不是悄悄放过。
 */
function collectLoadPaths(): string[] {
  const out: string[] = [];
  const re = /load\.(?:svg|image|audio|bmp|spritesheet|atlas|json)\(\s*(?:'[^']*'|`[^`]*`)\s*,\s*('([^']+)'|`([^`]+)`)/g;
  for (const m of SRC.matchAll(re)) {
    out.push((m[2] ?? m[3]).replace(/\$\{[^}]+\}/g, '*'));
  }
  return out;
}

/** 把通配路径按真实文件/清单展开成具体路径。 */
function expandWildcards(pattern: string): string[] {
  if (!pattern.includes('*')) return [pattern];
  const dir = pattern.slice(0, pattern.lastIndexOf('/') + 1);
  const name = pattern.slice(dir.length);
  if (name === '*') return allSfxFiles().map(f => `audio/${f}`);
  // `sprites/icons/*.svg`：列目录，并对不匹配通配符的一律剔除
  return globSync(`${dir}${name}`, { cwd: resolve(ROOT, 'assets') }).map(f => f.replace(/\\/g, '/'));
}

describe('载入路径 → 真实文件', () => {
  const raw = collectLoadPaths();
  const paths = raw.flatMap(expandWildcards);

  it('AssetLoader 里至少有一批载入路径（正则没失效）', () => {
    expect(raw.length).toBeGreaterThan(20);
  });

  it('通配符路径都能展开出实际文件', () => {
    for (const p of raw.filter(x => x.includes('*'))) {
      expect(expandWildcards(p).length, `${p} 没有匹配到任何真实文件`).toBeGreaterThan(0);
    }
  });

  it.each(paths)('%s 存在于 assets/', (rel) => {
    expect(existsSync(resolve(ROOT, 'assets', rel)), `${rel} 不存在——vite 会返回 200+index.html，问题会被藏起来`).toBe(true);
  });

  it('房间图标与祝福拾取点的 key 与文件名同源', () => {
    // room-combat → sprites/icons/room-combat.svg。
    // 分成两套命名（key 与文件名）过一次「忘了同步」的坑。
    for (const key of ['room-combat', 'room-treasure', 'room-shop', 'room-extraction', 'room-boss', 'room-finalBoss', 'room-pool', 'room-elite', 'room-event', 'room-dye']) {
      expect(SRC, `${key} 必须以 key 自身作为文件名`).toContain('sprites/icons/${key}.svg');
    }
  });
});

describe('ROOM_THEMES 的图标键都已被载入', () => {
  it('每个 icon 键在 AssetLoader 里有对应的 load 调用', () => {
    const rooms = readFileSync(resolve(ROOT, 'src/game/data/rooms.ts'), 'utf8');
    // 只取 ROOM_THEMES 段（到下一个 `export const` 为止）：文件里另有
    // station/event 的 icon 字段，那些是语义名（甚至汉字）不是纹理键，混进来会误报。
    const start = rooms.indexOf('export const ROOM_THEMES');
    expect(start, 'rooms.ts 里找不到 ROOM_THEMES').toBeGreaterThan(-1);
    const end = rooms.indexOf('export const', start + 1);
    const block = rooms.slice(start, end === -1 ? undefined : end);
    const keys = [...block.matchAll(/icon:\s*'([^']+)'/g)].map(m => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    for (const key of keys) {
      expect(SRC, `图标键 ${key} 未在 AssetLoader 注册`).toContain(`'${key}'`);
      expect(existsSync(resolve(ROOT, `assets/sprites/icons/${key}.svg`)), `缺少 ${key}.svg`).toBe(true);
    }
  });
});

describe('所有 SVG 都是合法 XML（Phaser 的 SVGFile 会直接 DOMParser）', () => {
  it('assets/sprites 下的每个 .svg 都能解析出 <svg> 根节点', async () => {
    const files = globSync('assets/sprites/**/*.svg', { cwd: ROOT });
    expect(files.length).toBeGreaterThan(10);
    const { DOMParser } = await import('@xmldom/xmldom');
    for (const f of files) {
      const text = readFileSync(resolve(ROOT, f), 'utf8');
      const errs: string[] = [];
      const doc = new DOMParser({
        onError: (_level: string, msg: string) => errs.push(msg)
      }).parseFromString(text, 'text/xml') as unknown as { getElementsByTagName(t: string): unknown[] };
      expect(errs, `${f} XML 解析报错`).toEqual([]);
      expect(doc.getElementsByTagName('svg').length, `${f} 没有 <svg> 根节点`).toBeGreaterThan(0);
    }
  });
});
