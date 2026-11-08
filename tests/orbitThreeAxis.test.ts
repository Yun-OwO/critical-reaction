import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 用户 m18021 第 2 条：环绕玩家的电子环要在 x/y/z 三轴旋转（电子能绕到角色身后/身前）。
 * 轨道面用第二相位 tiltPhase 缓慢进动，z 只映射为「上下偏移 + 投影缩放 + 透明度 + 深度」，
 * 仍是 R25 的 2:1 菱形等距观感（不引入真实 3D）。
 */
const SRC = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

describe('玩家卫星三轴环绕（用户 m18021 第 2 条）', () => {
  it('轨道带第二相位，并在每帧进动', () => {
    expect(SRC).toContain('tiltPhase: number;');
    expect(SRC).toContain('ring.tiltPhase += ring.tiltSpeed * dt;');
  });

  it('卫星位置含 z 分量：上下偏移 + 投影缩放 + 透明度 + 深度', () => {
    expect(SRC).toContain('const zOff = Math.sin(ring.tiltPhase + satIndex * ORBIT_Z_PHASE_STEP)');
    expect(SRC).toContain('+ zOff * ORBIT_Z_Y_RATIO');
    expect(SRC).toContain('const a = sat.alpha * (0.75 + 0.25 * (1 + zN));');
    expect(SRC).toContain('setDepth(p.z + zOff > 0');
  });

  it('三条环的进动方向/速度各不相同（不同拍）', () => {
    const from = SRC.indexOf('const configs = [');
    const cfg = SRC.slice(from, SRC.indexOf('];', from));
    expect((cfg.match(/tiltSpeed:/g) ?? []).length).toBe(3);
    expect(cfg).toContain('tiltSpeed: -0.27');
  });

  it('投影仍是二维旋转矩阵（z 只作数据，不引入透视）', () => {
    expect(SRC).toContain('this.projTmp.z = z1;');
    expect(SRC).not.toContain('projectOrbit(ring, angle, tilt');
  });
});
