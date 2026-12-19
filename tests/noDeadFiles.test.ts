import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

/**
 * 防复发：src/ 下不允许出现编辑器/合并残留的 *.orig / *.bak。
 * 这些是手动合并或备份留下的死文件，tsc 会一并编译、也让审查分不清哪份才是真的。
 */

function collect(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (/\.(orig|bak)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('死文件守卫', () => {
  it('src/ 下没有 *.orig / *.bak 残留', () => {
    const srcRoot = resolve(__dirname, '../src');
    const found = collect(srcRoot).map((p) => p.slice(srcRoot.length + 1).replace(/\\/g, '/'));
    expect(found).toEqual([]);
  });
});
