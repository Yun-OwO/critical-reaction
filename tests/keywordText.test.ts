import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { KEYWORDS, getKeyword, linkKeywords, keywordsIn } from '../src/game/data/keywords';
import { BOON_POOL, SPECIAL_BOONS, formatBoonDesc, formatBoonDescHtml } from '../src/game/data/upgrades';
import { relicDefs } from '../src/game/data/relics';
import { dyes } from '../src/game/data/dyes';

/**
 * 特殊名词词典与「关键字渲染」的契约（2026-12-12，用户要求像杀戮尖塔一样解释术语）。
 *
 * 三件事必须成立，否则玩家会看到「一条下划线点开却是空的」或者「词典里躺着没人见过的词」：
 *   1. 词条本身完整（id 唯一、解释是机制描述而不是一句话口号）；
 *   2. 每个词条**至少出现在一处真实文案里**；
 *   3. 渲染是安全的：先转义再包 `<span>`，除了关键字标记不产生任何标签。
 */

const ALL_TEXT = [
  // 名称也算：卡面标题同样是玩家能看到的文字
  ...BOON_POOL.map((b) => `${b.name} ${b.desc} ${Object.values(b.weaponDesc ?? {}).join(' ')}`),
  ...SPECIAL_BOONS.map((b) => b.desc),
  ...relicDefs.map((r) => `${r.description} ${r.tiers.map((t) => t.description).join(' ')}`),
  ...dyes.map((d) => `${d.name} ${d.effect}`)
].join(' ');

describe('特殊名词词典', () => {
  it('id 唯一、名字非空、解释是机制描述（≥ 20 字）', () => {
    const ids = new Set<string>();
    for (const k of KEYWORDS) {
      expect(ids.has(k.id), `重复 id：${k.id}`).toBe(false);
      ids.add(k.id);
      expect(k.name.length, `${k.id} 名字为空`).toBeGreaterThan(0);
      expect(k.detail.length, `${k.id} 的解释太短，写不出机制`).toBeGreaterThanOrEqual(20);
    }
  });

  it('每个词条都能在真实文案里出现（没有死词条）', () => {
    for (const k of KEYWORDS) {
      expect(ALL_TEXT.includes(k.name), `词条「${k.name}」在任何文案里都没出现，玩家永远看不到它`).toBe(true);
    }
  });

  it('linkKeywords 先转义再加标记：不会把文案里的尖括号变成标签', () => {
    const out = linkKeywords('<script>alert(1)</script> 夺取 3 颗电子');
    expect(out).toContain('&lt;script&gt;');
    expect(out).not.toContain('<script>');
    // 除了 span.kw 之外不产生任何标签
    const tags = [...out.matchAll(/<\/?([a-z]+)/g)].map((m) => m[1]);
    expect(new Set(tags)).toEqual(new Set(['span']));
    expect(out).toContain('data-kw="steal"');
  });

  it('祝福卡渲染出的每个 data-kw 都在词典里', () => {
    for (const boon of [...BOON_POOL, ...SPECIAL_BOONS]) {
      const html = formatBoonDescHtml(boon);
      for (const m of html.matchAll(/data-kw="([a-z-]+)"/g)) {
        expect(getKeyword(m[1]), `${boon.id} 用了未登记的术语 ${m[1]}`).toBeDefined();
      }
    }
  });

  it('HTML 版与纯文本版内容一致（只是多了标记）', () => {
    for (const boon of [...BOON_POOL, ...SPECIAL_BOONS]) {
      const plain = formatBoonDesc(boon);
      const html = formatBoonDescHtml(boon).replace(/<[^>]+>/g, '');
      expect(html).toBe(plain.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    }
  });

  it('keywordsIn 按出现顺序去重', () => {
    const ids = keywordsIn('夺取 电荷 夺取 价电子');
    expect(ids).toEqual(['steal', 'charge', 'valence']);
  });
});

describe('关键字接线', () => {
  it('祝福卡与遗物卡都走 linkKeywords（两处都不能漏）', () => {
    const upgrades = readFileSync('src/game/data/upgrades.ts', 'utf8');
    const menu = readFileSync('src/ui/Menu.ts', 'utf8');
    expect(upgrades, '祝福卡没接关键字渲染').toMatch(/export function formatBoonDescHtml[\s\S]{0,120}linkKeywords\(/);
    expect(menu, '遗物卡没接关键字渲染').toMatch(/linkKeywords\(getRelicEffect\(def, level\)\.description\)/);
    // GameScene 传给卡片的 descHtml 必须来自 linkKeywords（而不是手拼 HTML）
    const scene = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    expect(scene).toMatch(/descHtml: linkKeywords\(desc\)/);
  });
});

describe('反伤（价电子护盾）按文案实现', () => {
  it('遗物档位同时带概率与反弹比例，且与描述一致', () => {
    const relic = relicDefs.find((r) => r.id === 'r09');
    expect(relic).toBeDefined();
    if (!relic) return;
    const expected = [50, 75, 100];
    relic.tiers.forEach((tier, i) => {
      expect(tier.type).toBe('thorns');
      expect(tier.reflectPct, `第 ${i + 1} 档缺少反弹比例`).toBe(expected[i]);
      expect(tier.description).toContain(`${tier.value}%`);
      expect(tier.description).toContain(`${expected[i]}%`);
    });
  });

  it('实现读的是配置里的范围与「多少伤害折算一颗电子」，不再写死「固定抵消 1 颗」', () => {
    const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    expect(src).toMatch(/applyThornsReflect\(/);
    expect(src).toMatch(/P\.relic\.thornsReflectPct|relicThornsReflectPct/);
    expect(src).toMatch(/P\.relic\.thornsDamagePerElectron/);
    expect(src, '又被改回固定抵消 1 颗电子了').not.toMatch(/annihilateEnemyElectrons\(nearestEnemy, 1\)/);
  });
});
