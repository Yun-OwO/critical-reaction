import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 帧预算守卫（对应 120fps = 8.33ms/帧）
 *
 * ## 为什么用源码断言而不是测帧率
 *
 * 本机是 SwiftShader 软件光栅（约 1.2fps），帧时间**完全不代表真机 GPU**。
 * 用户实测是 80fps（12.5ms/帧），所以这里不能用「跑起来量一下」的方式验收。
 *
 * 但**CPU 侧的成本与 GPU 无关，在同一颗 CPU 上可比**。实测（空场景）：
 *
 * | 环节 | 优化前 | 优化后 |
 * |---|---|---|
 * | renderOcclusion | 2.17ms | 0.19ms |
 * | 空场景合计 | 2.85ms | 0.002ms |
 *
 * 这些优化共同点是「**没有东西时不做功**」以及「缩小网格面积」。
 * 它们很容易被后续改动悄悄取消（比如有人把 `if (occluders.length === 0) return`
 * 删掉再补一句 fill(0)），所以把触发条件钉在源码里。
 */

const ROOT = resolve(__dirname, '..');
const OCC = readFileSync(resolve(ROOT, 'src/game/visual/OcclusionComposer.ts'), 'utf8');

describe('AO：整机无用时不上传', () => {
  it('静态网格为空且无遮蔽体时整段跳过', () => {
    const body = OCC.slice(OCC.indexOf('public render('), OCC.indexOf('private splat('));
    expect(body).toMatch(/staticGrid\.length === 0 && occluders\.length === 0/);
  });

  it('render() 开头检查 enabled（开关必须真的短路，不是只藏一帧）', () => {
    const body = OCC.slice(OCC.indexOf('public render('), OCC.indexOf('private splat('));
    expect(body.indexOf('if (!this.enabled)')).toBeLessThan(body.indexOf('const needW'));
  });
});

describe('AO：网格面积是 O(格数)，必须压住边长', () => {
  it('OcclusionComposer 的 cellSize 写死，但网格边长要压住', () => {
    const game = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
    const cellMatch = game.match(/new OcclusionComposer\(this,\s*\{\s*cellSize:\s*(\d+)/);
    expect(cellMatch, '必须写明 cellSize').not.toBeNull();
    const cellSize = Number(cellMatch![1]);
    // 内部渲染 1920×900（zoom=1 时 worldView 即世界单位）→ 网格边长 = ceil(1920/cellSize)。
    expect(Math.ceil(1920 / cellSize)).toBeLessThanOrEqual(128);
  });

  it('每帧 render 按视口中心 + 视口尺寸推导，不写死坐标', () => {
    const game = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(game).toMatch(/this\.occlusion\.render\(\s*cam\.scrollX\s*\+\s*cam\.width\s*\/\s*2/);
  });
});

