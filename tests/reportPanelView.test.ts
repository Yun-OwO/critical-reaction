import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReportGearView, ReportSnapshot, ReportViewHandlers } from '../src/ui/reportPanelView';

/**
 * 结算战报归位后的契约（2026-12-11，战斗 HTML UI 归位清单第二项）。
 *
 * 参照 `tests/statusPanelView.test.ts`：真实开合/焦点/键盘行为由
 * `tests/runReportKeyboard.test.ts`（真 import GameScene）覆盖，这里只锁
 * **结构约定**——谁拥有标记、监听是不是只有一层、innerHTML 有没有被拿回面板层、
 * 快照接口有没有被悄悄改窄。node 环境不是浏览器，断言「能渲染」没有意义，
 * 能钉住的只有这些接线事实。
 */
const ROOT = resolve(__dirname, '..');
const VIEW = readFileSync(resolve(ROOT, 'src/ui/reportPanelView.ts'), 'utf8');
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/** 剥注释再断言：注释里提过 innerHTML / 类名不能算「实现里用了」。 */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const VIEW_CODE = stripComments(VIEW);
const GAME_CODE = stripComments(GAME);

/** 取 `private showRunReport(` 到下一个 `private` 方法之间的那段（战报的构建与开合）。 */
function reportSection(source: string): string {
  const start = source.search(/private showRunReport\(/);
  if (start < 0) return '';
  const rest = source.slice(start + 'private showRunReport('.length);
  const end = rest.search(/\n  private [a-zA-Z]/);
  return end < 0 ? rest : rest.slice(0, end);
}

describe('结算战报归位', () => {
  it('GameScene 不再拼接战报面板的 HTML', () => {
    const section = reportSection(GAME_CODE);
    expect(section.length, '找不到 showRunReport：战报接线被整体挪走了？').toBeGreaterThan(0);
    expect(section, '战报面板又回到 innerHTML 覆盖').not.toMatch(/innerHTML\s*=/);
    // 任何位置都不该再把面板标记写成字符串（含 hero/rows/gear 芯片片段）
    expect(GAME_CODE, '战报标记不应再写死在场景里').not.toMatch(/class="report-(title|hero|rows|gear|foot)"/);
  });

  it('视图只有一层委托监听', () => {
    // 挂一次、update 多少次都不重挂：整个视图最多允许 3 处 addEventListener。
    const adds = (VIEW_CODE.match(/addEventListener\(/g) ?? []).length;
    expect(adds).toBeLessThanOrEqual(3);
  });

  it('innerHTML 只用于图标/芯片这类叶子节点', () => {
    const lines = VIEW_CODE.split('\n').filter((line) => line.trim().length > 0);
    const writes = lines.filter((line) => /innerHTML\s*=/.test(line));
    expect(writes.length).toBeLessThanOrEqual(2);
    // 命中行必须自带 icon/gear 语义：否则说明整块面板又被打回字符串拼装
    for (const line of writes) expect(line).toMatch(/icon|gear/i);
  });

  it('骨架类名与 #report-continue 保持不变（GameScene 靠它取节点）', () => {
    for (const cls of ['report-title', 'report-hero', 'report-rows', 'report-row', 'report-gears', 'report-gear', 'report-foot']) {
      expect(VIEW, `缺少 ${cls} 骨架`).toContain(`'${cls}'`);
    }
    expect(VIEW).toMatch(/report-continue/);
    // 不依赖 index.html 模板：标记由 ownerDocument.createElement 现建（模板改造留待另一处）
    expect(VIEW).toMatch(/ownerDocument/);
  });

  it('快照接口字段齐全，且 hero 可为 null', () => {
    const snapshot = VIEW.match(/export interface ReportSnapshot \{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(snapshot.length).toBeGreaterThan(0);
    for (const field of ['title', 'colorHex', 'hero', 'rows', 'gears', 'foot']) {
      expect(snapshot, `ReportSnapshot 缺字段 ${field}`).toMatch(new RegExp(`\\b${field}\\s*:`));
    }
    expect(snapshot).toMatch(/hero\s*:\s*\{[^}]*label[^}]*value[^}]*\}\s*\|\s*null/);

    const gear = VIEW.match(/export interface ReportGearView \{([\s\S]*?)\n\}/)?.[1] ?? '';
    for (const field of ['iconSvg', 'name', 'lost', 'color']) {
      expect(gear, `ReportGearView 缺字段 ${field}`).toMatch(new RegExp(`\\b${field}\\s*:`));
    }

    // 类型层再验一遍（tsconfig.test.json 会连同这里一起编译）：
    // 少字段/多必填字段都会在 typecheck 阶段红，不用等到运行时。
    const shape = (): ReportSnapshot => ({
      title: '',
      colorHex: '#5CFFB1',
      hero: null,
      rows: [],
      gears: [],
      foot: ''
    });
    const gearShape = (): ReportGearView => ({ iconSvg: '', name: '', lost: false, color: '' });
    const handlers: ReportViewHandlers = { onContinue: () => {} };
    expect(typeof shape).toBe('function');
    expect(typeof gearShape).toBe('function');
    expect(typeof handlers.onContinue).toBe('function');
  });
});
