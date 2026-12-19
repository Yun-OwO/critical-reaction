/**
 * 特殊名词词典（2026-12-12 用户：「像杀戮尖塔一样，显示特殊名词的详细解释」）。
 *
 * ## 为什么需要它
 *
 * 卡面上的文案被「压缩」过：`夺取 3 颗电子` 里，`夺取` 意味着「抵消敌人一颗轨道电子并转成蓄力」，
 * 而这句话在卡面上放不下。杀戮尖塔的做法是给关键字加下划线 + 悬停解释 —— 卡面保持短，
 * 细节按需展开。这里就是那份词典。
 *
 * ## 规矩
 *
 * 1. **名词必须真的在代码里存在**：`tests/keywordText.test.ts` 会校验每个词至少出现在
 *    一处祝福/遗物/染料的文案里，避免词典里堆没人看得到的词条。
 * 2. **解释要能被验证**：写的是机制（数值、结算顺序），不是气氛描写。数字尽量引用 params 的语义。
 * 3. **匹配按最长优先**：`价电子上限` 优先于 `价电子`，避免把一个词切碎成两段。
 */

export interface KeywordDef {
  /** 稳定标识：渲染成 `data-kw="<id>"`，测试与工具提示都按它索引。 */
  id: string;
  /** 卡面上会被自动加下划线的词。 */
  name: string;
  /** 悬停/点按后展开的完整解释。 */
  detail: string;
}

export const KEYWORDS: readonly KeywordDef[] = [
  {
    id: 'charge',
    name: '电荷',
    detail: '生命的最小单位。一颗价电子由 100 点电荷组成：受击先扣当前这颗电子的电荷，扣光才失去整颗价电子。'
  },
  {
    id: 'valence',
    name: '价电子',
    detail: '你同时持有的电子层数。生命上限 = (价电子数 − 1) × 100 + 当前电荷；最后 1 颗价电子失守即熔毁（本局结束）。'
  },
  {
    id: 'free-electron',
    name: '自由电子',
    detail: '特殊攻击的燃料，也是商人交易用的硬通货。它不参与生命结算，掉光不会死。'
  },
  {
    id: 'oxidize',
    name: '氧化',
    detail: '进攻态：攻击以「夺取」结算——把敌人轨道上的电子打成电子对飞散，散掉的电子转成你的蓄力值。'
  },
  {
    id: 'reduce',
    name: '还原',
    detail: '防守态：攻击改为「注入」——给敌人补电子，填满容量后触发惰化。还原态不造成夺取，但升温压力更低。'
  },
  {
    id: 'steal',
    name: '夺取',
    detail: '让敌人失去一颗轨道电子。敌人血量以电子计：一颗轨道电子 ≈ 一次普通攻击的三倍伤害。'
  },
  {
    id: 'pressure',
    name: '压制压力',
    detail: '把伤害换算成「额外夺取电子」的折算率。每 1 颗电子的夺取需要攒满 100% 压力，不足一颗的部分按概率结算（随机种子确定，读档不会变）。'
  },
  {
    id: 'crit',
    name: '暴击',
    detail: '本作的暴击不是伤害倍率，而是「额外夺取一层电子」。暴击伤害类加成作用在这层额外夺取上。'
  },
  {
    id: 'shield',
    name: '护盾',
    detail: '吸收伤害的电荷层，先于价电子扣除。停止获取后每秒自然衰减 2 点；1.2 秒内同一来源重复获取收益减半。'
  },
  {
    id: 'overload',
    name: '过载',
    detail: '温度达到 60° 进入过载：每秒自损 0.4 点生命，但造成的伤害 ×1.25。冲线瞬间有 2.5 秒宽限期让你切回还原或撤离。'
  },
  {
    id: 'burn',
    name: '燃烧',
    detail: '点燃类效果的持续伤害：每秒夺取 1 颗电子，持续秒数随祝福强化等级提升。'
  },
  {
    id: 'acid',
    name: '酸蚀',
    detail: '减速 50% 持续 2 秒，并在持续时间内每秒额外夺取 1 颗电子。'
  },
  {
    id: 'stun',
    name: '眩晕',
    detail: '目标停止移动与攻击，但仍可被夺取。对 Boss 的持续时间按 Boss 抗性折算。'
  },
  {
    id: 'cooldown',
    name: '冷却缩减',
    detail: '缩短攻击间隔。所有来源（祝福/遗物/装备/进化）合计上限 80%，堆满后不再叠加。'
  }
] as const;

/** 词条索引：按 name 查定义。 */
export const KEYWORD_BY_NAME: ReadonlyMap<string, KeywordDef> = new Map(
  KEYWORDS.map((k) => [k.name, k])
);

/** 按 id 查定义（工具提示用 `data-kw` 反查）。 */
export function getKeyword(id: string): KeywordDef | undefined {
  return KEYWORDS.find((k) => k.id === id);
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 最长优先，避免「价电子上限」被切成「价电子」+「上限」
const PATTERN = new RegExp(
  `(${[...KEYWORDS].map((k) => k.name).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  'g'
);

/**
 * 把纯文本转成带关键字标记的 HTML（先转义再包 span，所以文案里的 `<` 不会变成标签）。
 *
 * 关键字渲染成 `<span class="kw" data-kw="id" tabindex="0">词</span>`：
 * 鼠标悬停、键盘聚焦、手指点按都会展开 `#kw-tooltip`（见 src/ui/keywordTooltip.ts）。
 */
export function linkKeywords(text: string): string {
  return escapeHtml(text).replace(PATTERN, (match) => {
    const def = KEYWORD_BY_NAME.get(match);
    if (!def) return match;
    return `<span class="kw" data-kw="${def.id}" tabindex="0">${match}</span>`;
  });
}

/** 文案里出现过的关键字 id（去重，按出现顺序）——供测试与「本卡涉及术语」列表使用。 */
export function keywordsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PATTERN)) {
    const def = KEYWORD_BY_NAME.get(m[1]);
    if (def && !out.includes(def.id)) out.push(def.id);
  }
  return out;
}
