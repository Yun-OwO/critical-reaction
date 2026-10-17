import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AO_DEPTH, SHEEN_DEPTH } from '../src/game/visual/OcclusionComposer';

const ROOT = resolve(__dirname, '..');
const SRC = readFileSync(resolve(ROOT, 'src/game/visual/OcclusionComposer.ts'), 'utf8');
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/**
 * 共享 AO 合成层（规格 T07 / §E3）
 *
 * 规格明确禁止「给每个 sprite 独立高成本 filter」，所以这一层必须是
 * **一张** MULTIPLY 精灵，而不是每物体一个滤镜。以下断言锁住这个结构选择。
 */
describe('共享 AO 合成层', () => {
  it('遮蔽层用 MULTIPLY 压暗（黑色 ADD 只会加亮）', () => {
    // 曾经把「AO 遮蔽」与「材质高光带」塞进同一个精灵：AO 每帧往 aoTex 写 alpha，
    // 而 setMaterial() 又把精灵纹理换成静态高光贴图 —— AO 于是永远看不见。
    // 现在固定两张精灵：aoSprite 只能 MULTIPLY，ADD 只允许出现在高光带上。
    // aoSprite 的声明跨多行（`.setBlendMode` 在下一行），按声明块取而不是按单行
    const aoBlock = SRC.slice(SRC.indexOf('this.aoSprite ='), SRC.indexOf('this.sheenSprite ='));
    expect(aoBlock.length).toBeGreaterThan(0);
    expect(aoBlock).toContain('Phaser.BlendModes.MULTIPLY');
    expect(aoBlock).not.toContain('Phaser.BlendModes.ADD');
    expect(SRC).toMatch(/sheenSprite[\s\S]{0,120}?Phaser\.BlendModes\.ADD/);
  });

  it('AO 与高光带是两张精灵，各自持有纹理（不互相覆盖）', () => {
    expect(SRC).toContain('private readonly aoSprite');
    expect(SRC).toContain('private readonly sheenSprite');
    // setMaterial 只碰 sheenSprite
    const body = SRC.slice(SRC.indexOf('public setMaterial('));
    const end = body.indexOf('public setSheenVisible(');
    expect(body.slice(0, end)).toContain('sheenSprite.setTexture');
    expect(body.slice(0, end)).not.toContain('aoSprite.setTexture');
  });

  it('AO 层深度夹在地面(0)与地面光池(1)之间', () => {
    // 结构上保证「灯芯不被 AO 涂黑」：发光层在绘制顺序上位于 AO 之上
    expect(AO_DEPTH).toBeGreaterThan(0);
    expect(AO_DEPTH).toBeLessThan(1);
    expect(SHEEN_DEPTH).toBeGreaterThan(AO_DEPTH);
    expect(SHEEN_DEPTH).toBeLessThan(1);
  });

  it('只有两张精灵，且不逐物体挂 filter', () => {
    const images = SRC.match(/this\.scene\.add\s*\n?\s*\.image\(/g) ?? [];
    expect(images.length).toBe(2); // AO 一张 + 高光带一张，不随物体数增长
    expect(SRC).not.toMatch(/\.filters\.internal\.add|\.filters\s*=\s*\[/);
  });

  it('发光体由 shouldOccludeEmissive 统一剔除，规则只有一处', () => {
    expect(SRC).toContain('shouldOccludeEmissive');
    // 只保留一次**调用**（import 那行本身不是调用）：规则一处，不在别处另写 emissive 判断
    const body = SRC.slice(SRC.indexOf('export class'));
    const calls = body.match(/shouldOccludeEmissive\(/g) ?? [];
    expect(calls.length).toBe(1);
  });

  it('静态 AO 只在房间生成时烘焙一次（bakeRoom 不是每帧调用）', () => {
    expect(SRC).toContain('bakeRoom(');
    // render() 内部不得再调 bakeRoom（否则每帧重烘全房间，成本随房间面积线性增长）
    const renderBody = SRC.slice(SRC.indexOf('public render('));
    expect(renderBody).not.toContain('bakeRoom(');
  });

  it('遮蔽峰值低时跳过上传并隐藏精灵（不为全黑贴图每帧付上传成本）', () => {
    expect(SRC).toMatch(/if \(peak <= 0\.002\)/);
    expect(SRC).toContain('setVisible(false)');
  });
});

describe('GameScene 接线', () => {
  it('每帧调用一次 renderOcclusion', () => {
    expect(GAME).toContain('this.renderOcclusion();');
    const calls = GAME.match(/this\.renderOcclusion\(\);/g) ?? [];
    expect(calls.length).toBe(1);
  });

  it('地形块烘进静态 AO，只烘 collidable（装饰不该挡光）', () => {
    expect(GAME).toMatch(/bakeRoom\([\s\S]{0,220}?collidable/);
  });

  it('每帧只收集贴地实体，不收集发光层', () => {
    const body = GAME.slice(GAME.indexOf('private renderOcclusion()'), GAME.indexOf('private cameraShake('));
    expect(body).toContain('this.player');
    expect(body).toContain('this.enemies');
    // 不得把光池/光晕塞进遮蔽体
    expect(body).not.toContain('playerLightPool');
    expect(body).not.toContain('playerHexHalo');
  });
});
