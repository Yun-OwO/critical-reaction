import { describe, expect, it } from 'vitest';
import { EXTRACTION_DEFS, INSTRUMENT_OFFERS } from '../src/game/data/rooms';
import { ICON_PATHS } from '../src/game/visual/iconPaths';

/**
 * 「图标字段必须是 ICON_PATHS 的 key」这条约束的硬锁（R21）。
 *
 * 为什么需要：撤离点曾把汉字（'门'/'水'）写进 `ExtractionDef.icon`，再由
 * `GameScene.extractionLabel()` 拼进 Phaser text —— 字体子集里没有的字符会
 * 静默回退系统字体，不报错、只在不同设备上长得不一样。类型收窄成 `IconName`
 * 只在编译期管得住手写字面量；这两个断言把运行期数据也钉住。
 */

/** CJK 统一表意文字（含扩展 A）。 */
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;

/**
 * 把两张表统一成「表名 / 条目标识 / icon」的扁平列表，让同一约束只写一遍。
 * 注意：不能用 `expect(ICON_PATHS).toHaveProperty(icon)` —— 含 `.` 的键
 * 会被当成路径解析，且它走原型链；必须用 hasOwnProperty 才是真正的 key 检查。
 */
const iconRows: { table: string; id: string; icon: string }[] = [
  ...Object.values(EXTRACTION_DEFS).map((def) => ({ table: 'EXTRACTION_DEFS', id: def.id, icon: def.icon })),
  ...INSTRUMENT_OFFERS.map((offer) => ({ table: 'INSTRUMENT_OFFERS', id: offer.id, icon: offer.icon }))
];

const label = (row: { table: string; id: string; icon: string }) => `${row.table}.${row.id} 的图标 ${row.icon}`;

describe('图标 id 契约', () => {
  it('两张表非空（防止空转通过）', () => {
    expect(iconRows.length).toBeGreaterThan(0);
  });

  it('两张表的 icon 都是 ICON_PATHS 的自有 key', () => {
    for (const row of iconRows) {
      expect(
        Object.prototype.hasOwnProperty.call(ICON_PATHS, row.icon),
        `${label(row)} 不在 ICON_PATHS`
      ).toBe(true);
    }
  });

  // 字符集契约只排除 CJK：icon 指向的是 ICON_PATHS 的自有 key（上一用例已锁），
  // 键名本身允许连字符，禁止它只会比真实契约更严、挡住合法的烘焙图标键。
  it('两张表的 icon 一律无 CJK', () => {
    for (const row of iconRows) {
      expect(CJK.test(row.icon), `${label(row)} 是汉字`).toBe(false);
    }
  });
});
