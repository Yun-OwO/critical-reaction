/**
 * 屏外指示器纯函数测试（撤离点 + 装备掉落）。
 *
 * 锁死三件事，因为它们在浏览器里只能靠截图肉眼判断：
 *   1. 视野内不出指示（否则屏幕中央会多出指向自己的箭头）；
 *   2. clamp 把目标钉在内框边缘、方向正确（四角 + 正边缘）；
 *   3. 类别 → 形状/颜色映射与容量截断（掉落/撤离不能挤掉敌人与门）。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';
import {
  ENEMY_INDICATOR_CAP,
  INDICATOR_SPECS,
  OTHER_INDICATOR_CAP,
  clampToScreenEdge,
  isInsideView,
  planOffscreenIndicators
} from '../src/game/visual/offscreenIndicators';
import type { IndicatorCandidate, ScreenRect } from '../src/game/visual/offscreenIndicators';

const W = 800;
const H = 600;
const MARGIN = 40;
const VIEW: ScreenRect = { left: 0, top: 0, right: 800, bottom: 600 };
// 视野中心 (400,300)，内框 x∈[40,760]、y∈[40,560]。

describe('isInsideView', () => {
  it('边界内为 true，边界外为 false，边缘本身算在视野内', () => {
    expect(isInsideView(400, 300, VIEW)).toBe(true);
    expect(isInsideView(0, 0, VIEW)).toBe(true);
    expect(isInsideView(800, 600, VIEW)).toBe(true);
    expect(isInsideView(-1, 300, VIEW)).toBe(false);
    expect(isInsideView(400, 601, VIEW)).toBe(false);
  });
});

describe('clampToScreenEdge', () => {
  it('屏幕右侧的目标落在右边框、纵向居中', () => {
    const p = clampToScreenEdge(5000, 300, VIEW, W, H, MARGIN);
    expect(p.x).toBeCloseTo(W - MARGIN);
    expect(p.y).toBeCloseTo(H / 2);
  });

  it('下方目标落在下边框、横向居中', () => {
    const p = clampToScreenEdge(400, -5000, VIEW, W, H, MARGIN);
    expect(p.x).toBeCloseTo(W / 2);
    expect(p.y).toBeCloseTo(MARGIN);
  });

  it('右下角目标被右边框截断（先触边的那一侧生效）', () => {
    const p = clampToScreenEdge(400 + 4000, 300 + 1000, VIEW, W, H, MARGIN);
    expect(p.x).toBeCloseTo(W - MARGIN);
    expect(p.y).toBeGreaterThan(H / 2);
    expect(p.y).toBeLessThanOrEqual(H - MARGIN + 1e-6);
  });

  it('左下角目标落在左边框、下沿在上边界内', () => {
    const p = clampToScreenEdge(-4000, 300 - 1000, VIEW, W, H, MARGIN);
    expect(p.x).toBeCloseTo(MARGIN);
    expect(p.y).toBeGreaterThanOrEqual(MARGIN);
    expect(p.y).toBeLessThan(H / 2);
  });

  it('正上方/正左方的目标不会因为除零得到 Infinity', () => {
    for (const [wx, wy] of [[400, -9999], [-9999, 300]]) {
      const p = clampToScreenEdge(wx, wy, VIEW, W, H, MARGIN);
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
  });
});

describe('INDICATOR_SPECS 形状/颜色映射', () => {
  it('撤离点 = 青色菱形', () => {
    expect(INDICATOR_SPECS.extraction.color).toBe(0x06b6d4);
    expect(INDICATOR_SPECS.extraction.diamond).toBe(true);
  });

  it('装备掉落 = 金色三角（与祝福同色，但更小）', () => {
    expect(INDICATOR_SPECS.gearDrop.color).toBe(0xfde047);
    expect(INDICATOR_SPECS.gearDrop.diamond).toBe(false);
    expect(INDICATOR_SPECS.boon.color).toBe(0xfde047);
    expect(INDICATOR_SPECS.gearDrop.size).toBeLessThan(INDICATOR_SPECS.boon.size);
  });

  it('门是菱形、敌人是三角（形状词法：菱形可离开、三角可拾取/指向）', () => {
    expect(INDICATOR_SPECS.door.diamond).toBe(true);
    expect(INDICATOR_SPECS.enemy.diamond).toBe(false);
  });
});

describe('planOffscreenIndicators', () => {
  it('视野内的目标不产生指示', () => {
    const out = planOffscreenIndicators(
      [{ kind: 'gearDrop', x: 400, y: 300 }, { kind: 'extraction', x: 100, y: 100 }],
      VIEW, W, H, MARGIN
    );
    expect(out).toEqual([]);
  });

  it('屏外的掉落/撤离各出一条，坐标已 clamp，spec 取对应类别', () => {
    const out = planOffscreenIndicators(
      [
        { kind: 'gearDrop', x: 400 + 3000, y: 300 },
        { kind: 'extraction', x: 400, y: 300 + 3000 }
      ],
      VIEW, W, H, MARGIN
    );
    const drop = out.find((i) => i.kind === 'gearDrop');
    const exit = out.find((i) => i.kind === 'extraction');
    expect(drop).toMatchObject({ x: W - MARGIN });
    expect(drop!.spec).toBe(INDICATOR_SPECS.gearDrop);
    expect(exit).toMatchObject({ y: H - MARGIN });
    expect(exit!.spec).toBe(INDICATOR_SPECS.extraction);
  });

  it('敌方预算合并计数：敌 + Boss 合计不超过 ENEMY_INDICATOR_CAP', () => {
    const enemies: IndicatorCandidate[] = Array.from({ length: ENEMY_INDICATOR_CAP + 3 }, (_, i) => ({
      kind: 'enemy', x: 5000 + i, y: 300
    }));
    const out = planOffscreenIndicators(
      [...enemies, { kind: 'boss', x: 6000, y: 300 }],
      VIEW, W, H, MARGIN
    );
    const hostile = out.filter((i) => i.kind === 'enemy' || i.kind === 'boss');
    expect(hostile.length).toBe(ENEMY_INDICATOR_CAP);
  });

  it('敌人占满预算时，掉落与撤离仍可显示（不共享敌方预算）', () => {
    const enemies: IndicatorCandidate[] = Array.from({ length: ENEMY_INDICATOR_CAP }, (_, i) => ({
      kind: 'enemy', x: 5000 + i, y: 300
    }));
    const out = planOffscreenIndicators(
      [...enemies, { kind: 'gearDrop', x: 9000, y: 300 }, { kind: 'extraction', x: 300, y: -9000 }],
      VIEW, W, H, MARGIN
    );
    expect(out.some((i) => i.kind === 'gearDrop')).toBe(true);
    expect(out.some((i) => i.kind === 'extraction')).toBe(true);
  });

  it('每类非敌方指示最多 OTHER_INDICATOR_CAP 个，且掉落先于撤离占位', () => {
    const drops: IndicatorCandidate[] = Array.from({ length: OTHER_INDICATOR_CAP + 4 }, (_, i) => ({
      kind: 'gearDrop', x: 2000 + i * 50, y: 300
    }));
    const out = planOffscreenIndicators(drops, VIEW, W, H, MARGIN);
    expect(out.filter((i) => i.kind === 'gearDrop').length).toBe(OTHER_INDICATOR_CAP);
    expect(out.filter((i) => i.kind === 'extraction').length).toBe(0);
  });

  it('输出按优先级排序：敌 → Boss → 门 → 祝福 → 掉落 → 撤离', () => {
    const out = planOffscreenIndicators(
      [
        { kind: 'extraction', x: 5000, y: 300 },
        { kind: 'gearDrop', x: 5000, y: 320 },
        { kind: 'boon', x: 5000, y: 340 },
        { kind: 'door', x: 5000, y: 360 },
        { kind: 'boss', x: 5000, y: 380 },
        { kind: 'enemy', x: 5000, y: 400 }
      ],
      VIEW, W, H, MARGIN
    );
    expect(out.map((i) => i.kind)).toEqual(['enemy', 'boss', 'door', 'boon', 'gearDrop', 'extraction']);
  });

  it('候选上的 color 覆盖类别默认色（门按房间主题）', () => {
    const out = planOffscreenIndicators(
      [{ kind: 'door', x: 5000, y: 300, color: 0xff2200 }],
      VIEW, W, H, MARGIN
    );
    expect(out[0].spec.color).toBe(0xff2200);
    expect(out[0].spec.diamond).toBe(true);
    // 覆盖不得污染共享的类别表
    expect(INDICATOR_SPECS.door.color).toBe(0x67e8f9);
  });

  it('候选顺序不影响结果（内部按优先级稳定排序）', () => {
    const a = planOffscreenIndicators(
      [{ kind: 'gearDrop', x: 5000, y: 300 }, { kind: 'enemy', x: 5000, y: 500 }],
      VIEW, W, H, MARGIN
    );
    const b = planOffscreenIndicators(
      [{ kind: 'enemy', x: 5000, y: 500 }, { kind: 'gearDrop', x: 5000, y: 300 }],
      VIEW, W, H, MARGIN
    );
    expect(a.map((i) => i.kind)).toEqual(b.map((i) => i.kind));
  });

});

/**
 * 朝向（angle）：2026-12-11 的真 bug 回归。
 *
 * 事故：UIScene 拿到规划结果后，`plot(ind.x, ind.y, …)` 又跑了一遍
 * `clampToScreenEdge(...)` 和 `atan2(屏幕坐标 - 世界视野中心)` —— 屏幕坐标被当成世界坐标，
 * 箭头方向整体跑偏、位置也被 clamp 了第二次。用户原话：「指示器的方向有些不太准」。
 * 现在方向由纯函数在世界坐标系里算好、随结果一起返回，UIScene 只负责画。
 */
describe('朝向 angle', () => {
  it('正上方的目标：朝上、落在上边框正中', () => {
    const [ind] = planOffscreenIndicators([{ kind: 'enemy', x: 400, y: -5000 }], VIEW, W, H, MARGIN);
    expect(ind.angle).toBeCloseTo(-Math.PI / 2, 6);
    expect(ind.x).toBeCloseTo(W / 2, 6);
    expect(ind.y).toBeCloseTo(MARGIN, 6);
  });

  it('四个方向的角度与屏幕落点自洽（位置必须落在 angle 指向的射线上）', () => {
    const cases = [
      { x: 400, y: -5000 },   // 上
      { x: 5000, y: 300 },    // 右
      { x: 1500, y: 1200 },   // 右下
      { x: -900, y: -300 }    // 左上
    ];
    for (const c of cases) {
      const [ind] = planOffscreenIndicators([{ kind: 'door', x: c.x, y: c.y }], VIEW, W, H, MARGIN);
      const angleFromPos = Math.atan2(ind.y - H / 2, ind.x - W / 2);
      expect(angleFromPos, `目标 ${JSON.stringify(c)} 的落点与朝向不一致`).toBeCloseTo(ind.angle, 6);
    }
  });

  it('UIScene 只画不算：不得二次 clamp/二次求角', () => {
    const src = readFileSync(resolve(__dirname, '../src/game/scenes/UIScene.ts'), 'utf8');
    const start = src.indexOf('private drawOffscreenIndicators(');
    expect(start).toBeGreaterThan(-1);
    const region = src.slice(start, start + 4200);
    // 注释里提到的旧实现不算违规：剥掉行注释再检查
    const code = region.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line)).join('\n');
    expect(code, 'UIScene 不能再调用 clampToScreenEdge（位置由纯函数给）').not.toContain('clampToScreenEdge(');
    expect(code, 'UIScene 不能再自己算 atan2（方向由纯函数给）').not.toContain('Math.atan2');
    expect(code, '必须使用规划结果里的 angle').toContain('ind.angle');
  });

  it('规格数值来自 params（改配置即生效，没有第二份副本）', () => {
    expect(INDICATOR_SPECS.enemy.size).toBe(P.indicator.enemy.size);
    expect(INDICATOR_SPECS.enemy.alpha).toBe(P.indicator.enemy.alpha);
    expect(INDICATOR_SPECS.enemy.color).toBe(P.indicator.enemy.color);
  });
});
