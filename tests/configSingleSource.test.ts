import { describe, expect, it } from 'vitest';
import { P } from '../src/config/params';
import { NAMED_CONST_ALLOWLIST, findNamedConstLiterals, scanSources } from '../scripts/config-audit.mjs';

/**
 * 「数值只有一个真源」的回归门禁（第 1 批：UI 之外的数值）。
 *
 * 2026-12-07 之前，25 个文件各自持有自己的手感数字：旋斩节拍在 GameScene、
 * BGM 低通在 BgmManager、残渣寿命在 DeathResidue…… 改一个要开四个文件，
 * 横向比较两个数字更是无从下手。迁到 `src/config/params.ts` 只是第一步；
 * **防止数字长回去**才是这条测试的存在意义。
 *
 * 三条断言各管一件事：
 *   1. 配置本身健康（冻结、叶子都是有限数、分组齐全）；
 *   2. 决定性数值不许再以字面量形式出现在业务代码里（`const X = 169;` 这种）；
 *   3. 内联数字有棘轮：数值最多的几个文件**只能持平或下降**，涨了就得说明理由。
 */
describe('数值单一真源', () => {
  it('配置被冻结且叶子都是有限数（运行期不会被谁偷偷改）', () => {
    // 分组可以嵌套一层（如 `indicator.enemy.size`）：用户要求「类 JSON」的伪常量形状，
    // 所以这里递归校验，而不是只允许扁平键。
    const walk = (path: string, node: unknown): void => {
      expect(typeof node, `${path} 必须是对象或数字`).not.toBe('undefined');
      if (typeof node === 'number') {
        expect(Number.isFinite(node), `${path} 不是有限数`).toBe(true);
        return;
      }
      // 布尔开关（progression.loseCarriedSamplesOnDeath）与展示文案（reaction.milestones[].label）
      // 同样是配置的一部分：数值与它的文案必须同源，否则改数值会留下对不上的飘字
      if (typeof node === 'boolean' || typeof node === 'string') return;
      // null 是「无限制」的显式写法（例如撤离点的 maxTemperature）
      if (node === null) return;
      // 数组也是合法配置（升级花费表、反应里程碑表）：递归校验每个元素
      if (Array.isArray(node)) {
        node.forEach((item, i) => walk(`${path}[${i}]`, item));
        return;
      }
      expect(typeof node, `${path} 必须是对象、数组或数字`).toBe('object');
      expect(Object.isFrozen(node), `${path} 分组必须冻结`).toBe(true);
      for (const [key, leaf] of Object.entries(node as Record<string, unknown>)) walk(`${path}.${key}`, leaf);
    };
    for (const [group, value] of Object.entries(P)) walk(group, value);
  });

  it('决定性数值不再以字面量形式写死（UI 目录留待第 2 批）', () => {
    const violations = findNamedConstLiterals(undefined, NAMED_CONST_ALLOWLIST, { scope: 'non-ui' });
    const detail = violations.map((v) => `${v.file}:${v.line} ${v.name} = ${v.value}`).join('\n  ');
    expect(
      violations,
      `以下常量应迁入 src/config/params.ts（或在 config-audit.mjs 的白名单里写明原因）：\n  ${detail}`
    ).toEqual([]);
  });

  it('关键手感数值与既有验收口径一致（改配置等于改手感，必须过这里）', () => {
    // 2026-12-10 用户调整 params 后重新基线：这里的数字就是当前口径。
    // 战斗节奏
    expect(P.combat.spinSlashIntervalMs).toBeGreaterThan(0);
    expect(P.combat.spinSlashSweepMs).toBeGreaterThan(P.combat.spinSlashIntervalMs);
    expect(P.combat.spinSlashIframeSec).toBeLessThan(P.combat.specialChargeSec);
    expect(P.combat.specialChargeSec).toBeLessThan(P.combat.baseAttackIntervalSec * P.combat.weaponCooldownMultMelee);
    expect(P.combat.electronPairLifetimeSec).toBeCloseTo(1, 3);
    // 经济
    expect(P.economy.baseBagCapacity).toBe(150);
    expect(P.economy.bagUpgradeAmount).toBe(50);
    expect(P.economy.bagUpgradeCost).toBe(6);
    expect(P.economy.carriedGearCapacity).toBe(8);
    expect(P.economy.orbitCapacity).toBe(8);
    expect(P.economy.chargePerElectron).toBe(100);
    // 房间几何（门的宽高与图标尺寸被多处读取，改动会整体错位）
    expect(P.world.roomIconSize).toBe(70);
    expect(P.world.gateW).toBe(132);
    expect(P.world.gateH).toBe(234);
    expect(P.world.extractW).toBe(168);
    expect(P.world.extractH).toBe(264);
    // 音频（用户 2026-11-28 口径：1200Hz / Q1.2 / 0.5s）
    expect(P.audio.bgmVolume).toBeCloseTo(0.3, 3);
    // 用户 2026-12-11 把截止从 3000 调到 6000：只锁「低于旁路、落在可听区间」
    expect(P.audio.lowpassCutoffHz).toBeGreaterThan(1000);
    expect(P.audio.lowpassCutoffHz).toBeLessThan(P.audio.lowpassBypassHz);
    expect(P.audio.lowpassBypassHz).toBe(20000);
    expect(P.audio.lowpassQ).toBeCloseTo(1.2, 3);
    expect(P.audio.lowpassRampSec).toBeCloseTo(0.42, 3);
    // 手感
    expect(P.feedback.attackBufferSec).toBeCloseTo(0.08, 3);
    expect(P.feedback.dashBufferSec).toBeCloseTo(0.1, 3);
    expect(P.feedback.lightHitStopSec).toBeCloseTo(0.08, 3);
    expect(P.feedback.heavyHitStopSec).toBeCloseTo(0.16, 3);
    // 残渣上限（连杀回收口径由 artPolishR1 测试锁住）
    expect(P.fx.residueMaxActive).toBe(60);
    // 地板存在感（2026-12-21 用户：淡化地板）
    expect(P.world.deck.battleAlpha).toBeLessThan(0.6);
    expect(P.world.deck.lobbyAlpha).toBeLessThan(0.6);
  });

  it('内联数字棘轮：热点文件只能持平或下降（涨了就说明有人绕过配置）', () => {
    // 基线 = 2026-12-07 第 1 批迁移完成时的实测值。
    // 合法下降（把数字迁进配置或删掉代码）后请同步调低这里；上涨必须先说服自己。
    const BASELINE: Record<string, number> = {
      'src/game/scenes/GameScene.ts': 4107,
      'src/game/visual/Stations.ts': 645,
      'src/game/scenes/UIScene.ts': 583,
      'src/game/scenes/LobbyScene.ts': 275,
      'src/game/data/rooms.ts': 107
    };
    const { inline } = scanSources(undefined, { scope: 'non-ui' });
    const grew: string[] = [];
    for (const [file, budget] of Object.entries(BASELINE)) {
      const now = inline.find((f) => f.file === file)?.count ?? 0;
      if (now > budget) grew.push(`${file}: ${now} > 基线 ${budget}`);
    }
    expect(grew, `这些文件的内联数字变多了：\n  ${grew.join('\n  ')}`).toEqual([]);
  });
});
