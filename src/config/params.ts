/**
 * 全局数值配置：**所有可调数值的唯一真源**。
 *
 * ## 为什么要有这个文件
 *
 * 以前「手感」散在 25 个文件里：旋斩节拍在 GameScene.ts、BGM 低通在 BgmManager.ts、
 * 残渣寿命在 DeathResidue.ts、背包容量在 load.ts…… 想调一个数字要先知道它住在哪，
 * 想横向比较两个数字（比如「蓄力 0.45s 与无敌 0.27s 的比例」）要开四个文件。
 * 更糟的是同一个语义会各写一份（例如背包升级的加量与成本分居两行、无关联说明）。
 *
 * 现在：**数值只在这里定义**，业务文件用 `const X = P.组.字段` 取别名，保持可读性；
 * 想全局扫一遍手感参数，只读这一个文件。改完值，全部测试与运行时一起跟着变。
 *
 * ## 规矩（重要，别破坏）
 *
 * 1. **本文件不 import 任何东西**——它必须能在地图/场景/音频任意模块之前加载，
 *    一旦依赖业务模块就会出现循环引用。
 * 2. **只放数值与纯常量**（number / boolean / 字符串键），不放函数、不放 Phaser 对象。
 * 3. **每个数字要能回答「改大了会怎样」**——放不进去的局部算法常数（例如 `i / 2`、
 *    颜色通道的 255）不算配置，留在算法里，由 `npm run config:audit` 统计口径兜底。
 * 4. 分组按「改动时一起动」的语义划分，不按文件划分：`combat` 是战斗节奏，
 *    `economy` 是搜打撤经济，`world` 是房间几何与投影，`fx` 是表现层，
 *    `feedback` 是输入缓冲与命中定格，`glow` 是亮度/指示器上限，`audio`、`font`、`camera`、`storage` 各自独立。
 *
 * ## 分批进度
 *
 * - 第 1 批：UI 之外的全部命名数值常量（game/**，不含 UI 目录）。
 * - 第 1.5 批（2026-12-11）：把 `src/game/data/balance.ts` 的整张 `BALANCE` 表并入这里
 *   （player / shield / dash / temperature / overload / samples / progression / merchant /
 *   reaction / boon），balance.ts 只留 `pacingHeatRise()` 与 `validateBalance()`。
 *   用户当时的原话是「配置似乎还没有包括关于游戏平衡的数值，例如祝福相关数值、玩家属性相关数值等」——
 *   这些数字以前在 data/balance.ts 里自成一份真源，与 params 的 combat/economy 组重复。
 * - 第 2 批（待做）：UI 数值（`src/ui/**`、`src/game/ui/**`）与 index.html 的 CSS 字面量，
 *   会连同「UI 代码归位到 src/ui/」一起做，避免同一个文件被两次大改。
 */

/**
 * 冻结一层（浅冻结）。参数既可以是分组对象，也可以是 `reaction.milestones`
 * 这种「数值 + 展示文案」的小表，因此不限定为 Record<string, unknown>。
 */
const freeze = <T>(o: T): Readonly<T> => Object.freeze(o) as Readonly<T>;

/** 战斗节奏：蓄力、旋斩、电子对、精英电子。 */
export const P = freeze({
  combat: freeze({
    /** 蓄力伤害下限倍率（1 = 不蓄力也满伤害；0.1 = 蓄力收益极大）。 */
    minChargeMult: 0.2,
    /** 精英初始电子下限，不影响掉落。 */
    eliteElectrons: 4,
    /** 环绕电子的**敌人**最低持有数（玩家另有 orbitCapacity）。 */
    minEnemyElectrons: 3,
    /** 电子对的存活时长（秒）；超时成对消散，避免屏幕上堆满。 */
    electronPairLifetimeSec: 1,
    /** 特殊攻击长按蓄力时长（秒）。 */
    specialChargeSec: 0.44,
    /** 旋斩三斩间隔（ms）：0 / 150 / 300。 */
    spinSlashIntervalMs: 150,
    /** 单斩扫掠时长（ms）：与间隔同比缩放，避免上一斩刀光未散。 */
    spinSlashSweepMs: 222,
    /** 旋斩无敌窗口（秒）：覆盖前两斩。 */
    spinSlashIframeSec: 0.18,

    /* ---- 以下来自原 data/balance.ts 的 combat 组（2026-12-11 合并） ---- */

    /** 伤害数字上限展示（超过则折叠为 "999+"，避免长数字糊住战斗区）。 */
    damageNumberCap: 999,
    /** 命中定格期间钟停上限，防止祝福叠满后顿感变卡顿。 */
    maxHitStopSec: 0.12,
    /** 失控取消：单发夺取 ≥ 该值的整击取消（对储备 ≥80% 的目标）。 */
    runawayCancelThreshold: 10,
    /** 目标电子储备占比达到该值即视为「满仓」，触发失控取消规则。 */
    runawayFullRatio: 0.8,
    /** 特殊攻击单次消耗自由电子上限。 */
    specialMaxConsume: 3,
    /** 基础攻击间隔（秒）：所有武器冷却的单一真相源。 */
    baseAttackIntervalSec: 0.7,
    /** 武器攻击 CD 的手感修正：近战更快（贴身缠斗风险高），远程略慢（补偿射程）。 */
    weaponCooldownMultMelee: 0.8,
    weaponCooldownMultRanged: 1.1,
    /** 基础自由电子上限（商店扩容 +1×2，硬上限 = MAX_FREE_DOTS 6）。 */
    baseFreeElectrons: 5,
    /** 波次等价替换（换怪不换难度）：加权抽中后按此概率换成战力相近的同类敌人。 */
    equivalentSwapChance: 0.5,
    /** 等价替换的战力容差（±25% 内视为等价）。 */
    equivalentSwapTolerance: 0.25,
    /** 近战攻击前摇（秒）：先给可读预警、再结算伤害。 */
    meleeWindupSec: 0.35,
    /** 贴身接触伤害的前摇（秒）：双方本来就贴在一起，保留压迫感。 */
    contactWindupSec: 0.3,
    /** 坦克冲撞前摇（秒）：立指向线并钉在原地蓄势。 */
    tankChargeWindupSec: 0.5
  }),

  /**
   * 玩家属性：移动手感、受击保护、氧化/还原切换代价。
   *
   * 这是「一上手就能感觉到」的一组数字：加速度、满速、刹车距离、无敌窗口。
   * 改任何一个都会直接改变走位与贴身战的风险收益。
   */
  player: freeze({
    /** 加速度（氧化态更快：进攻倾向）。 */
    accelOxidized: 2000,
    /** 加速度（还原态更稳：防守倾向）。 */
    accelReduced: 1680,
    /** 最大速度（px/s）：基础 440 + 15% 机动性。 */
    maxVelocity: 400,
    /**
     * 受伤后的无敌窗口（秒）。多个近战怪同时贴身时，逐 hit 都跑一遍
     * playerHurt 档反馈（hitStop + 屏震）会把画面糊掉；与冲刺全程无敌
     * 构成 Hades 式的双保险。
     */
    hurtIFrameSec: 0.1,
    /** 切换氧化/还原态的代价（占单电子电荷容量的比例）。 */
    modeSwitchCostRatio: 0.35,
    /** 切换后锁输入的时长（秒）。 */
    modeSwitchStaggerSec: 0.1,
    /**
     * 高速反向时的加速度保留系数（<1 会降低加速度）。
     * 曾取 0.8 用于抑制反向飘移，但实测让转向明显发钝（「很重」），
     * 故放开为 1.0：转向灵敏度优先，飘移由 stopDrag 收敛。
     */
    reverseAccelFactor: 1,
    /**
     * 无输入轴向的速度衰减（px/s²）。Phaser 的 drag 只在「该轴加速度为 0」时生效，
     * 因此这个值实际决定两件事：松开后的刹车距离，以及转向时旧方向分量归零的快慢。
     * 取 2600 使归零时间（≈0.2s）接近加速到满速的时间，转向更贴近直角而非画弧。
     */
    stopDrag: 2600
  }),

  /** 护盾：上限、自然衰减、同源重复获取的收益递减。 */
  shield: freeze({
    /** 基础护盾上限（v0.2.2：100 → 10，杜绝冲刺/攻击刷盾无敌）。 */
    baseMax: 10,
    /** 护盾自然衰减（点/s）：刷新护盾不再是永久存档，停止获取即流失。 */
    decayPerSec: 2,
    /** 同源护盾重复获取的收益递减窗口（秒）：窗口内重复获取收益减半。 */
    refreshWindowSec: 1.2
  }),

  /**
   * 冲刺：一段/二段的初速、时长、窗口与冷却。
   *
   * 实际位移不是 v×t —— 玩家 drag（player.stopDrag）会在 motionSec 内把速度拉下来：
   * 位移 = v·t − ½·drag·t²。一段 ≈ 159px；二段 ≈ 386px（刻意比初速增长慢，
   * 窗口过长会读成「滑行」而不是「一下窜出去」）。
   */
  dash: freeze({
    /** 一段冲刺初速与放宽后的速度上限（px/s）。 */
    velocity: 1060,
    maxVelocity: 1200,
    /** 一段位移持续时间（秒）。 */
    motionSec: 0.24,
    /** 二段仍是长距离突进，缩短加速后下调峰速避免穿场。 */
    secondVelocity: 1860,
    secondMaxVelocity: 2500,
    /** 二段时长刻意比一段更短：读起来是「窜」不是「滑」。 */
    secondMotionSec: 0.2,
    /** 二段冲刺窗口：在此时限内可再冲一次。 */
    windowSec: 0.72,
    /** 两次冲刺之间的最小间隔（秒）。 */
    nextReadySec: 0.1,
    /** 基础冲刺冷却（再乘负载倍率）。 */
    cooldownSec: 0.76,
    /** 放弃二段时，窗口中一半时间计入恢复，仍保留负载和鞋子收益。 */
    singleRecoveryRate: 0.5,
    /**
     * 起步加速段（秒）：速度从当前值平滑升到峰值，而不是 0 → 峰值一步跳上去。
     * 用户 2026-12-11「让冲刺速度平滑变速，略微减少冲刺的顿挫感」——
     * 这个值越大越「推得出去」，但太大就失去冲刺的爆发感（0.03–0.06 是甜区）。
     *
     * 12-12 曾改成 0.05 做实验；用户实机否决整组冲刺改动 → 恢复为 0.5。
     */
    rampInSec: 0.16,
    /**
     * 第一段收尾过渡（秒）：冲刺结束时**不再把速度硬夹回常规上限**（那一下急刹就是顿挫的来源），
     * 而是在此时长内把速度平滑减到常规上限。
     *
     * 12-12 曾改成 1s（一段滑行）；用户实机否决整组冲刺改动，**恢复为 0.05**。
     * 两段各用自己的收尾时长（打断逻辑仍在：二段按下时同帧清 `dashExitTimer`）。
     */
    exitBlendSec: 0.08,
    /** 第二段收尾过渡（秒）：同样保持原来的 0.05。 */
    secondExitBlendSec: 0.05,
    /**
     * 收尾减速曲线指数：v = max + (from - max) × (1 - k)^q。
     *
     * 当前恢复为初始值 **1（线性）**（12-12 的 q=2/4 实验都因实机反馈被退回了）。
     */
    exitEaseExponent: 1,
    /**
     * 第二段冲刺的「慢放」：与切换氧化/还原同一套 timeWarp.burst，
     * 总时长 rampInMs + holdMs + rampOutMs = 300ms（用户 2026-12-12「触发 0.3s 的慢放」）。
     *
     * `includePlayer: true`（用户 2026-12-12 追加）：**玩家也一起慢**。
     * 这一记慢放读作「蓄势」而不是「让路」——冲刺起步先被时间压住，
     * 等慢放解除时二段剩下的行程一次性冲出去，冲击力因此更强。
     * 玩家的计时（dashMotionTimer/dashControlTimer）走 pdt = 真实 × playerScale，
     * 所以慢放期间冲刺进度几乎是冻结的，解除后才真正推进。
     */
    secondWarp: freeze({
      scale: 0.28,
      rampInMs: 60,
      holdMs: 140,
      rampOutMs: 100,
      includePlayer: true
    })
  }),

  /**
   * 温度：升温曲线、散热、自适应难度与波次压力。
   *
   * v0.2.2 起自然散热为 0——温度只升不降，降温只由还原注入 / 里程碑 / 水池提供。
   */
  temperature: freeze({
    /** 战斗中的基础升温（/s）：用户标定 = 原 0.12 的 40%。 */
    riseBase: 0.04,
    /** 温度相关升温系数（越热升得越快）：用户标定 = 原 0.28 的 40%。 */
    riseHeatScale: 0.08,
    /** 战斗中的自然散热（/s）：设计决策为 0。 */
    coolInCombat: 0,
    /** 非战斗散热（/s）：同上，温度压力常驻。 */
    coolOutOfCombat: 0,
    /** 自适应难度：房间清空快于 par 秒 = 高压，慢于 par×2 = 低压。 */
    pacingParSec: 45,
    /** 推进最快时的单次房间升温（°）。 */
    pacingMaxRise: 10,
    /** 推进最慢时的单次房间升温（°）。 */
    pacingMinRise: 2,
    /** 波次冷却随温度缩短的下限（秒）与基准（秒）。 */
    waveCooldownMin: 0.6,
    waveCooldownBase: 4,
    /** 每 1° 超温把波次冷却缩短多少秒。 */
    waveCooldownHeatScale: 3.2
  }),

  /** 过载：温度阈值、自损、宽限与伤害补偿。 */
  overload: freeze({
    /**
     * 过载触发阈值（°）：超过第二阈值（过热线）即进入过载。
     * 过载是纯温度机制——高温本身就是要管理的状态，不再由「自由电子满仓」触发。
     */
    tempThreshold: 60,
    /** 过载自损（HP/s）：高温灼烧，速率温和（0.4/s ≈ 250 秒燃尽满血），压力而非秒杀。 */
    selfDamagePerSec: 0.4,
    /** 触发后的宽限期（秒）：温度冲线瞬间给玩家反应时间（切还原/撤离）。 */
    graceSec: 2.5,
    /** 过载期间的伤害补偿倍率：冒险顶热输出的回报。 */
    damageMult: 1.25
  }),

  /** 样本：击杀/撤离产出与温度换收益的换算。 */
  samples: freeze({
    /** 击杀基础样本。 */
    killBase: 1,
    /** 每多少度额外 +1 样本（温度换收益）。 */
    killHeatDivisor: 25,
    /** 撤离完成的基础奖励（与携带样本相加后再乘撤离点倍率）。 */
    extractionBase: 2,
    extractionHeatDivisor: 20,
    /** 最终 Boss 击败后的通关奖励（撤离结算时一次性发放）。 */
    finalClearBonus: 60,
    /** 隐藏撤离点「稀有样本」奖励（一次性，不吃倍率）。 */
    hiddenExtractionBonus: 15
  }),

  /** 局外成长：死亡惩罚与升级花费。 */
  progression: freeze({
    /**
     * 死亡是否丢失携带样本。
     * 设计依据：样本是「撤离带出」的资源；核心循环「死亡丢失未保险样本」。
     * 死亡仍保留累计击杀/深度/Boss 进度（Fail forward 体现在成长，而不是样本）。
     */
    loseCarriedSamplesOnDeath: true,
    /** 遗物升级花费（Lv1→2 / Lv2→3）。 */
    relicUpgradeCosts: [15, 30] as const,
    /** 武器升级花费（Lv1→2 / Lv2→3，weapons.ts 的 WEAPON_UPGRADE_COSTS 必须与之一致）。 */
    weaponUpgradeCosts: [8, 20] as const
  }),

  /**
   * 诡商（局内经济）：货架、定价与结算折算。
   *
   * 定价全部取 priceAnchor 的倍数是**硬约束**，抄 Hades 的可预期性：
   * 玩家能心算「还差多少」才敢花钱。validateBalance() 会断言这条规则。
   */
  merchant: freeze({
    /** 所有定价必须是这个数的倍数。 */
    priceAnchor: 5,
    /** 货架格数。 */
    shopSlots: 4,
    /** 每层必出的「提纯台」保底稀有数。 */
    guaranteedRarePerLayer: 1,
    /** 货架类型开放的层数门槛。 */
    gearFromLayer: 1,
    dyeFromLayer: 2,
    evolutionFromLayer: 3,
    /** 战斗房清空的基础样本奖励与按深度的递增。 */
    couponsPerRoom: 8,
    couponsPerDepth: 2,
    /** 精英房倍数。 */
    eliteMultiplier: 2,
    /** 宝箱奖励。 */
    couponsPerChest: 20,
    /** 结算折算：撤离成功时 1 局内样本 = N 局外样本（0.5 = 撤离折扣）。 */
    couponToSample: 0.5,
    /** 定向投资：每次 1 样本 → 投资储备 +1，余额跨局继承，用于解锁色谱图鉴。 */
    investUnit: 1,
    investReserveCap: 120,
    /** 货架商品定价（按 kind 分档）。 */
    prices: freeze({
      supply: 25,
      gearCommon: 40,
      gearRare: 75,
      gearEpic: 120,
      dye: 25,
      evolution: 30
    })
  }),

  /**
   * 反应层数（借鉴 bonds 层系统）：电子转移累积催化层数，全局线性加成 + 里程碑掉落。
   */
  reaction: freeze({
    /** 每层全局伤害 +0.2%（线性，不设乘区叠加，防指数崩坏）。 */
    damagePerLayer: 0.002,
    /** 反失控硬上限：999 层后不再增长。 */
    layerCap: 999,
    /** 里程碑掉落：按序领取，层数只增不减（数值 + 展示文案同源）。 */
    milestones: freeze([
      freeze({ at: 25, reward: 'samples', amount: 10, label: '样本 +10' } as const),
      freeze({ at: 50, reward: 'electron', amount: 1, label: '自由电子 +1' } as const),
      freeze({ at: 100, reward: 'cool', amount: 30, label: '降温 30°' } as const),
      freeze({ at: 200, reward: 'damage', amount: 0.1, label: '永久伤害 +10%' } as const),
      freeze({ at: 400, reward: 'electron', amount: 2, label: '自由电子 +2' } as const)
    ] as const)
  }),

  /**
   * 祝福（boon）：全局规则数值。
   *
   * 单个祝福的具体数值在 `src/game/data/upgrades.ts` 的 `rarityScale` 里（那是内容表，
   * 与「哪个学派给什么效果」绑在一起）；这里只放**跨祝福共用的规则**：
   * 每局禁用几个、给几张卡、每级强化的成长系数。
   */
  boon: freeze({
    /** 每局随机禁用的祝福数（强制换 build、防背版）。 */
    runDisabledCount: 2,
    /** 三选一的卡数。 */
    choiceCount: 3,
    /** 觉醒祝福（Boss 后）的卡数。 */
    specialChoiceCount: 3,
    /** 每级强化的线性成长：value = max(阶梯值, base × (1 + levelGrowth × level))。 */
    levelGrowth: 0.5,
    /** 电子类祝福折算：每 +1 颗电子请求 → 该概率的压制压力（+N 颗 ≈ +35%×N）。 */
    electronToPressure: 0.35,
    /**
     * 祝福的作用半径（px）。这些数字会**同时**出现在卡面文案与实现里，
     * 所以必须同源：文案用 {chain}/{blast}/{fission}/{pool} 占位符，由 formatBoonDesc 从这里取。
     */
    chainRange: 300,
    detonateRadius: 180,
    corrodeRadius: 90
  }),

  /** 武器基础数值（形态倍率属于内容，留在 weapons.ts）。 */
  weapon: freeze({
    /** 近战刀基础伤害与射程。 */
    baseDamageMelee: 22,
    rangeMelee: 400,
    /** 远程炮基础伤害与射程。 */
    baseDamageRanged: 18,
    rangeRanged: 600
  }),

  /** 遗物：槽位配额与套装加成（单件效果值是内容，留在 relics.ts）。 */
  relic: freeze({
    /** 每个稀有度的可装备槽数：稀有给 2 是为了「原电池」套装能凑齐。 */
    slotsCommon: 2,
    slotsRare: 2,
    slotsLegendary: 1,
    /** 反伤（价电子护盾）：作用范围与「多少伤害折算一颗电子」。 */
    thornsRange: 400,
    thornsDamagePerElectron: 60,
    /** 套装「惰性护壁」把反弹比例放大到 150%（文案：反弹伤害 +50%）。 */
    thornsSetBonusMult: 1.5,
    /** 套装加成：双态伤害 / 冷却与攻速 / 反弹伤害 / 暴击率。 */
    setBonusDualState: 25,
    setBonusCycle: 10,
    setBonusWall: 50,
    setBonusReactor: 8
  }),

  /** 装备掉落的稀有度权重（6:3:1 ≈ 越稀有越少见）。 */
  gear: freeze({
    dropWeightCommon: 6,
    dropWeightRare: 3,
    dropWeightEpic: 1
  }),

  /** 染料：槽位纯度权重与吸收增益。 */
  dye: freeze({
    /** 第 1/2/3 个染料槽的纯度系数。 */
    slotMultipliers: freeze([1, 0.5, 0.25] as const),
    /** 吸收染料时的增益系数。 */
    absorbGain: 0.3
  }),

  /**
   * 房间与层数曲线：每层房间数、难度缩放、敌人编成与奖励分布。
   *
   * 这组数字决定「一层打多久、越往下越难多少」，改动会直接影响单局时长。
   */
  room: freeze({
    /** 每层房间数（不含 Boss 房）。 */
    roomsPerLayer: freeze([4, 5, 6] as const),
    /** 每层 Boss 后是否提供撤离选择。 */
    layerExtraction: freeze([true, true, false] as const),
    /** 每层 HP / 移速 / 波次缩放。 */
    layerHpScale: freeze([1, 1.5, 2] as const),
    layerSpeedScale: freeze([0, 16, 36] as const),
    layerWaveScale: freeze([0, 1, 2] as const),
    /** 精英房：基础波次与样本奖励（+ 每层递增）。 */
    eliteBaseWaves: 2,
    eliteRewardBase: 5,
    eliteRewardPerLayer: 2,
    /** 宝箱三档奖励与掉率阈值（<0.5 样本 / <0.8 电子 / <0.9 降温）。 */
    chestSampleAmount: 3,
    chestElectronAmount: 1,
    chestCoolAmount: 20,
    chestRollSample: 0.5,
    chestRollElectron: 0.8,
    chestRollCool: 0.9,
    /** 精英房掉装备的概率（宝箱是「搜」的主要来源，精英房是第二个）。 */
    eliteGearRoll: 0.4,
    /** 最终 Boss 房的波次构成：5 波杂兵 + 1 波 Boss。 */
    finalBossWaves: 5,
    /** Boss 房：1 波 Boss 本体。 */
    bossWaves: 1,
    /** 未知敌人类别的威胁系数兜底（固定 1，不跟随任何具体类别，避免调参时兜底漂移）。 */
    kindThreatFallback: 1,
    /** 行为威胁系数：战力 = 基础 HP × 该系数（远程/召唤/治疗比同血量近战更危险）。 */
    kindThreat: freeze({
      chaser: 1,
      ranged: 1.2,
      tank: 1.1,
      acid: 1,
      healer: 1.3,
      sniper: 1.25,
      summoner: 1.35,
      shielder: 1.2
    })
  }),

  /**
   * 撤离点整表：可用温度窗口、试剂/击杀门槛、奖励倍率、损坏率与稳定化时长。
   *
   * `null` 表示「无限制」（例如淬火池任意温度可用）。名字与描述是内容，留在 rooms.ts。
   */
  extraction: freeze({
    /** 通风橱：低温可用，标准奖励。 */
    vent: freeze({ maxTemperature: 39, minTemperature: null, reagentCost: 0, bossKills: 0, rewardMult: 1, lossRate: 0, holdSec: 5 }),
    /** 淬火池：任意温度，样本损坏 30%。 */
    quench: freeze({ maxTemperature: null, minTemperature: null, reagentCost: 0, bossKills: 0, rewardMult: 1, lossRate: 0.3, holdSec: 5 }),
    /** 稳定化反应：消耗 1 自由电子，样本完好。 */
    stabilize: freeze({ maxTemperature: null, minTemperature: null, reagentCost: 1, bossKills: 0, rewardMult: 1.4, lossRate: 0, holdSec: 8 }),
    /** 高温撤离：温度 >80，双倍奖励。 */
    hot: freeze({ maxTemperature: null, minTemperature: 80, reagentCost: 0, bossKills: 0, rewardMult: 2, lossRate: 0.15, holdSec: 10 }),
    /** 隐藏撤离：需击败过 Boss，稀有样本。 */
    hidden: freeze({ maxTemperature: null, minTemperature: null, reagentCost: 0, bossKills: 1, rewardMult: 2.5, lossRate: 0, holdSec: 12 })
  }),

  /** 搜打撤经济：背包、装备、武器等级、染料进化收益。 */
  economy: freeze({
    /** 背包初始容量。 */
    baseBagCapacity: 150,
    /** 单次背包扩容加量。 */
    bagUpgradeAmount: 50,
    /** 单次背包扩容成本（电子）。 */
    bagUpgradeCost: 6,
    /** 玩家可操控的环绕电子上限。 */
    orbitCapacity: 8,
    /** 随身装备槽位上限（未穿戴的收藏）。 */
    carriedGearCapacity: 8,
    /** 每颗电子换算的蓄力值。 */
    chargePerElectron: 100,
    /** 武器最高等级（达到后不再可升）。 */
    maxWeaponLevel: 5,
    /** 每级武器等级带来的伤害加成（比例）。 */
    weaponLevelDamageBonus: 0.07,
    /** 每级武器等级带来的冷却缩减（比例）。 */
    weaponLevelCooldownBonus: 0.02,
    /** 染料进化：满红 → 伤害 +35%。 */
    evolutionDamageGain: 0.35,
    /** 染料进化：满绿 → 生命 +25%。 */
    evolutionHpGain: 0.25,
    /** 染料进化：满蓝 → 升温 -45%。 */
    evolutionHeatCut: 0.5,
    /** 染料进化：纯色 → 暴击率 +25%。 */
    evolutionCritRateGain: 0.25,
    /** 染料进化：主通道满强度 → 暴击伤害 ×1.6（配置文件里存 +0.6）。 */
    evolutionCritDmgGain: 1,
    /** 染料进化的非线性指数（>1 表示越接近满档收益越陡）。 */
    evolutionNonlinearExp: 0.8
  }),

  /** 房间几何与 2.5D 投影：门、撤离柱、裂变半径、卫星轨道 z 分量、世界层栅格。 */
  world: freeze({
    /** 世界物件纹理倍率：与主角核心一致，避免新绘制图标显得偏小。 */
    fieldTextureScale: 1.2,
    /** 房门图标的基础绘制尺寸（实际显示 53px）。 */
    roomIconSize: 70,
    /** 通往下一房间的拱门宽高（px）。 */
    gateW: 132,
    gateH: 234,
    /** 撤离立柱宽高（px）：比房间门更高大，因为它是单局目标终点。 */
    extractW: 168,
    extractH: 264,
    /** 裂变冲击基础半径（px），受 AOE 倍率影响。 */
    fissionRadius: 200,
    /** 毒雾/酸池结算间隔（秒），与描述「每秒」一致。 */
    poolTickSec: 1,
    /** 玩家卫星三轴环绕：z 分量相对轨道半径的比例。 */
    orbitZRatio: 0.5,
    /** 每颗卫星的相位步进（rad）。 */
    orbitZPhaseStep: 1.5,
    /** 投影到屏幕 y 的系数（2:1 菱形等距）。 */
    orbitZYRatio: 0.5,
    /** 敌人世界层栅格：单元尺寸 / 行距 / 行高（px）。 */
    enemyCellPx: 112,
    enemyPitchPx: 128,
    enemyGridYPx: 128,
    /** 世界层圆盘帧尺寸与内容半径（px）。 */
    discFramePx: 64,
    discContentRadius: 30,
    /** 站点标签的前后图层深度。 */
    stationDepthBehind: 98,
    stationDepthFront: 101,
    /**
     * 地板（等距晶格贴图）的存在感。
     *
     * 用户 2026-12-21「增加地板透明度，淡化其存在感」：地板是环境衬层，
     * 不该和角色/敌人抢注意力，所以整体压低透明度；战斗里保留极缓明暗呼吸，
     * 让实验室「通电」感还在、但不显形。
     */
    deck: freeze({
      /** 战斗地板基准 alpha：基准越低越退进背景。 */
      battleAlpha: 0.45,
      /** 战斗地板 6.5s 明暗呼吸的区间（alpha），围绕基准收拢。 */
      battleBreathMin: 0.39,
      battleBreathMax: 0.51,
      /** 明暗呼吸周期（ms）。 */
      breathMs: 6500,
      /** 大厅地板基准 alpha。 */
      lobbyAlpha: 0.5
    })
  }),

  /** 表现层：击杀残渣、残影、粒子、时间扭曲、辉光批次容量。 */
  fx: freeze({
    /** 单次击杀撒的碎屑数量区间（含端点）。 */
    debrisMin: 3,
    debrisMax: 10,
    /** 焦痕寿命区间（ms）：肉眼能看见、又不跨房间残留。 */
    scorchTtlMinMs: 500,
    scorchTtlMaxMs: 1000,
    /** 碎屑寿命占焦痕寿命的比例，及其绝对上限（ms）。 */
    debrisLifeRatio: 0.6,
    debrisLifeMaxMs: 3000,
    /** 碎屑开始淡出的寿命比例；焦痕全程线性淡出。 */
    debrisFadeRatio: 0.5,
    scorchFadeRatio: 1,
    /** 残渣节点硬上限（碎屑 + 焦痕合计）。 */
    residueMaxActive: 60,
    /** 残影 TTL 的额外余量（ms）。 */
    afterimageTtlPaddingMs: 100,
    /** 碎裂粒子的扩散倍率。 */
    shatterSpreadScale: 2.4,
    /** 时间扭曲的最小时间尺度（防冻结成 0）。 */
    minTimeScale: 0.05,
    /** 冲击环基础半径（px）。 */
    ringBaseRadius: 25,
    /** 辉光批次的软上限系数（0–1）。 */
    softCap: 0.75,
    /** 辉光批次成员硬上限。 */
    maxFxMembers: 1000,
    /** ShapeBatch 每个成员的 float 字数（4 矩阵 + 4 色 + 4 形状）。 */
    wordsPerShapeMember: 11,
    /**
     * 切换氧化/还原的三角碎片（用户 2026-12-12）：在角色周围「弹出去」，
     * 切态完成时再被吸回角色、沉到本体之后隐藏。
     */
    modeShards: freeze({
      /** 数量区间（含端点）：5–10 片。 */
      countMin: 5,
      countMax: 10,
      /** 起始/飞出半径（px）：围着角色身体，不飞太远。 */
      radiusStart: 34,
      radiusEnd: 116,
      /** 飞出时长与吸回时长（ms）。 */
      flyMs: 240,
      retractMs: 220,
      /** 三角形外接半径区间（px）。 */
      sizeMin: 9,
      sizeMax: 16,
      /** 飞出期间的旋转角（度，±）。 */
      spinDeg: 220,
      /** 吸回时的深度偏移（负数 = 沉到角色本体之后，被本体挡住）。 */
      depthOffset: -3
    }),
    /**
     * 武器命中打击反馈（纯视觉层，不影响伤害/击退/顿帧）：
     * 近战劈砍、弹体命中、激光灼伤三类的粒子扇、十字亮线、冲击环与白热核参数。
     * 全部走共享 FxPool（零显示对象插拔），粒子寿命均 ≤0.25s。
     */
    weaponHit: freeze({
      slash: freeze({
        /** 定向火花速度区间（px/s）、数量、半张角（rad）与阻力（每秒衰减比例）。 */
        sparkCount: 14,
        sparkSpread: 0.62,
        sparkSpeedMin: 440,
        sparkSpeedMax: 760,
        sparkDrag: 2.6,
        sparkSizeMin: 1.8,
        sparkSizeMax: 2.8,
        sparkTaper: 0.22,
        sparkLifeMin: 0.18,
        sparkLifeMax: 0.26,
        sparkGravity: 360,
        /** 火花中混入白热亮丝的比例（0–1）。 */
        sparkWhiteChance: 0.32,
        /** 横向压扁系数（局部 X 窄、局部 +Y 沿速度方向拉长成光丝）。 */
        sparkSquashX: 0.3,
        /** 十字亮线顺受力方向那一轴的压扁与起止缩放（24px glow 纹理基准）。 */
        crossSx: 0.14,
        crossS0: 2.6,
        crossS1: 3.2,
        crossLife: 0.14,
        /** 冲击环起止像素半径与寿命（秒）。 */
        ringFrom: 14,
        ringTo: 78,
        ringLife: 0.2,
        /** 白热命中核直径（px）与寿命（秒）。 */
        coreDiameter: 96,
        coreLife: 0.1,
        /** 重击（旋斩）尺寸/速度倍率与交叉斜刃偏角（rad，±对称两笔）。 */
        heavyScale: 1.28,
        heavyFlareOffset: 0.58,
        heavyFlareS0: 3
      }),
      bullet: freeze({
        /** 主弹强度基准；多重副弹强度倍率（副弹保留弹着反馈但不盖过主弹）。 */
        primaryIntensity: 1,
        secondaryIntensity: 0.68,
        /** 跳弹火花参数（沿弹体飞行方向喷溅，速度单位 px/s）。 */
        sparkCount: 11,
        sparkSpread: 0.78,
        sparkSpeedMin: 480,
        sparkSpeedMax: 860,
        sparkDrag: 3,
        sparkSizeMin: 1.5,
        sparkSizeMax: 2.4,
        sparkTaper: 0.22,
        sparkLifeMin: 0.15,
        sparkLifeMax: 0.23,
        sparkGravity: 420,
        sparkWhiteChance: 0.35,
        sparkSquashX: 0.3,
        ringFrom: 8,
        ringTo: 58,
        ringLife: 0.17,
        /** 沿弹道与垂直弹道的十字亮线参数。 */
        alongSx: 0.28,
        alongS0: 2.8,
        crossSx: 0.18,
        crossS0: 2.2,
        crossLife: 0.13,
        coreDiameter: 72,
        coreLife: 0.09,
        /** 强度钳制区间（防异常构筑把单发命中放大成闪光弹）。 */
        minIntensity: 0.4,
        maxIntensity: 1.4
      }),
      beam: freeze({
        /** 激光伤害 tick 接触点的小束火花与亮核（高频低量，不糊屏，速度 px/s）。 */
        sparkCount: 7,
        sparkSpread: 0.85,
        sparkSpeedMin: 320,
        sparkSpeedMax: 560,
        sparkDrag: 3,
        sparkSizeMin: 1.3,
        sparkSizeMax: 2,
        sparkTaper: 0.25,
        sparkLifeMin: 0.12,
        sparkLifeMax: 0.2,
        sparkGravity: 260,
        sparkWhiteChance: 0.3,
        sparkSquashX: 0.32,
        ringFrom: 8,
        ringTo: 38,
        ringLife: 0.15,
        coreDiameter: 58,
        coreLife: 0.11
      })
    })
  }),

  /** 输入缓冲与命中定格：手感的核心数字。 */
  feedback: freeze({
    /** 攻击输入缓冲（秒）：提前按也算数。 */
    attackBufferSec: 0.08,
    /** 冲刺输入缓冲（秒）。 */
    dashBufferSec: 0.1,
    /** 轻击定格（秒）：命中瞬间短暂冻结。 */
    lightHitStopSec: 0.08,
    /** 重击定格（秒）。 */
    heavyHitStopSec: 0.16
  }),

  /** 亮度与指示器：保证「主角最亮」与屏幕边缘不糊成一片。 */
  glow: freeze({
    playerGlowScale: 0.5,
    entityGlowScale: 1.5,
    /** 敌人离屏指示器上限。 */
    enemyIndicatorCap: 14,
    /** 其它离屏指示器上限（掉落/站点）。 */
    otherIndicatorCap: 6
  }),

  /**
   * 屏外方向指示器（门 / 敌人 / 祝福 / 掉落 / 撤离的屏边箭头）。
   *
   * 这里只放**数值**：形状语义（菱形=可离开、三角=可拾取）是词法，留在代码里。
   * 改这里的任何一个数字都会立刻反映到屏幕上——没有第二处副本。
   */
  indicator: freeze({
    /** 距屏幕边缘的内缩（CSS px）：尖端向外伸 1.4×size，这个内缩保证不被裁。 */
    margin: 44,
    /** 描边宽度（px）。 */
    strokeWidth: 1.5,
    /** 描边透明度系数（× 该指示器的填充 alpha）。 */
    strokeAlphaFactor: 0.5,
    /** 箭头几何比例（相对 size）：尖端在 +x 方向，尾翼在 -x。 */
    arrowTip: 2,
    arrowTail: 1,
    /** 敌方目标（三角，指向威胁方向）。 */
    enemy: freeze({ color: 0xff5c7a, size: 12, alpha: 0.75 }),
    /** Boss（更大的三角，紫色）。 */
    boss: freeze({ color: 0xc084fc, size: 16, alpha: 0.95 }),
    /** 门（菱形，青色；颜色可被房间主题覆盖）。 */
    door: freeze({ color: 0x67e8f9, size: 12, alpha: 0.85 }),
    /** 祝福交互点（金色三角）。 */
    boon: freeze({ color: 0xfde047, size: 12, alpha: 0.92 }),
    /** 装备掉落（更小的金色三角）。 */
    gearDrop: freeze({ color: 0xfde047, size: 9, alpha: 0.85 }),
    /** 撤离点（菱形，必须与撤离房边界同色）。 */
    extraction: freeze({ color: 0x06b6d4, size: 12, alpha: 0.9 })
  }),

  /** 音频：BGM 音量与状态面板的 BGM 低通（2026-11-28 用户口径）。 */
  audio: freeze({
    bgmVolume: 0.3,
    /** 低通截止：人声/镲片退后，贝斯与和声还在。 */
    lowpassCutoffHz: 6000,
    /** 关闭低通时回到的截止（等于旁路，不做节点重连以避免爆音）。 */
    lowpassBypassHz: 20000,
    lowpassQ: 1.2,
    /** 渐变时长（秒）：与面板展开 420ms 同口径，听感过门与视觉展开同时落定。 */
    lowpassRampSec: 0.42
  }),

  /** 场景级交互窗口。 */
  scene: freeze({
    /** 伤害数字合并窗口（ms）：窗口内同敌人多跳伤害累加成一条浮字。 */
    damageFeedbackWindowMs: 500,
    /** 背包已满提示最小间隔（ms）。 */
    gearDropDeniedCooldownMs: 1000,
    /** 仪器图标展示尺寸（px）。 */
    instrumentIconSize: 30,
    /** 启动加载超时（秒）：超时也进大厅，避免黑屏卡死。 */
    loadTimeoutSec: 30
  }),

  /** 位图字体烘焙参数。 */
  font: freeze({
    bakeSize: 32,
    pad: 2,
    cols: 16
  }),

  /** 相机。 */
  camera: freeze({
    /** 战斗视野的放大倍率（>1 拉近）。 */
    zoomIn: 1.1
  }),

  /**
   * DOM UI 的自动缩放（2026-12-08 用户口径：不同屏幕用自动缩放，不手动改）。
   *
   * 根字号在 480–1200 CSS px 之间线性过渡、超出即夹住：
   *   `clamp(10px, calc(6px + 0.8333vw), 16px)`（2026-12-10 用户把下界从 13.5 收到 10）
   * 全程用 rem 的排版（381 处）与间距随之整体缩放，因此**不再需要**逐断点
   * 把 font-size/padding/gap 重写一遍（原 44 个 @media 里 495 条数值声明）。
   *
   * 用户 2026-12-08 明确取消「硬下限」：11 CSS px 距离观感下限还有空间，
   * 强行把字号夹到 11px 反而让同一屏内字号层级失真（正文被顶成与说明同大）。
   * 于是 `minReadableCssPx()` 回到纯物理换算，不再 `max(11, …)`。
   */
  ui: freeze({
    /** 根字号下界（窄屏）：手机上 1rem = 10px（2026-12-10 用户从 13.5 下调）。 */
    fsRootMinPx: 10,
    /** 根字号上界（≥1200 CSS px）：桌面 1rem = 16px，与改动前一致。 */
    fsRootMaxPx: 16,
    /** 线性过渡的起止视口宽度（CSS px）。 */
    fsRootFromPx: 480,
    fsRootToPx: 1200,
    /** 触控目标下限（rem）：2rem = 32px（2026-12-10 用户从 2.75rem 下调，手指比鼠标粗）。 */
    touchTargetMinRem: 2,
    /* ---- 特殊名词提示框（2026-12-12）---- */
    /** 提示框与关键字的间距（px）。 */
    tooltipGapPx: 10,
    /** 提示框距视口边缘的最小内缩（px）。 */
    tooltipEdgePx: 12,
    /** 手指抬起后多久内忽略「指针离开」与兼容性鼠标事件（ms）：太短会在真机上刚展开就收起。 */
    tooltipTouchGraceMs: 600,
    /** 同一次点按里 pointerup 与随后 click 的去重窗口（ms）。 */
    tooltipToggleGuardMs: 500,
    /** 刚展开后忽略滚动的缓冲（ms）：移动端点按常伴随一次滚动。 */
    tooltipScrollGraceMs: 350
  }),

  /** 存档。 */
  storage: freeze({
    /** IndexedDB schema 版本：改结构必须 +1 并写迁移。 */
    dbVersion: 1
  })
} as const);

export type Params = typeof P;
