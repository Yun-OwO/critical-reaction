/**
 * 冲刺与切态的三条手感规则（用户 2026-12-12）：
 *
 *  1. 第一段冲刺的收尾减速 = 1s；第二段按下时**打断**它（不叠加）；
 *  2. 第二段冲刺触发 0.3s 的慢放（与切换氧化/还原同一套 timeWarp）；
 *  3. 切换氧化/还原时周围弹出 5–10 片三角碎片，切态完成时吸回角色、
 *     沉到本体之后被挡住再消失。
 *
 * 这些规则一半在配置里（时长/形状），一半在代码里的接线顺序（打断、深度）。
 * 两边都钉住，避免「配置改了但没人读」或「接线被重构掉」。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';
import { planModeShards } from '../src/game/visual/modeShards';

const SCENE = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8');

/** 去掉注释：注释里提到词法不算接线（否则解释文字会把守卫卡死）。 */
const CODE = SCENE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * 从 doDash 里截取一段，用于局部断言。
 * 端点用**原文**（SCENE）定位再剥注释：先剥注释的话，end 标记本身（一行注释）就消失了。
 */
function doDashBody(): string {
  const start = SCENE.indexOf('private doDash(): void {');
  const end = SCENE.indexOf('private ', SCENE.indexOf('if (isSecondDash) {', start));
  const slice = start >= 0 && end > start ? SCENE.slice(start, end) : '';
  return slice.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('第一段冲刺减速与打断', () => {
  it('配置：一段 / 二段各自的收尾时长（都 > 0）', () => {
    expect(P.dash.exitBlendSec).toBeGreaterThan(0);
    expect(P.dash.secondExitBlendSec).toBeGreaterThan(0);
    // 二段是「空爆」要急收：二段收尾不长于一段
    expect(P.dash.secondExitBlendSec).toBeLessThanOrEqual(P.dash.exitBlendSec);
  });

  it('doDash 按段选收尾时长，并在同一帧清掉上一段的减速（不叠加）', () => {
    const body = doDashBody();
    expect(body, 'doDash 找不到按段选收尾时长').toMatch(
      /this\.dashExitBlendSec = isSecondDash \? P\.dash\.secondExitBlendSec : P\.dash\.exitBlendSec/
    );
    expect(body, 'doDash 必须把上一段的 dashExitTimer 清零').toMatch(/this\.dashExitTimer = 0;/);
    // 清零必须发生在设置新时长的同一段里（顺序：先选时长，再清零计时）
    expect(body.indexOf('this.dashExitBlendSec = isSecondDash')).toBeLessThan(
      body.indexOf('this.dashExitTimer = 0;')
    );
  });

  it('加速段被截到运动窗口之内（否则峰值永远到不了 → 「没有速度变化」）', () => {
    const body = doDashBody();
    expect(body, '加速段必须按 min(rampInSec, motionSec) 截断').toMatch(
      /this\.dashRampSec = Math\.min\(P\.dash\.rampInSec, dashMotion\)/
    );
    // 速度剖面读本段加速时长（不是全局 rampInSec）
    expect(CODE).toMatch(/const ramp = this\.dashRampSec;/);
    expect(CODE, '剖面里不该再直接读 P.dash.rampInSec').not.toMatch(/const ramp = P\.dash\.rampInSec/);
    // 用户把 ramp 调到比 motion 长：截断后必须 ≤ motionSec
    expect(Math.min(P.dash.rampInSec, P.dash.motionSec)).toBeLessThanOrEqual(P.dash.motionSec);
  });

  it('速度剖面读的是「本段」时长，而不是全局常量', () => {
    expect(CODE).toMatch(/this\.dashExitTimer = speedNow > maxVel \? this\.dashExitBlendSec : 0/);
    expect(CODE).toMatch(/const blend = Math\.max\(0\.001, this\.dashExitBlendSec\)/);
  });
});

describe('第二段冲刺慢放', () => {
  it('配置：总时长 300ms（rampIn + hold + rampOut）', () => {
    const w = P.dash.secondWarp;
    expect(w.rampInMs + w.holdMs + w.rampOutMs).toBe(300);
    expect(w.scale).toBeGreaterThan(0);
    expect(w.scale).toBeLessThan(1);
    expect(typeof w.includePlayer).toBe('boolean');
  });

  it('二段冲刺表现里真的按配置调用了 timeWarp.burst（没有另写一套数值）', () => {
    const body = doDashBody();
    expect(body, '二段冲刺没有触发慢放').toMatch(/this\.fxKit\?\.timeWarp\.burst\(/);
    expect(body).toMatch(/const warp = P\.dash\.secondWarp;/);
    expect(body).toMatch(/scale: warp\.scale/);
    expect(body).toMatch(/includePlayer: warp\.includePlayer/);
    // 旧实现的「极短慢放」硬编码（0.6 / 80ms）不该再残留成第二个 burst——
    // burst 是「最后一次调用为准」，两个并存会让后写的那个把 0.3s 覆盖掉。
    expect(CODE, '二段冲刺里不该再有第二个写死数值的 burst').not.toMatch(/scale: 0\.6, holdMs: 80/);
    expect(body.match(/timeWarp\.burst\(/g) ?? [], '二段只允许一个 burst').toHaveLength(1);
  });
});

describe('切态三角碎片', () => {
  it('数量恒在 5–10 片之间', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const rng = mulberry32(seed);
      const shards = planModeShards(rng);
      expect(shards.length).toBeGreaterThanOrEqual(P.fx.modeShards.countMin);
      expect(shards.length).toBeLessThanOrEqual(P.fx.modeShards.countMax);
    }
  });

  it('碎片围成一圈（角度分布到整圈），半径与尺寸落在配置区间内', () => {
    const shards = planModeShards(mulberry32(42));
    const angles = shards.map((s) => ((s.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2));
    expect(Math.min(...angles)).toBeLessThan(Math.PI / 2);
    expect(Math.max(...angles)).toBeGreaterThan(Math.PI);
    for (const s of shards) {
      expect(s.startRadius).toBe(P.fx.modeShards.radiusStart);
      expect(s.endRadius).toBeGreaterThan(P.fx.modeShards.radiusEnd * 0.7);
      expect(s.endRadius).toBeLessThanOrEqual(P.fx.modeShards.radiusEnd);
      // 三角形顶点：3 组坐标 = 6 个数
      expect(s.points).toHaveLength(6);
      const size = Math.hypot(s.points[0], s.points[1]);
      expect(size).toBeGreaterThanOrEqual(P.fx.modeShards.sizeMin - 1e-6);
      expect(size).toBeLessThanOrEqual(P.fx.modeShards.sizeMax + 1e-6);
    }
  });

  it('吸回时沉到角色本体之后（深度偏移为负）', () => {
    expect(P.fx.modeShards.depthOffset).toBeLessThan(0);
    const shards = planModeShards(mulberry32(7));
    for (const s of shards) expect(s.depthOffset).toBe(P.fx.modeShards.depthOffset);
  });

  it('接线：用三角形、先飞出再吸回，吸回时改深度', () => {
    const start = CODE.indexOf('private spawnModeShards(');
    const end = CODE.indexOf('private createExtractionZone(', start);
    const body = start >= 0 && end > start ? CODE.slice(start, end) : '';
    expect(body, '找不到 spawnModeShards').not.toBe('');
    expect(body, '碎片必须是三角形').toMatch(/this\.add\.triangle\(/);
    expect(body, '必须用纯规划器生成碎片').toMatch(/planModeShards\(/);
    // 吸回阶段：先沉到本体之后（behindDepth），再收缩消失
    expect(body).toMatch(/const behindDepth = this\.player\.depth \+ cfg\.depthOffset/);
    expect(body, '吸回前必须把深度改成本体之后').toMatch(/shard\.setDepth\(behindDepth\)/);
    expect(body, '吸回结束时必须销毁').toMatch(/onComplete: \(\) => shard\.destroy\(\)/);
    // 旧的方块爆发不该再调用（避免两套切态特效并存）
    expect(CODE).not.toMatch(/this\.spawnModeBurst\(/);
  });
});

/** 确定性随机源（测试里不该依赖 Math.random）。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
