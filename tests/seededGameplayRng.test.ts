/**
 * 战局随机必须走种子 RNG（T14 续）。
 *
 * 背景：审计发现 5 处**影响战局**的随机直接用 `Math.random()`，
 * 绕开了 `RunRng`：
 *   buildComposition  敌人波次构成
 *   pickBoons         祝福三选一
 *   rollEvent         事件抽取
 *   opt.resolve       事件结算结果
 *   rollShop          商店货架内容
 *
 * 后果：同一个 runSeed 会跑出不同的一局 —— 波次、祝福、事件、货架全变。
 * 这让固定种子压测（规格 J3）、崩溃复现、乃至将来的联机回放全部失效。
 *
 * 纯表现层（氛围雾、装饰散布）继续用 Math.random 是**允许**的，
 * 因为它们既不影响判定也不需要复现。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RunRng } from '../src/game/utils/RunRng';

const ROOT = resolve(__dirname, '..');
const src = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/** 这些调用点一旦改回 Math.random 就会红。 */
// 注：这些调用都含嵌套括号（如 this.eventContext()），故用有界宽松匹配而非 [^)]*
const GAMEPLAY_CALLS: Array<[string, RegExp]> = [
  ['敌人波次构成', /buildComposition\([\s\S]{0,80}?this\.rng\.float/],
  ['祝福三选一', /pickBoons\([\s\S]{0,60}?this\.rng\.float/],
  ['事件抽取', /rollEvent\([\s\S]{0,80}?this\.rng\.float/],
  ['事件结算', /opt\.resolve\([\s\S]{0,80}?this\.rng\.float/],
  ['商店货架', /rollShop\([\s\S]{0,80}?this\.rng\.float/]
];

describe('T14 影响战局的随机已全部改走种子 RNG', () => {
  it.each(GAMEPLAY_CALLS)('%s 注入 this.rng', (_label, re) => {
    expect(src, `${_label} 应使用 this.rng.float 而非 Math.random`).toMatch(re);
  });

  it('不存在把这些调用接到 Math.random 的写法', () => {
    for (const bad of [
      /buildComposition\([\s\S]{0,80}?Math\.random/,
      /pickBoons\([\s\S]{0,60}?Math\.random/,
      /rollEvent\([\s\S]{0,80}?Math\.random/,
      /opt\.resolve\([\s\S]{0,80}?Math\.random/,
      /rollShop\([\s\S]{0,80}?Math\.random/
    ]) {
      expect(src).not.toMatch(bad);
    }
  });

  it('this.rng.float 可作为 () => number 传入', () => {
    const rng = new RunRng(1);
    const asFn: () => number = () => rng.float();
    // 能连续取值且落在 [0,1)
    for (let i = 0; i < 100; i += 1) {
      const v = asFn();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('T14 同种子同序列（确定性基础）', () => {
  it('RunRng 同种子产生同序列', () => {
    const a = new RunRng(20251014);
    const b = new RunRng(20251014);
    const sa = Array.from({ length: 200 }, () => a.float());
    const sb = Array.from({ length: 200 }, () => b.float());
    expect(sa).toEqual(sb);
  });

  it('不同种子产生不同序列', () => {
    const a = new RunRng(1);
    const b = new RunRng(2);
    const sa = Array.from({ length: 50 }, () => a.float());
    const sb = Array.from({ length: 50 }, () => b.float());
    expect(sa).not.toEqual(sb);
  });

  it('reseed 后回到该种子的初始序列', () => {
    const rng = new RunRng(777);
    rng.float();
    rng.float();
    rng.reseed(777);
    const fresh = new RunRng(777);
    expect(rng.float()).toBe(fresh.float());
  });
});