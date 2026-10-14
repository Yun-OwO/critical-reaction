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

  it('this.rng.floatFn 可作为 () => number 传入', () => {
    const rng = new RunRng(1);
    // 注意：**必须**是已绑定的 floatFn，不能是裸方法引用。
    // 上一版这里写成 `() => rng.float()`，于是测试通过、而生产代码用裸引用直接崩。
    const asFn: () => number = rng.floatFn;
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

describe('T14 RNG 回调必须已绑定（卡死回归防线）', () => {
  // 真实缺陷（T14）：把 `this.rng.float` 当裸方法引用传给纯函数层，
  // `this` 在回调里是 undefined，`float()` 读 `this.next` 直接抛
  // 「Cannot read properties of undefined (reading 'next')」。
  // 回调在敌人波次生成时才被调用 —— 也就是**进入战斗时**，
  // 与出错行相隔上千行，表现为「一进战斗就崩/卡死」。

  it('裸方法引用会抛错（这正是要防的写法）', () => {
    const rng = new RunRng(42);
    const bare = rng.float;
    expect(typeof bare).toBe('function');
    expect(() => (bare as () => number)()).toThrow();
  });

  it('floatFn 已绑定，可安全脱离对象调用', () => {
    const rng = new RunRng(42);
    const { floatFn } = rng;
    expect(floatFn()).toBeGreaterThanOrEqual(0);
    expect(floatFn()).toBeLessThan(1);
    for (let i = 0; i < 1000; i += 1) floatFn();
  });

  it('floatFn 与 float() 产出同一序列（仍是同一个种子流）', () => {
    const a = new RunRng(20251014);
    const b = new RunRng(20251014);
    for (let i = 0; i < 50; i += 1) {
      expect(b.floatFn()).toBe(a.float());
    }
  });

  it('floatFn 在 reseed 后跟随新种子', () => {
    const rng = new RunRng(1);
    rng.floatFn(); rng.floatFn();
    rng.reseed(999);
    const fresh = new RunRng(999);
    expect(rng.floatFn()).toBe(fresh.float());
  });

  it('GameScene 不得再出现裸的 this.rng.float 传参', () => {
    const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(src, '不得把 float 方法裸引用当回调传').not.toMatch(/this\.rng\.float\s*[,)]/);
    // 注：这些调用含嵌套括号（如 this.eventContext()），故用有界宽松匹配而非 [^)]*
    for (const fn of ['buildComposition', 'pickBoons', 'rollEvent', 'rollShop']) {
      expect(src, `${fn} 应接收 this.rng.floatFn`).toMatch(new RegExp(`${fn}\\([\\s\\S]{0,90}?this\\.rng\\.floatFn`));
    }
    expect(src).toMatch(/opt\.resolve\([\s\S]{0,90}?this\.rng\.floatFn/);
  });
});
