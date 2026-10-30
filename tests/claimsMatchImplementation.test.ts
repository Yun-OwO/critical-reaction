/**
 * 注释/文案与实现一致性对账（T14）。
 *
 * 背景：审计发现三处「说法与实现不符」，其中一处会直接误导玩家。
 * 这些断言把三者锁死，避免后续又写成另一套。
 *
 * 两条实现要点：
 *  1. 「不再声称 X」这类否定断言会**被解释性注释本身误伤**——修好之后的
 *     注释为了说明「原来写的是什么」必然提到那个词。所以先剥掉注释再匹配，
 *     只在真实代码/文案里找。
 *  2. `BOSS_CONFIGS` 是 Record 不是数组，统计要用 Object.keys。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOSS_CONFIGS } from '../src/game/data/bosses';

const ROOT = resolve(__dirname, '..');
const bosses = readFileSync(resolve(ROOT, 'src/game/data/bosses.ts'), 'utf8');
const sceneRaw = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/** 剥掉行注释与块注释，只留真实代码。 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 只保留字符串字面量（玩家能看到的文案），排除注释与标识符。 */
function stringLiterals(src: string): string[] {
  return [...src.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]);
}

describe('T14 Boss 数量与实现一致', () => {
  const ids = Object.keys(BOSS_CONFIGS);

  it('头部注释声称的数量等于实际配置数', () => {
    const claimed = /^\s*\*\s*(\d+)\s*个 Boss/m.exec(bosses);
    expect(claimed, '头部应声明确切数量').not.toBeNull();
    expect(Number(claimed![1])).toBe(ids.length);
  });

  it('配置 id 无重复且非空', () => {
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.trim()).not.toBe('');
  });

  it('每个配置都有完整的阶段定义', () => {
    for (const id of ids) {
      const cfg = BOSS_CONFIGS[id];
      expect(cfg.phases?.length, `${id} 缺少阶段定义`).toBeGreaterThan(0);
    }
  });
});

describe('T14 炸弹轨迹注释不再自相矛盾', () => {
  const bombStart = sceneRaw.indexOf('private updateBombs');
  const bombCode = stripComments(sceneRaw.slice(bombStart, bombStart + 900));

  it('代码里确实没有抛物线高度项（确认注释说的是实情）', () => {
    // 位置只有 from + delta*p 两项；没有 4p(1-p) 这类抛物线偏移
    expect(bombCode).toMatch(/bomb\.fromX \+ \(bomb\.toX - bomb\.fromX\) \* p/);
    expect(bombCode).not.toMatch(/4 \* p \* \(1 - p\)/);
    expect(bombCode).not.toMatch(/p \* \(1 - p\)/);
  });

  it('注释不再用「抛物线轨迹：」断言句式描述实现', () => {
    // 解释性注释里引用旧说法（「原注释写『抛物线』」）是允许的，
    // 这里禁的是**断言当前实现**的句式。
    const comments = sceneRaw.slice(bombStart, bombStart + 900);
    expect(comments).not.toMatch(/抛物线轨迹：/);
    expect(comments).not.toMatch(/高度随 p 波动。/);
  });

  it('如实描述为线性插值', () => {
    expect(sceneRaw.slice(bombStart, bombStart + 900)).toMatch(/直线插值轨迹/);
  });
});

describe('T14 电解领主阶段3 提示与实际效果方向一致', () => {
  const p3Start = sceneRaw.indexOf('boss.phase = 3');
  const p3Raw = sceneRaw.slice(p3Start, p3Start + 1200);

  it('玩家可见文案里不再出现「全屏麻痹」', () => {
    const visible = stringLiterals(p3Raw).join('|');
    expect(visible).not.toMatch(/全屏麻痹/);
  });

  it('提示如实描述为 Boss 自身锁定', () => {
    // 2026-10-31：世界层飘字全部移除，阶段3 的提示只剩 UIScene 的中部横幅，
    // 断言随之从 GameScene 片段改指到那条横幅的字面量。
    const uiRaw = readFileSync(resolve(ROOT, 'src/game/scenes/UIScene.ts'), 'utf8');
    const bossStart = uiRaw.indexOf("on('boss'");
    expect(bossStart, 'UIScene 应有 boss 事件订阅').toBeGreaterThan(0);
    expect(stringLiterals(uiRaw.slice(bossStart, bossStart + 1200)).join('|')).toMatch(/锁定 3 秒/);
  });

  it('boss.stunTimer 在代码里只用于 Boss 自身（未偷偷麻痹玩家）', () => {
    const code = stripComments(sceneRaw);
    const hits = (code.match(/boss\.stunTimer/g) ?? []).length;
    // 阶段3 赋值 1 处 + 移动分支读取/自减 1 处
    expect(hits).toBeGreaterThanOrEqual(2);
    // 若将来给它加了「麻痹玩家」语义，这条会提醒同步更新提示文案
    expect(code).not.toMatch(/playerStun|stunPlayer|gameState\.stun/);
  });
});