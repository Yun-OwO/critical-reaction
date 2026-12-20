import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { processFile, validate, walkSvg, inferOpts, LEGAL_WIDTHS } from '../scripts/figma-import.mjs';

/**
 * Figma 导入管线的回归门禁。
 *
 * 为什么要测脚本本身：Figma 的导出格式会变（渐变/滤镜/style/id 的组合每天都在换写法），
 * 如果只有人工跑一遍 `node scripts/figma-import.mjs`，那这层归一化迟早静默失效——
 * 资产看着「能加载」，其实已经违反 svgDetail.test.ts 的硬门禁（渐变、非法线宽、排线组丢失）。
 *
 * 这里用两个 fixture 钉住两端：
 *   - room-sample.svg 是一张「典型 Figma 导出」：渐变填充 + 滤镜 + style 内联 + 6 位小数坐标 +
 *     非法线宽（2.55 / 1.15）+ 图层顺序不对（排线在前、轮廓在后）+ 空壳 <g data-name>；
 *   - has-image.svg 是必须被拒的那类：Figma 里放了位图层，导出成 <image>，永远进不了本项目的资产库。
 * 再加一条对全部既有资产的不动点检查，防止脚本某天开始「重新设计」已经验收过的美术。
 */

const ROOT = resolve(__dirname, '..');
const FIXTURES = resolve(ROOT, 'tests/fixtures/figma');

/** 与 tests/svgDetail.test.ts 的 room-combat 目标同口径。 */
const ROOM_TARGET = {
  viewBox: '0 0 80 88',
  outlineWidth: '3.2',
  themeStrokes: ['#ff6a7e'],
  minNodes: 10
};

describe('Figma 导入归一化', () => {
  it('把典型 Figma 导出压成项目规范：渐变压平、滤镜摘除、线宽吸附、轮廓置顶', () => {
    const r = processFile(join(FIXTURES, 'room-sample.svg'), { ...ROOM_TARGET });
    const text = r.text ?? '';

    // 禁项清零
    for (const banned of ['<image', '<linearGradient', '<radialGradient', '<filter', '<pattern']) {
      expect(text.includes(banned), `归一化后仍含 ${banned}`).toBe(false);
    }
    // 渐变压成首档实色，且明暗面结构（fill=#rrggbb + fill-opacity）保留
    expect(text).toContain('fill="#ff6a7e"');
    expect(text).toMatch(/fill="#[0-9a-f]{6}"[^>]*fill-opacity="/i);
    // 线宽吸附到合法阶梯：2.55→3.2（轮廓），1.15→1.2（排线组）
    const widths = [...new Set([...text.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => m[1]))];
    for (const w of widths) expect(LEGAL_WIDTHS, `出现阶梯外线宽 ${w}`).toContain(w);
    // 主轮廓必在文件最前（测试读第一处 stroke-width）
    expect(/stroke-width="([\d.]+)"/.exec(text)?.[1]).toBe('3.2');
    // 排线组：<g> 持有 1.2，子 <line> 不再自带线宽
    const hatch = /<g\b[^>]*stroke-width="1\.2"[^>]*>\s*<line\b[^>]*>/.test(text);
    expect(hatch, '排线组应统一由 <g> 持 1.2 线宽').toBe(true);
    // 坐标收敛到 2 位小数（Figma 爱出 6 位）
    expect(text).not.toMatch(/\d+\.\d{3,}/);

    // 归一化结果本身必须通过同一套验收
    expect(r.ok, r.fails.join('；')).toBe(true);
  });

  it('归一化是不动点：再跑一遍不产生新改动（否则每次导入都会漂移）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'figma-import-'));
    try {
      const first = processFile(join(FIXTURES, 'room-sample.svg'), { ...ROOM_TARGET });
      const once = join(dir, 'once.svg');
      writeFileSync(once, first.text ?? '');
      const second = processFile(once, { ...ROOM_TARGET });
      expect(second.text).toBe(first.text);
      expect(second.notes ?? []).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('位图图层（<image>）必须被拒——R02 禁项，Figma 里放了参考图就会踩到', () => {
    const r = processFile(join(FIXTURES, 'has-image.svg'), { ...ROOM_TARGET });
    expect(r.ok).toBe(false);
    expect(r.fails.join('│')).toContain('<image');
  });

  it('缺少主题描边色时如实报错，而不是悄悄放行', () => {
    const dir = mkdtempSync(join(tmpdir(), 'figma-import-'));
    try {
      const src = readFileSync(join(FIXTURES, 'room-sample.svg'), 'utf8').replace(/#ff6a7e/gi, '#00ff88');
      const f = join(dir, 'wrong-theme.svg');
      writeFileSync(f, src);
      const r = processFile(f, { ...ROOM_TARGET });
      expect(r.ok).toBe(false);
      expect(r.fails.join('│')).toContain('#ff6a7e');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('既有资产不被管线改写', () => {
  const files = walkSvg(resolve(ROOT, 'assets'));
  const samples = files.filter((f) => /sprites\/(icons|enemies|actors)\//.test(f));

  it('全部既有 SVG 归一化后仍合法，且达到不动点', () => {
    expect(samples.length, '资产数量骤减，说明路径或过滤条件坏了').toBeGreaterThan(20);
    for (const f of samples) {
      const opts = inferOpts(f);
      const once = processFile(f, opts);
      const twice = processFile(f, opts);
      expect(once.ok, `${f.slice(ROOT.length + 1)}：${once.fails.join('；')}`).toBe(true);
      expect(twice.text, `${f.slice(ROOT.length + 1)} 未达不动点`).toBe(once.text);
    }
  });

  it('线宽阶梯按画布尺寸伸缩：大尺寸资产允许 3.6/3.8/4', () => {
    const opts = inferOpts(resolve(ROOT, 'assets/sprites/enemies/boss-chain.svg'));
    expect(opts.ladder).toEqual(expect.arrayContaining(['3.6', '3.8', '4']));
    const small = inferOpts(resolve(ROOT, 'assets/sprites/icons/room-combat.svg'));
    expect(small.ladder).not.toContain('3.8');
  });

  it('保留机械管线的实际宽度，不把局部线宽加到全局阶梯', () => {
    // 测的是线宽继承规则，不要求每版滴定首领都有一根 12 单位的管线。
    const dir = mkdtempSync(join(tmpdir(), 'cr-pipe-'));
    try {
      const file = join(dir, 'pipe.svg');
      writeFileSync(file, '<svg viewBox="0 0 192 192"><path d="M16 40H96V144" stroke="#10151d" stroke-width="12" fill="none"/></svg>');
      const opts = inferOpts(file);
      expect(opts.ladder).toContain('12');
      expect(processFile(file, opts).text).toContain('stroke-width="12"');
      expect(LEGAL_WIDTHS).not.toContain('12');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
