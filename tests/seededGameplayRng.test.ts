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
import { rollSpecialChoices } from '../src/game/data/upgrades';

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

  it('觉醒祝福抽取注入局内的已绑定 RunRng', () => {
    expect(src).toMatch(
      /private rollSpecialChoices\(count: number\): BoonDef\[\] \{\s*return rollSpecialChoices\(count, gameState\.ownedSpecialBoons, this\.rng\.floatFn\);\s*\}/
    );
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

  it('觉醒祝福抽取在相同 RunRng seed 与已拥有池下产生相同选择', () => {
    const a = new RunRng(20251014);
    const b = new RunRng(20251014);
    const owned = ['sp-vitality'];

    const picksA = rollSpecialChoices(3, owned, a.floatFn).map((boon) => boon.id);
    const picksB = rollSpecialChoices(3, owned, b.floatFn).map((boon) => boon.id);

    expect(picksA).toEqual(picksB);
    expect(picksA).toHaveLength(3);
    expect(picksA).not.toContain('sp-vitality');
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

/**
 * 纯表现随机必须走 `fxRng`（规格 §D / T02）。
 *
 * `fxRng` 与战斗 `rng` 严格分离（见 GameScene.ts 中两个字段的注释）：粒子寿命、
 * 余烬位置、火花飞散这类**只影响观感**的随机一旦回到 `rng`，画质/VFX 开关
 * （例如 `fx.hasCosmeticRoom()` 的预算门控）就会改变后续战斗随机序列 ——
 * 同 runSeed 不再可复现。下面每条都是一处已迁移的调用点。
 */
const COSMETIC_CALLS: Array<[string, string]> = [
  ['宝箱环绕微尘', 'pos.y + this.fxRng.between(-16, 20)'],
  ['恢复水池上浮碎片', 'pos.x + this.fxRng.between(-26, 26), pos.y + this.fxRng.between(-8, 8)'],
  ['装备光柱呼吸节奏', '900 + this.fxRng.float() * 400'],
  ['点燃/酸蚀火苗横向漂移', 'po.vx = this.fxRng.between(-14, 14)'],
  ['点燃/酸蚀火苗上升速度', 'po.vy = this.fxRng.between(-56, -30)'],
  ['点燃/酸蚀火苗发射点', 'enemy.view.x + this.fxRng.between(-vr, vr) * 0.7, enemy.view.y + this.fxRng.between(-vr, vr) * 0.5'],
  ['对撞碎屑 x', 'x: mx + this.fxRng.between(-60, 60)'],
  ['对撞碎屑 y', 'y: my + this.fxRng.between(-60, 60)'],
  ['过载碎片 x', 'x: arc.x + this.fxRng.between(-92, 92)'],
  ['过载碎片 y', 'y: arc.y + this.fxRng.between(-92, 92)'],
  ['死亡电子飞散 x', 'x: sat.electron.x + this.fxRng.between(-160, 160)'],
  ['死亡电子飞散 y', 'y: sat.electron.y + this.fxRng.between(-160, 160)'],
  ['毒雾气泡横向速度', 'po.vx = this.fxRng.between(-10, 10)'],
  ['毒雾气泡上浮速度', 'po.vy = this.fxRng.between(-34, -16)'],
  ['毒雾气泡角度', 'const ang = this.fxRng.float() * Math.PI * 2;'],
  ['毒雾气泡半径', 'const rr = this.fxRng.float() * pool.radius * 0.8;'],
  ['Boss 崩解火花极坐标', 'const angle = this.fxRng.float() * Math.PI * 2;\n      const dist = this.fxRng.between(40, 200);'],
  ['Boss 崩解火花尺寸', 'boss.view.y, this.fxRng.between(3, 7)'],
  ['Boss 崩解火花时长', 'duration: this.fxRng.between(300, 600),']
];

/** 截取 `from` 到其后第一个 `to` 之间的源码；两段锚点都缺失时直接失败。 */
function sliceBetween(from: string, to: string): string {
  const start = src.indexOf(from);
  expect(start, `找不到区间起点：${from}`).toBeGreaterThanOrEqual(0);
  const end = src.indexOf(to, start);
  expect(end, `找不到区间终点：${to}`).toBeGreaterThan(start);
  return src.slice(start, end);
}

/** 取覆盖 `needle` 的那一整行（needle 跨行时返回其跨越的所有行）。 */
function lineContaining(needle: string): string {
  const at = src.indexOf(needle);
  expect(at, `找不到锚点：${needle}`).toBeGreaterThanOrEqual(0);
  const start = src.lastIndexOf('\n', at) + 1;
  const nextBreak = src.indexOf('\n', at + needle.length);
  return src.slice(start, nextBreak === -1 ? src.length : nextBreak);
}

describe('纯表现随机走 fxRng，不回退到战斗 rng', () => {
  it.each(COSMETIC_CALLS)('%s 使用 this.fxRng', (label, snippet) => {
    expect(src, `${label} 应使用 this.fxRng`).toContain(snippet);
    // 只查片段所在行：同一字面量日后出现在玩法代码里也不会误报，
    // 而一旦该调用点被改回 this.rng，上面的 toContain 与这里的行内检查都会红。
    expect(lineContaining(snippet), `${label} 不得回退到战斗 RNG`).not.toMatch(/this\.rng\b/);
  });

  it('被画质预算门控的 DoT 火苗块内没有战斗 RNG', () => {
    const region = sliceBetween('enemy.dotFxUntil > this.time.now', '// B2-2c 前摇标记');
    // 该块只在 hasCosmeticRoom() 通过时执行 —— 正是「画质影响战斗序列」的入口
    expect(region).toContain('hasCosmeticRoom');
    expect(region).not.toMatch(/this\.rng\./);
  });

  it('被画质预算门控的毒雾气泡块内没有战斗 RNG', () => {
    // 结束于下一个方法声明，覆盖整个函数（含 tick 结算与尾部），
    // 不用 `if (pool.ttl <= 0)` 之类函数内部的相同字符串。
    const region = sliceBetween('private updateMistPools', '\n  private ');
    expect(region).toContain('hasCosmeticRoom');
    expect(region).not.toMatch(/this\.rng\./);
  });

  it('世界/玩法随机仍留在 rng（不得被顺手迁走）', () => {
    // 精英房装备掉落的世界坐标（GameScene.ts:2926）：锚在 spawnGearDrop 调用上，
    // 只要求落点由 RunRng 决定，不锁死具体偏移量写法。
    const gearDrop = lineContaining('spawnGearDrop(this.roomDef.gearDrop');
    expect(gearDrop, '装备落点应使用种子 RNG').toMatch(/this\.rng\.(?:between|float)\(/);
    expect(gearDrop, '装备落点不得改用表现 RNG').not.toMatch(/this\.fxRng|Math\.random/);

    // 祝福拾取点的世界坐标（GameScene.ts:4382）：锚在落点所在的 y 坐标表达式上。
    const boonSpot = lineContaining('diamondCy - 200)');
    expect(boonSpot, '祝福拾取点应使用种子 RNG').toMatch(/this\.rng\.(?:between|float)\(/);
    expect(boonSpot, '祝福拾取点不得改用表现 RNG').not.toMatch(/this\.fxRng|Math\.random/);
  });
});
