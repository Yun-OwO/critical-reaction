/**
 * 平衡配置（设计文档 §4 战斗数值 / §6 温度 / §13 经济）
 *
 * 为什么要有这一个文件：数值散落在 5600 行的 GameScene 里时，
 * 任何平衡调整都变成"全项目搜索 + 猜"，且极易改一半漏一半。
 * 这里集中所有会直接改变手感的数字，并写清**为什么是这个值**。
 *
 * 调整规则：只改这里；GameScene 只负责消费。改完跑 npm test，部分区间有单测保护。
 */

export const BALANCE = {
  player: {
    /** 加速度：氧化态更快（进攻倾向），还原态更稳（防守倾向） */
    accelOxidized: 3080,
    accelReduced: 2420,
    /** 最大速度（px/s）：基础 440 + 15% 机动性 */
    maxVelocity: 506,
    /**
     * 受伤后的无敌窗口（秒）。多个近战怪同时贴身时，逐 hit 都跑一遍
     * playerHurt 档反馈（hitStop + 屏震）会把画面糊掉；与冲刺全程无敌
     * （dash.motionSeconds 内免疫）构成 Hades 式的双保险。
     */
    hurtIFrameSeconds: 0.7,

    // 方案 5（m17399）：切换氧化/还原态的代价。
    // 不复用 valence —— 那是「价电子颗数」（默认 maxValence = 1），扣一颗等于直接判死。
    // switchCostRatio 是「单电子电荷容量」的比例；switchStaggerSeconds 只锁玩家输入。
    modeSwitchCostRatio: 0.35,
    modeSwitchStaggerSeconds: 0.1,
    /**
     * 高速反向时的加速度保留系数（<1 会降低加速度）。
     * 曾取 0.8 用于抑制反向飘移，但实测让转向明显发钝（"很重"），
     * 故放开为 1.0：转向灵敏度优先，飘移由下面的 drag 收敛。
     */
    reverseAccelFactor: 1.0,
    /**
     * 无输入轴向的速度衰减（px/s²）。Phaser 的 drag 只在「该轴加速度为 0」时生效，
     * 因此这个值实际决定两件事：松开后的刹车距离，以及转向时"旧方向"分量归零的快慢。
     * 取 2600 使归零时间（≈0.2s）接近加速到满速的时间，转向更贴近直角而非画弧。
     */
    stopDrag: 2600
  },
  shield: {
    /** 基础护盾上限（v0.2.2：100 → 10，杜绝冲刺/攻击刷盾无敌） */
    baseMax: 10,
    /** 护盾自然衰减（/s）：刷新护盾不再是永久存档，停止获取即流失 */
    decayPerSec: 4,
    /** 同源护盾重复获取的收益递减窗口（秒）：窗口内重复获取收益减半 */
    refreshWindowSec: 1.2
  },
  dash: {
    /**
     * 冲刺初速与最大速度放宽值。
     * v0.2.39（用户 2026-11-14「增加冲刺距离和速度」）：900/1200 → 1120/1500。
     * 实际位移不是 v×t —— 玩家拖拽（stopDrag 2600）会在 motionSeconds 内把速度拉下来，
     * 位移 = v·t − ½·drag·t² ≈ 1120×0.18 − ½×2600×0.18² ≈ 159px（改造前 ≈111px，+43%）。
     */
    velocity: 1120,
    maxVelocity: 1500,
    /** 位移持续时间 */
    motionSeconds: 0.18,
    /**
     * 二段冲刺（窗口内第二次）：v0.2.41 初版 1700/2200/0.26（用户「二段冲刺速度、距离太短」），
     * v0.2.55 再调（用户「二段冲刺时长从 0.22s 减到 0.15s」）：时长压到比一段还短，
     * 靠 2040 的初速把位移顶到 ~277px（一段 ~160px），读起来是「一下窜出去」而不是「滑行」。
     * 二段本来就是「把攒下的一次机会打出去」，用它换和一段一样的位移等于白攒；
     * 同时二段已经付了整段冷却（doDash 里 gameState.dashCd = 冷却），代价足够。
     * 同样按 位移 = v·t − ½·drag·t²（drag = player.stopDrag 2600）：
     * 一段 ≈ 1120×0.18 − ½×2600×0.18² ≈ 159px；
     * 二段 ≈ 2040×0.22 − ½×2600×0.22² ≈ 386px（一段的 2.4 倍，速度 +82%）。
     * 时长刻意比初速的增长慢：窗口过长，冲刺会读成「滑行」。
     * 结束瞬间的残余速度由 update() 的 maxVelocity 复位 + Clamp 收掉，不会溢出成「无限滑行」。
     */
    secondVelocity: 2040,
    secondMaxVelocity: 2500,
    secondMotionSeconds: 0.15,
    /** 二段冲刺窗口：在此时限内可再冲一次 */
    windowSeconds: 0.45,
    /** 两次冲刺之间的最小间隔 */
    nextReadySeconds: 0.1,
    /** 基础冲刺冷却（再乘 §4.3 负载倍率） */
    cooldownSeconds: 0.8
  },
  temperature: {
    /** 战斗中的基础升温（/s）：用户标定 = 原 0.12 的 40% */
    riseBase: 0.04,
    /** 战斗中的温度相关升温系数（越热升得越快）：用户标定 = 原 0.28 的 40% */
    riseHeatScale: 0.08,
    /** 战斗中的自然散热（/s）：v0.2.2 = 0——温度只升不降，唯一出路是还原注入/里程碑/水池 */
    coolInCombat: 0,
    /** 非战斗散热（/s）：v0.2.2 = 0（同上，温度压力常驻） */
    coolOutOfCombat: 0,
    /**
     * 反应热除数：每次氧化/还原命中的升温 = |ΔH| / 此值。
     * 氧化命中是高频事件（一层 80-120 次），除数过小（旧值 30 → 远程怪 +9.5°/击）
     * 会让反应热完全淹没被动升温，"还没见到 Boss 就熔毁"。240 使一整层
     * 大约落在 45-55°（过热边缘），Boss 战才有机会逼近临界。
     */
    /**
     * 自适应难度（v0.2.2）：温度随「通关推进速度」上升——
     * 房间清空快于 par 秒 = 高压，慢于 par×2 = 低压。攻击反应热已移除。
     */
    pacingParSeconds: 45,
    /** 推进最快时的单次房间升温（°） */
    pacingMaxRise: 10,
    /** 推进最慢时的单次房间升温（°） */
    pacingMinRise: 2,
    /** 波次冷却随温度缩短的上限与系数（§6.1 过热 ⇒ 敌人更凶） */
    waveCooldownMin: 0.6,
    waveCooldownBase: 4,
    waveCooldownHeatScale: 3.2
  },
  overload: {
    /**
     * 过载触发阈值：温度超过第二阈值（60° 过热线）即进入过载。
     * 定位变更：过载从"自由电子满仓"改为纯温度机制——高温本身就是必须管理的状态，
     * 降温只由水池与事件提供（m17275 已移除还原态攻击降温），避免玩家在电子满仓时
     * 被"满仓=过载"的隐性条件莫名其妙扣血。
     */
    tempThreshold: 60,
    /** 过载自损（HP/s）：高温灼烧，速率温和（0.4/s ≈ 250 秒燃尽满血），压力而非秒杀 */
    selfDamagePerSec: 0.4,
    /** 触发后的宽限期（秒）：温度冲线瞬间给玩家反应时间（切还原/撤离） */
    graceSec: 2.5,
    /** 过载期间的伤害补偿倍率：冒险顶热输出的回报 */
    damageMult: 1.25
  },
  samples: {
    /** 击杀基础样本 */
    killBase: 1,
    /** 每多少度额外 +1 样本（温度换收益） */
    killHeatDivisor: 25,
    /** 撤离完成的基础奖励（与携带样本相加后再乘撤离点倍率） */
    extractionBase: 2,
    extractionHeatDivisor: 20,
    /** 最终 Boss 击败后的通关奖励（撤离结算时一次性发放） */
    finalClearBonus: 60,
    /** 隐藏撤离点「稀有样本」奖励（一次性，不吃倍率） */
    hiddenExtractionBonus: 15
  },
  economy: {
    /**
     * 死亡是否丢失携带样本。
     * 设计依据 §13.1：样本是"撤离带出"的资源；§1.2 核心循环「死亡丢失未保险样本」。
     * 死亡仍然保留累计击杀/深度/Boss 进度（Fail forward 体现在成长，而不是样本）。
     */
    loseCarriedSamplesOnDeath: true,
    /** 遗物升级花费（Lv1→2 / Lv2→3） */
    relicUpgradeCosts: [15, 30] as const,
    /** 武器升级花费（Lv1→2 / Lv2→3，见 weapons.ts 同步维护） */
    weaponUpgradeCosts: [8, 20] as const
  },
  combat: {
    /** 伤害数字上限展示（超过则折叠为 "999+"，避免长数字糊住战斗区） */
    damageNumberCap: 999,
    /** 命中定格期间钟停上限，防止祝福叠满后顿感变卡顿 */
    maxHitStop: 0.12,
    /**
     * 失控取消（卫戍协议 11-limits「取消而非截断」的同款规则）：对电子储备 ≥80%
     * 的目标单发夺取 ≥7 颗 → 整击取消（一颗都拿不到）。无限堆单发倍率反而亏输出，
     * 正确打法是先普攻削储备再倾泻爆发——把数值上限做成负向决策。
     */
    runawayCancelThreshold: 10,
    /** 特殊攻击单次消耗自由电子上限 */
    specialMaxConsume: 3,
    /** 基础攻击间隔（秒）：所有武器冷却的单一真相源 */
    baseAttackInterval: 0.4,
    /**
     * 用户 m18021 第 3 条：武器攻击 CD 的手感修正（与 baseAttackInterval 一起构成 CD 的单一真相源）。
     * 依据：近战要贴身缠斗、吃接触伤害的风险更高，给更快的出手（×0.85）；
     * 远程能先拉开距离再输出，用略慢的节奏（×1.1）补偿射程与安全边际。
     * weapons.ts 的 cooldown = baseAttackInterval × 本表对应项；attack() 再乘玩家冷却缩减。
     */
    weaponCooldownMult: {
      melee: 0.85,
      ranged: 1.1
    },
    /** 基础自由电子上限（商店扩容 +1×2，硬上限 = MAX_FREE_DOTS 6） */
    baseFreeElectrons: 5,
    runawayFullRatio: 0.8,
    /** 波次等价替换（卫戍协议 08「换怪不换难度」）：加权抽中后按此概率换成战力相近的同类敌人 */
    equivalentSwapChance: 0.5,
    /** 等价替换的战力容差（±25% 内视为等价） */
    equivalentSwapTolerance: 0.25,
    /**
     * 近战攻击前摇（秒）：先给出可读预警、再结算伤害（Hades「敌人意图必须 100% 可读」）。
     * 两条伤害路径各给一个值，压迫感不同：
     * - 追击者的范围爆（半径 100）给 0.35s：走位够快躲得掉，正在挥砍时躲不掉；
     * - 贴身接触伤害（半径 76）只给 0.3s：双方本来就贴在一起，保留「贴脸就要吃伤害」的
     *   压迫感，免得拉扯成了无脑解法。
     */
    meleeWindupSeconds: 0.35,
    contactWindupSeconds: 0.3,
    /**
     * 坦克冲撞前摇（秒）。冲撞原先没有任何预兆，玩家只能靠"它离我 120px 以上"这种
     * 距离规则去反推，而不是看画面。前摇期立一条指向线并钉在原地蓄势。
     */
    tankChargeWindupSeconds: 0.5
  },
  /** 反应层数（借鉴 bonds 层系统）：电子转移累积催化层数，全局线性加成 + 里程碑掉落 */
  reaction: {
    /** 每层全局伤害 +0.2%（线性，不设乘区叠加，防指数崩坏） */
    damagePerLayer: 0.002,
    /** 反失控硬上限：999 层后不再增长 */
    layerCap: 999,
    /** 里程碑掉落：按序领取，层数只增不减 */
    milestones: [
      { at: 25, reward: 'samples', amount: 10, label: '样本 +10' },
      { at: 50, reward: 'electron', amount: 1, label: '自由电子 +1' },
      { at: 100, reward: 'cool', amount: 30, label: '降温 30°' },
      { at: 200, reward: 'damage', amount: 0.10, label: '永久伤害 +10%' },
      { at: 400, reward: 'electron', amount: 2, label: '自由电子 +2' }
    ] as const
  },
  /** 祝福池局内禁用（卫戍协议「每局随机禁用盟约」）：强制每局换 build、防背版 */
  upgrades: {
    runDisabledCount: 2
  },
  /**
   * 局内经济：样本（局内货币）与诡商货架。
   *
   * 定价全部取 5 的倍数是**硬约束**（`priceAnchor`），抄 Hades 的可预期性：
   * Charon 的 150 Obols 之所以让人敢花钱，就是因为玩家能心算「还差多少」。
   * `validateBalance` 会断言这条规则，改价时手滑成 23 会被单测拦下。
   */
  economy2: {
    /** 所有定价必须是这个数的倍数 */
    priceAnchor: 5,
    /** 诡商货架格数 */
    shopSlots: 4,
    /** 每层必出的「提纯台」保底稀有 */
    guaranteedRarePerLayer: 1,
    /** 货架类型开放的层数门槛 */
    gearFromLayer: 1,
    dyeFromLayer: 2,
    evolutionFromLayer: 3,
    /** 战斗房清空的基础样本奖励 */
    couponsPerRoom: 8,
    /** 按房间深度的递增（每深入一间） */
    couponsPerDepth: 2,
    /** 精英房倍数 */
    eliteMultiplier: 2,
    /** 宝箱奖励 */
    couponsPerChest: 20,
    /** 结算折算：撤离成功时 1 局内样本 = N 局外样本（0.5 = 撤离折扣） */
    couponToSample: 0.5,
    /**
     * 定向投资（对标集成战略「前瞻性投资」）：
     * 每次 1 样本 → 投资储备余额 +1，余额**跨局继承**，用于解锁色谱图鉴。
     */
    investUnit: 1,
    investReserveCap: 120,
    /** 货架商品定价（按 kind 分档） */
    prices: {
      supply: 25,
      gearCommon: 40,
      gearRare: 75,
      gearEpic: 120,
      dye: 25,
      evolution: 30
    }
  }
} as const;

/**
 * 平衡自检：供单测断言关键区间，避免手滑改出破坏体验的数值。
 * 返回违规项列表（空数组表示通过）。
 */
export function validateBalance(): string[] {
  const issues: string[] = [];
  if (BALANCE.player.maxVelocity < 200 || BALANCE.player.maxVelocity > 1200) {
    issues.push('maxVelocity 超出可玩区间 200-1200');
  }
  // 自然散热已移除（v0.2.2）：温度只升不降，靠还原注入/里程碑/水池回落
  if (BALANCE.temperature.coolInCombat !== 0 || BALANCE.temperature.coolOutOfCombat !== 0) {
    issues.push('自然散热应为 0（设计决策：温度只升不降，降温走还原注入）');
  }
  if (BALANCE.dash.cooldownSeconds <= 0) issues.push('冲刺冷却必须为正');
  if (BALANCE.samples.killHeatDivisor <= 0) issues.push('killHeatDivisor 必须为正，避免除零');
  if (BALANCE.overload.selfDamagePerSec <= 0) issues.push('过载自损速率必须为正');
  if (BALANCE.overload.tempThreshold < 60 || BALANCE.overload.tempThreshold > 80) {
    issues.push('过载阈值应落在过热区（60-80）之间，过低会长期过载、过高则机制无法触达');
  }
  if (BALANCE.economy.relicUpgradeCosts[1] <= BALANCE.economy.relicUpgradeCosts[0]) {
    issues.push('遗物升级花费必须递增');
  }
  if (BALANCE.economy.weaponUpgradeCosts[1] <= BALANCE.economy.weaponUpgradeCosts[0]) {
    issues.push('武器升级花费必须递增');
  }
  // 定价锚点：Hades 的可预期性来自「玩家能心算」，定价一旦出现零头就废掉这个前提
  const e2 = BALANCE.economy2;
  if (e2.priceAnchor <= 0) issues.push('定价锚点必须为正');
  for (const [key, price] of Object.entries(e2.prices)) {
    if (price % e2.priceAnchor !== 0) {
      issues.push(`诡商定价 ${key}=${price} 不是 ${e2.priceAnchor} 的倍数（会破坏可心算性）`);
    }
  }
  if (e2.shopSlots < e2.guaranteedRarePerLayer) {
    issues.push('货架格数必须 ≥ 保底稀有数，否则「每层必有提纯台」无法兑现');
  }
  if (e2.couponToSample <= 0) issues.push('局内样本折算率必须为正');
  if (e2.investReserveCap <= 0) issues.push('投资储备上限必须为正');
  return issues;
}