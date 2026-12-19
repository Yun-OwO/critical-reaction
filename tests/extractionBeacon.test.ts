import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 撤离立柱的 2.5D 重绘（用户 2026-11-29「撤离点的纹理未重绘成 2.5D 风格」）。
 *
 * 关键不是「画得更多」，而是**混合模式**：原实现整根柱子是一个
 * `setBlendMode(ADD)` 的 Graphics，ADD 只能往上加光——暗面会被压平，
 * 所有面亮度相同，远看就是「地上一张贴纸」。所以：
 * 1. 实体层必须走 NORMAL（默认），五阶明暗梯度才有意义；
 * 2. 发光层单独一个 ADD Graphics，只负责通道里的光；
 * 3. 梯度从撤离点**自己的颜色**推（不能混白，否则类型色被洗成灰）。
 */
const ROOT = resolve(__dirname, '..');
const SRC = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

function slice(start: string, end: string): string {
  const i = SRC.indexOf(start);
  const j = SRC.indexOf(end, i + start.length);
  return i >= 0 && j > i ? SRC.slice(i, j) : '';
}

describe('撤离立柱 2.5D', () => {
  it('实体层不再用 ADD，发光层单独一层', () => {
    const create = slice('private createExtractionZone(', 'private paintExtractionBeacon');
    expect(create).toContain('this.extractBeacon = this.add.graphics().setDepth(4);');
    expect(create, '实体层不能挂 ADD').not.toMatch(/extractBeacon\s*=\s*this\.add\.graphics\(\)[\s\S]{0,80}setBlendMode\(Phaser\.BlendModes\.ADD\)/);
    expect(create).toMatch(/this\.extractGlow = this\.add\.graphics\(\)\.setDepth\(5\)\.setBlendMode\(Phaser\.BlendModes\.ADD\)/);
    // 呼吸只作用在发光层
    expect(create).toMatch(/targets:\s*this\.extractGlow,\s*\n\s*alpha:/);
  });

  it('五阶梯度从撤离点自身颜色推导，且不混白', () => {
    const paint = slice('private paintExtractionBeacon', 'private extractionLabel');
    expect(paint).toContain('const tone = (t: number): number => {');
    // 暗端近黑、亮端只提亮 42%（混白会把类型色洗掉）
    expect(paint).toMatch(/0x040a12/);
    expect(paint).toMatch(/\(k - 0\.5\) \* 2 \* 0\.42/);
    expect(paint).toContain('ValueToColor(color)');
  });

  it('有基座（菱形顶面 + 两个侧面）与立起来的拱门', () => {
    const paint = slice('private paintExtractionBeacon', 'private extractionLabel');
    // 基座：顶面 + 左右侧面 + 厚度
    expect(paint).toMatch(/const thick = 26;/);
    expect(paint).toMatch(/顶面（受光）/);
    expect(paint).toMatch(/左侧面（最暗）/);
    expect(paint).toMatch(/右侧面（中间调）/);
    // 拱门：背板厚度 + 正面 + 内凹口部
    expect(paint).toMatch(/背板（厚度，最暗）/);
    expect(paint).toMatch(/通道口（内凹）/);
    expect(paint).toMatch(/亮边/);
  });

  it('换房清理时两层引用都置空（避免对已销毁对象重绘）', () => {
    expect(SRC).toMatch(/this\.extractBeacon = null;\s*\n\s*this\.extractGlow = null;/);
  });
});
