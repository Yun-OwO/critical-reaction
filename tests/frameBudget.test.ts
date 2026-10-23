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
 * 但**CPU 侧的成本与 GPU 无关，在同一颗 CPU 上可比**。实测（满载 800 微粒）：
 *
 * | 环节 | 优化前 | 优化后 |
 * |---|---|---|
 * | accumulateDensity | 3.41ms | 0.36ms |
 * | composite | 2.85ms | 0.33ms |
 * | sync | 1.37ms | 0.15ms |
 * | renderOcclusion | 2.17ms | 0.19ms |
 * | 空场景三者合计 | 2.85ms | 0.002ms |
 *
 * 这些优化共同点是「**没有东西时不做功**」以及「缩小网格面积」。
 * 它们很容易被后续改动悄悄取消（比如有人把 `if (parts.length === 0) return`
 * 删掉再补一句 fill(0)），所以把触发条件钉在源码里。
 */

const ROOT = resolve(__dirname, '..');
const VAPOR = readFileSync(resolve(ROOT, 'src/game/fx/VaporRenderer.ts'), 'utf8');
const OCC = readFileSync(resolve(ROOT, 'src/game/visual/OcclusionComposer.ts'), 'utf8');

describe('云雾：空场景不得做功', () => {
  it('accumulateDensity 在粒子数为 0 时提前返回，且不 fill(0)', () => {
    const body = VAPOR.slice(VAPOR.indexOf('public accumulateDensity('), VAPOR.indexOf('public composite('));
    expect(body).toMatch(/if \(parts\.length === 0\) return;/);
    // fill(0) 必须出现在 early-return **之后**（否则空场景照样清屏）
    const retAt = body.indexOf('if (parts.length === 0) return;');
    const fillAt = body.indexOf('this.grid.fill(0)');
    expect(fillAt).toBeGreaterThan(retAt);
  });

  it('composite 在没有投影粒子时整段跳过', () => {
    const body = VAPOR.slice(VAPOR.indexOf('public composite('));
    expect(body).toMatch(/if \(this\.activeParticles === 0\)/);
    expect(body).toContain('this.hasDensity = false');
  });

  it('sync 无粒子时只处理上一帧用过的精灵，不遍历全池', () => {
    const body = VAPOR.slice(VAPOR.indexOf('public sync('), VAPOR.indexOf('public accumulateDensity('));
    expect(body).toMatch(/if \(parts\.length === 0\)/);
    expect(body).toContain('this.visibleCount');
  });

  it('sync 走字段直写，不用 set*()（6400 次 setter ≈ 1.2ms/帧）', () => {
    const body = VAPOR.slice(VAPOR.indexOf('public sync('), VAPOR.indexOf('public accumulateDensity('));
    // 非成员访问形式的 setXxx 调用
    expect(body).not.toMatch(/\bsp\.set(Position|Scale|Tint|Alpha)\(/);
    expect(body).toMatch(/sp\.x = p\.x/);
    expect(body).toMatch(/sp\.tintTopLeft = tint/);
  });
});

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

describe('网格面积：云雾/AO 都是 O(格数)，必须压住边长', () => {
  it('云雾网格边长随视口收敛到 ≤ 128', () => {
    // span 不再写死。此前写死 560（总边长 1120，按「960 宽」估的），
    // 但内部渲染分辨率其实是 1920×900、zoom=1 时 worldView 就是 1920×900
    // 世界单位 —— 1120 只罩住画面中间约 58%，两侧完全没有雾，
    // 这正是「云雾效果不明显」的一部分原因。
    //
    // 现在 span = max(worldView.w, worldView.h)/2 × 1.1 = 1056，
    // 网格 = ceil(2×1056/cellSize)。cellSize 18 → 118；真机标定后改 24 → 88
    // （格数 13924 → 7744，累积/模糊/写像素三处成本同步下降）。
    // 上界取 128 留一点余量；更重要的约束是下面那条：
    // **必须由 worldView 推导，不能写死**。
    const game = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
    // 只看**每帧那次** resize（构造期 create() 里还有一次，参数不同）。
    const perFrame = game.slice(game.indexOf('this.vaporRenderer.resize('));
    const perFrameBody = perFrame.slice(0, perFrame.indexOf('}));'));
    const cellMatch = perFrameBody.match(/cellSize:\s*(\d+)/);
    expect(cellMatch, '必须写明 cellSize').not.toBeNull();
    const cellSize = Number(cellMatch![1]);
    // span 1056 时网格边长 = ceil(2112 / cellSize)
    expect(Math.ceil(2112 / cellSize)).toBeLessThanOrEqual(128);
    expect(game).toMatch(/span:\s*Math\.max\([\s\S]*?worldView\.width[\s\S]*?worldView\.height[\s\S]*?\)\s*\/\s*2\s*\*\s*1\.1/);
    // 每帧的 resize 不允许写死 span 数字（构造期那一处不算，
    // 它在 create() 里立刻被第一次 resize 覆盖）。
    expect(perFrameBody).not.toMatch(/span:\s*\d{3,}/);
  });
});
