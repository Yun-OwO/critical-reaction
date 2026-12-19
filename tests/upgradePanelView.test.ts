import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 三选一（祝福）遮罩归位后的契约（2026-12-11，战斗 HTML UI 归位清单）。
 *
 * ## 为什么这些断言是「读源码」而不是「跑视图」
 *
 * vitest 跑在 node 环境（`tests/setup/dom-stub.ts` 只补最小桩：`createElement`
 * 返回的对象没有 `querySelector` / `append` / `classList` 的真实实现），
 * 真实 DOM 行为在这里根本无法成立。所以：
 *
 *  - **结构约定**（谁拼标记、监听几层、哪几处允许 innerHTML）在这里锁定；
 *  - **行为约定**（三张卡真的画出来、点得动、选中动画、数字键/ Esc）用
 *    `tools/browser-smoke.mjs` 这类真 Chromium 脚本验，不在这里假装验过。
 *
 * 静态断言只能证明「字面出现」，所以每一条都尽量写成**双向**（既证明该有的有、
 * 也证明不该有的没有），并把锚点收窄到具体函数/接口边界，避免误判。
 */
const ROOT = resolve(__dirname, '..');
const VIEW = readFileSync(resolve(ROOT, 'src/ui/upgradePanelView.ts'), 'utf8');
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/**
 * 剥掉块注释与行注释，只留真实代码。
 *
 * 为什么必须先剥：这个视图的 JSDoc 为了说明「原来错在哪」必然引用旧写法
 * （`card.innerHTML = ...` / `card.addEventListener(...)`），
 * 反向断言（「不得出现 X」）不剥注释就会被自己的解释性注释误伤。
 * 与 `claimsMatchImplementation.test.ts` 同一口径。
 */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const VIEW_CODE = codeOnly(VIEW);

/**
 * 三选一卡片段落的边界：`showUpgradeSelection()` 到 `closeBoonOverlay()`。
 * 卡片标记、逐卡监听、卡片 innerHTML 只可能出现在这一段里。
 */
function cardRegion(): string {
  const start = GAME.indexOf('private showUpgradeSelection(');
  expect(start, '找不到 showUpgradeSelection()，段落边界失效').toBeGreaterThan(-1);
  const end = GAME.indexOf('private closeBoonOverlay(', start);
  expect(end, '找不到 closeBoonOverlay()，段落边界失效').toBeGreaterThan(start);
  return GAME.slice(start, end);
}

/** 视图的增量写入口（`patchCard` 是类里最后一个方法，切到文件尾即可），已剥注释。 */
function patchBody(): string {
  const start = VIEW.indexOf('private patchCard(');
  expect(start, '找不到 patchCard()，增量写入口失效').toBeGreaterThan(-1);
  return codeOnly(VIEW.slice(start));
}

/** `UpgradeCardView` 的字段契约：视图只认这些字段，改动必须同步这里。 */
const FIELDS = [
  'index',
  'schoolIconSvg',
  'name',
  'levelTag',
  'rarityLabel',
  'rarityColor',
  'desc',
  'replaceHtml',
  'slotIconSvg',
  'slotName',
  'disabled',
  'schoolColor',
  'schoolGlow'
];

describe('三选一遮罩：一层委托 + 叶子 innerHTML', () => {
  it('交互只有一层委托（挂在 overlay 上，同时处理卡片与跳过）', () => {
    const adds = (VIEW_CODE.match(/addEventListener\(/g) ?? []).length;
    // 旧实现是「每张卡一个 click 闭包 + 跳过按钮 onclick 赋值」，
    // 每次开面板都新建 3~4 个闭包；归位后只允许 1 个（留 3 个的余量给未来的键盘/焦点委托）。
    expect(adds, '视图又在逐节点挂监听').toBeLessThanOrEqual(3);
    expect(adds, '视图没有任何委托监听，交互会全断').toBeGreaterThanOrEqual(1);

    // 必须挂在 overlay（而不是逐卡）上，且两条目标分支都在同一处判断
    expect(VIEW_CODE, '委托没有挂在 overlay 上').toMatch(/this\.overlay\.addEventListener\('click'/);
    expect(VIEW_CODE, '委托没有处理卡片点击').toMatch(/closest<HTMLElement>\('\.upgrade-card'\)/);
    expect(VIEW_CODE, '委托没有处理跳过按钮').toMatch(/closest<HTMLElement>\('#upgrade-skip'\)/);

    // 反向：逐卡挂监听 = 回到旧实现
    expect(VIEW_CODE, '又在逐卡挂 click').not.toMatch(/card\.addEventListener\(/);
  });

  it('innerHTML 只用于叶子（图标 / 替换提示），其余字段一律 textContent', () => {
    const lines = VIEW_CODE.split('\n');
    const writes = lines.filter((line) => /innerHTML\s*=/.test(line));
    // 5 处 = 学派图标(header) + 卡片图标 + 关键字描述 + 替换提示 + 槽位图标；
    // 每多一处都必须能说清「这是叶子」，所以上限跟着这些叶子走。
    expect(writes.length, 'innerHTML 写入点变多，说明又回到整块拼标记').toBeLessThanOrEqual(5);
    for (const line of writes) {
      // 叶子 = 调用方给好的 SVG 片段 / 提示片段 / 已转义的关键字描述；行内必须能看出是哪一类
      expect(line, `innerHTML 写在了非叶子节点上：${line.trim()}`).toMatch(/icon|replace|descHtml/i);
      expect(line, `innerHTML 被用来整块覆盖容器：${line.trim()}`).not.toMatch(/container|root\.innerHTML/);
    }

    // 文字字段必须是 textContent：参与 HTML 解析的文字一旦含 `<` 就会毁掉整张卡的发布结构
    const patch = patchBody();
    // desc 是唯一例外：关键字标记需要 innerHTML，但它只能来自调用方预转义的 descHtml，
    // 纯文本回退必须仍然走 setText（见下一条断言）
    for (const leaf of ['nameLeaf', 'rarity', 'slotName']) {
      expect(patch, `${leaf} 的文字没有走 setText/textContent`).toMatch(new RegExp(`setText\\(node\\.${leaf}`));
      expect(patch, `${leaf} 被写成了 innerHTML（应走 textContent）`).not.toMatch(new RegExp(`\\.${leaf}\\.innerHTML`));
    }

    // desc 的两条路径：有 descHtml 才写 innerHTML，否则走 textContent
    expect(patch, 'desc 的 html 分支没有被 view.descHtml 守卫').toMatch(/if \(view\.descHtml\)/);
    expect(patch, 'desc 的纯文本回退不再走 setText').toMatch(/setText\(node\.desc/);

    // 反向：不得整块清空/重建卡片容器
    expect(VIEW_CODE, '又用 innerHTML 清空卡片容器').not.toMatch(/container\.innerHTML\s*=\s*''/);
  });
});

describe('三选一遮罩：快照契约', () => {
  it('UpgradeCardView 字段齐全、顺序稳定、可空字段显式标注', () => {
    const start = VIEW.indexOf('export interface UpgradeCardView');
    const end = VIEW.indexOf('export interface UpgradeViewHandlers', start);
    expect(start, '找不到 UpgradeCardView').toBeGreaterThan(-1);
    expect(end, '找不到 UpgradeViewHandlers（接口边界失效）').toBeGreaterThan(start);
    const block = VIEW.slice(start, end);

    // 字段名与顺序：视图的增量 patch 就按这个契约读数据，缺一个就少写一处 DOM
    const declared = [...block.matchAll(/^ {2}([a-zA-Z]+):/gm)].map((m) => m[1]);
    expect(declared).toEqual(FIELDS);

    // 可空字段必须显式写 null（视图据此显隐等级标签 / 替换提示）
    expect(block).toMatch(/levelTag: string \| null;/);
    expect(block).toMatch(/replaceHtml: string \| null;/);
    expect(block).toMatch(/disabled: boolean;/);
  });

  it('快照每个字段都被视图消费；视图不读游戏状态', () => {
    const patch = patchBody();
    expect(patch.length, '找不到 patchCard（增量写入口）').toBeGreaterThan(200);
    for (const field of FIELDS) {
      // 每个字段都必须真的写进 DOM：接口里声明了却没人读，等于接线时说好的行为悄悄丢了
      expect(patch, `快照字段 ${field} 没有被写进 DOM`).toMatch(new RegExp(`view\\.${field}\\b`));
    }

    // 视图只认快照纯数据：不得 import 场景/存档/祝福定义表（否则快照就不再是唯一输入）
    const imports = VIEW_CODE.split('\n').filter((line) => /^import\s/.test(line));
    expect(imports, '视图不应有 import：数据由调用方算好后传进来').toEqual([]);
    expect(VIEW_CODE, '视图直接读了 gameState').not.toMatch(/gameState\./);
  });
});

describe('三选一遮罩：GameScene 侧收口', () => {
  it('视图覆盖旧标记的全部卡结构；接线后 GameScene 不再拼卡片（迁移闸门）', () => {
    const region = cardRegion();
    // 段落必须仍然存在：`showUpgradeSelection()` 是开面板的唯一入口，不能被顺手删掉
    expect(region.length, 'showUpgradeSelection 段落不见了').toBeGreaterThan(200);

    // ── 1) 覆盖性：旧标记里出现过的每一个卡片类名，视图都必须有 ──
    // 这一半在**接线前**就能证明「没漏搬任何一段结构」（卡片骨架是最容易漏的地方）。
    const legacyClasses = [...region.matchAll(/class="(card-[a-z-]+)"/g)].map((m) => m[1]);
    const wired = /upgradePanelView/.test(GAME) || /new UpgradePanelView\(/.test(GAME);
    if (!wired) expect(legacyClasses.length, '旧卡片标记段落里找不到 card-* 类名').toBeGreaterThan(0);
    for (const cls of legacyClasses) expect(VIEW, `视图漏搬了旧标记里的 ${cls}`).toContain(`'${cls}'`);
    // 接线后旧标记会被删掉，上面那条会退化成空循环；固定清单兜住覆盖性
    for (const cls of ['card-icon-top', 'card-name', 'card-rarity', 'card-desc', 'card-replace', 'card-slot-icon']) {
      expect(VIEW).toContain(`'${cls}'`);
    }
    // 根类名是 CSS / 音效（uiSound 的 cue 分类）/ 预热（prewarm 的替身节点）的共同锚点
    expect(VIEW, '卡片根类名丢了，.upgrade-card 的三处外部消费都会断').toContain("'upgrade-card'");
    // 容器复用（不是每次重建），否则「节点缓存」没有意义
    expect(VIEW, '视图没有接手 #upgrade-cards 容器').toContain('#upgrade-cards');

    // ── 2) 迁移闸门 ──
    // 本次交付按约束只新增文件、不动 GameScene，所以闸门此时是关着的。
    // 一旦 GameScene 引用本视图（接线），下面三条立即生效：卡片标记只能有
    // **一个**来源——旧字符串拼接留着，改文案时就会「改一处、另一处照旧」。
    if (!wired) return;
    expect(region, '接线后 GameScene 仍在拼卡片 innerHTML').not.toMatch(/card\.innerHTML\s*=/);
    expect(region, '接线后 GameScene 仍在逐卡挂 click').not.toMatch(/card\.addEventListener\(/);
    expect(region, '接线后 GameScene 仍在清空容器（应交给视图 update）').not.toMatch(/cards\.innerHTML\s*=\s*''/);
  });
});
