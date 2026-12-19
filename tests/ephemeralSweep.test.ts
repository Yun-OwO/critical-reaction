import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EphemeralSweep } from '../src/game/fx/EphemeralSweep';

/**
 * 根因接线（GameScene 把 FxKit `now` 接回 `wallClock()`、sweep 仍用 fxClock）
 * 无法用「实例化 GameScene」验证：构造一次要完整 Phaser 启动。
 * 语义由本文件与 fxKit.test.ts 的可执行行为测试保证，这里只锁住那两行接线，
 * 且按花括号截取真实代码块（剥注释后再匹配），不做整文件文本猜谜。
 */
const sceneCode = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

function codeBlockAfter(marker: string): string {
  const start = sceneCode.indexOf(marker);
  expect(start, `未找到接线点: ${marker}`).toBeGreaterThanOrEqual(0);
  const open = sceneCode.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < sceneCode.length; i += 1) {
    if (sceneCode[i] === '{') depth += 1;
    else if (sceneCode[i] === '}') {
      depth -= 1;
      if (depth === 0) return sceneCode.slice(open, i + 1);
    }
  }
  throw new Error(`代码块未闭合: ${marker}`);
}


interface FakeObj {
  active: boolean;
  destroyed: number;
  destroy(): void;
}

function fake(): FakeObj {
  const o: FakeObj = {
    active: true,
    destroyed: 0,
    destroy() {
      o.active = false;
      o.destroyed += 1;
    }
  };
  return o;
}

describe('EphemeralSweep：一次性特效的墙钟兜底', () => {
  it('到期前不销毁，到点才销毁（按传入的墙钟，不看帧数）', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 200, 1000);

    sweep.sweep(1100);
    expect(o.destroyed).toBe(0);
    expect(sweep.size).toBe(1);

    sweep.sweep(1200);
    expect(o.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('已由正常路径销毁的对象直接出列，不会被二次销毁', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 200, 0);
    o.destroy(); // 模拟 tween onComplete 正常跑完

    sweep.sweep(10_000);
    expect(o.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('节流后一次性跳过很久：所有过期对象在同一帧被清掉（这正是 Clock 兜底失效的场景）', () => {
    const sweep = new EphemeralSweep();
    const list = [fake(), fake(), fake()];
    for (const o of list) sweep.add(o, 200, 0);

    // 模拟“卡了 5 秒才有下一帧”：中间没有任何 sweep 调用
    const destroyed = sweep.sweep(5000);
    expect(destroyed).toBe(3);
    for (const o of list) expect(o.destroyed).toBe(1);
  });

  it('还有长寿对象时不清空看守表，只清到期的那部分', () => {
    const sweep = new EphemeralSweep();
    const shortLived = fake();
    const longLived = fake();
    sweep.add(shortLived, 100, 0);
    sweep.add(longLived, 5000, 0);

    sweep.sweep(200);
    expect(shortLived.destroyed).toBe(1);
    expect(longLived.destroyed).toBe(0);
    expect(sweep.size).toBe(1);

    sweep.sweep(5100);
    expect(longLived.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });

  it('墙钟 epoch 登记的条目用表现时钟清扫时不会假装到期（跨域保护）', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    // 旧实现：FxKit 用 performance.now() 登记（约 1.7e12），sweep 用从 0 起步的 fxClock。
    const wallEpoch = 1_700_000_000_000;
    sweep.add(o, 300, wallEpoch);

    // 表现时钟走了 5 秒（甚至跨过一整局）：0+5000 仍远小于 wallEpoch+300
    expect(sweep.sweep(5_000)).toBe(0);
    expect(o.destroyed).toBe(0);

    // 同域到期（fxClock 累计到 wallEpoch+300 在现实中不可能，这里只证明判据是同域比较）
    expect(sweep.sweep(wallEpoch + 300)).toBe(1);
  });

  it('ttl 有下限（<80ms 按 80ms 计），避免 0 或负数当场销毁', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 0, 0);

    sweep.sweep(50);
    expect(o.destroyed).toBe(0);
    sweep.sweep(80);
    expect(o.destroyed).toBe(1);
  });

  it('clear() 只清登记、不销毁对象（场景 shutdown 时对象由场景回收）', () => {
    const sweep = new EphemeralSweep();
    const o = fake();
    sweep.add(o, 100, 0);

    sweep.clear();
    expect(sweep.size).toBe(0);
    expect(o.destroyed).toBe(0);
    expect(o.active).toBe(true);
  });
});

describe('GameScene 时钟接线（根因回归）', () => {
  it('FxKit 的 now 与 ephemeral.sweep 同一个 fxClock，接线块内不再出现 wallClock', () => {
    const deps = codeBlockAfter('this.fxKit = new FxKit(');
    expect(deps).toMatch(/now:\s*\(\)\s*=>\s*this\.fxClock\(\)/);
    const updateBlock = codeBlockAfter('public update(');
    expect(updateBlock).toMatch(/this\.ephemeral\.sweep\(this\.fxClock\(\)\)/);
    // 负断言只覆盖两条接线本身：范围外的同名标识符不是回归证据。
    expect(deps).not.toMatch(/wallClock/);
    expect(updateBlock).not.toMatch(/wallClock/);
  });

  it('清房祝福排程与到期 tick 都走 fxClock，不再挂 Phaser delayedCall(400)', () => {
    const cleared = codeBlockAfter('private onRoomCleared(');
    expect(cleared).toMatch(/this\.boonSpawn\.schedule\(this\.fxClock\(\),\s*400\)/);
    expect(cleared).not.toMatch(/delayedCall\(400/);

    const room = codeBlockAfter('private updateRoom(');
    expect(room).toMatch(/this\.boonSpawn\.tick\(this\.fxClock\(\)\)/);
  });

  it('空池回退链与开门兜底留在 spawnPendingBoon 内', () => {
    const spawn = codeBlockAfter('private spawnPendingBoon(');
    expect(spawn).toMatch(/rollSpecialChoices\(P\.boon\.specialChoiceCount\)/);
    expect(spawn).toMatch(/rollBoonChoices\(P\.boon\.choiceCount\)/);
    expect(spawn).toMatch(/roomClearTimer\s*=\s*0\.45/);
    expect(spawn).toMatch(/choices\.length === 0/);
    expect(codeBlockAfter('private spawnBoonPickup(')).toMatch(/choices\.length === 0/);
  });

  it('觉醒池空回退普通池时按普通祝福生成（不继承觉醒配色/标签）', () => {
    const spawn = codeBlockAfter('private spawnPendingBoon(');
    // 起始分支由 special 决定：普通房直接抽普通池，只有 Boss 房才碰觉醒池
    expect(spawn).toMatch(
      /special\s*\?\s*this\.rollSpecialChoices\(P\.boon\.specialChoiceCount\)\s*:\s*this\.rollBoonChoices\(P\.boon\.choiceCount\)/
    );
    // 觉醒标记只可能来自特殊池真的抽到卡（空池时即为 false）
    expect(spawn).toMatch(/awakened = special && choices\.length > 0/);
    // 顺序也是语义的一部分：awakened 必须先于空池回退求值，
    // 否则回退后 choices 已非空，重排即可让「觉醒池空」被静默判成觉醒。
    const awakenedAt = spawn.indexOf('awakened = special');
    const fallbackAt = spawn.indexOf('if (special && choices.length === 0) choices');
    expect(awakenedAt, 'awakened 计算缺失').toBeGreaterThanOrEqual(0);
    expect(fallbackAt, '觉醒池空回退分支缺失').toBeGreaterThanOrEqual(0);
    expect(awakenedAt).toBeLessThan(fallbackAt);
    // 只有觉醒池空才回退一次普通池；普通房不重复抽（避免白耗随机数）
    expect(spawn).toMatch(
      /if \(special && choices\.length === 0\)\s*choices = this\.rollBoonChoices\(P\.boon\.choiceCount\)/
    );
    // 两池皆空时仍走 0.45 兜底出口，不能把门锁死
    expect(spawn).toMatch(/choices\.length === 0\) \{\s*this\.roomClearTimer = 0\.45/);
    // 生成光团传最终分类，而不是房间原始的 special
    expect(spawn).toMatch(/this\.spawnBoonPickup\(choices,\s*awakened\)/);
    expect(spawn).not.toMatch(/spawnBoonPickup\(choices,\s*special\)/);
    // 参数名与调用语义一致：分类由 awakened 承载，且无遗留默认值
    expect(sceneCode).toMatch(
      /private spawnBoonPickup\(choices: BoonDef\[\], awakened: boolean\): void/
    );
    const pickup = codeBlockAfter('private spawnBoonPickup(');
    expect(pickup).toMatch(/awakened \?/);
    expect(pickup).not.toMatch(/\bspecial\b/);
  });
});
