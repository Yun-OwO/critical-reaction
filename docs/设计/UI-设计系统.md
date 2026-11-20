<!-- tm_board_write · 2026-11-20T13:37:42.393Z · role=architect · session=20261120-213742 -->
# UI 设计系统 —— 游戏内 HTML UI 大改版（设计文档 v1）

> 状态：设计稿，未实现。目标：一次性、激进重构，可大幅重写现有 DOM/CSS/面板逻辑。
> 候选方案（先列出再收敛）：
> - **A. 渐进修整**：在现有 index.html 上逐面板修补。→ 改不动：3 个 :root 块、2400+ 行 CSS、类名无契约，修一处漂一处，正是现状的成因。否决。
> - **B. 双轨迁移**：新组件层与旧面板并存，按面板逐个切换。→ 迁移期两套排版语言并存，恰是用户抱怨的「设计语言不统一」，且半成品违背用户「不要半成品」要求。否决。
> - **C. 全量重写 DOM/CSS + 新建 UI 组件层模块（采纳）**：一次换掉 index.html 内联样式与面板 markup，新建 src/ui/kit/* 组件契约，各 TS 面板渲染函数改为输出组件 API。代价：一次大 PR + 需同步更新测试快照；换来唯一一套设计语言与可测的组件契约。**采纳 C。**

## 1. 设计原则

1. **一层一事**：每个面板一个视觉焦点；首屏只呈现「当前能做什么」，说明文字一律延迟到点选之后。现状病因：大厅面板把设置项、提示行、版本号、快捷键说明全部常驻同屏（如 settings-hint 一次拼 3 条提示，Menu.ts:49-55），玩家视线没有落点。
2. **移动优先的物理尺寸**：一切交互尺寸以物理毫米下限设计（对齐 src/game/ui/uiScale.ts:58 的 MIN_READABLE_MM = 2.0mm），触控目标 ≥ 48×48 CSS px。现状「像网页」的直接原因：文本字号 0.625–1.5rem 共 8 档、按钮仅 border+文字、面板依赖页面级滚动——这是文档流思维，不是屏幕思维。
3. **一处一描边、一屏三字阶**：一个屏最多 3 档字号（标题/正文/辅助），一个组件只允许一种描边宽度；描边、圆角、阴影只允许来自 token。现状 border 宽 1/1.5/2px 混用、box-shadow 20+ 种写法（index.html:327-443、1746-1832），这就是「杂乱」的来源。
4. **动效只有四个时长**：120/180/260/420ms，各配唯一缓动（§5）。禁止散写 keyframes；闪烁与时长不均的根因是各面板手写动画 + 与 renderGate 的 loop.sleep() 竞态。
5. **DOM 是输出，组件是契约**：面板 TS 不再拼 innerHTML 字符串，统一调用 src/ui/kit 组件函数产出 DOM。类名、状态、无障碍天然一致，测试可对组件而非字符串断言。

## 2. 设计系统契约（index.html:33-63 的 :root 整体替换为下方）

### 2.1 Token 表（可直接落 :root）

`css
:root {
  /* 色彩（沿用现有字面色值，不新增色相） */
  --cr-bg-0: #0e1524; --cr-bg-1: #0b1420; --cr-bg-2: #06111d;
  --cr-bg-glass: rgba(6,17,29,.92);
  --cr-line-1: rgba(103,232,249,.18); --cr-line-2: rgba(103,232,249,.35);
  --cr-accent: #67e8f9; --cr-accent-dim: rgba(103,232,249,.6);
  --cr-mint: #6ee7b7; --cr-gold: #fde047; --cr-danger: #fb7185; --cr-violet: #c084fc;
  --cr-text-hi: #e8f4fb; --cr-text-md: #cbd5e1; --cr-text-lo: #9adbec; --cr-text-dim: #64748b;
  /* 字阶（一屏最多 3 档：t0 标题 / t1 正文 / t2 辅助） */
  --cr-fs-t0: 1.125rem;  /* 18px 面板标题 */
  --cr-fs-t1: 0.875rem;  /* 14px 正文/按钮 */
  --cr-fs-t2: 0.6875rem; /* 11px 辅助（≥2.0mm@dpr2.75 可读下限） */
  /* 间距刻度（只用这 5 个值） */
  --cr-sp-1: 4px; --cr-sp-2: 8px; --cr-sp-3: 12px; --cr-sp-4: 16px; --cr-sp-6: 24px;
  /* 圆角（2 档） */
  --cr-r-s: 6px; --cr-r-m: 12px;
  /* 描边（1 种宽度、2 种强度） */
  --cr-bw: 1px;
  --cr-bd-soft: var(--cr-bw) solid var(--cr-line-1);
  --cr-bd-hard: var(--cr-bw) solid var(--cr-line-2);
  /* 阴影（3 档，替代 20+ 种 box-shadow） */
  --cr-elev-1: inset 0 1px 0 rgba(255,255,255,.05);
  --cr-elev-2: 0 4px 16px rgba(0,0,0,.45);
  --cr-elev-3: 0 0 24px rgba(var(--cr-neon-cyan), .34);
  /* 动效（4 档时长 × 2 条曲线） */
  --cr-d-press: 120ms; --cr-d-exit: 180ms; --cr-d-enter: 260ms; --cr-d-page: 420ms;
  --cr-ease-out: cubic-bezier(.22,.61,.36,1);
  --cr-ease-in:  cubic-bezier(.55,0,.55,.2);
  /* 触控 */
  --cr-touch: 48px;   /* 最小触控边 */
  --cr-touch-h: 44px; /* 最小触控高（行/条内） */
}
`

### 2.2 硬规则（review 逐条可查）
- 一个屏最多 3 档字号（t0/t1/t2）；数字大读数用 t0，同屏 ≤1 处。
- 一个组件一种描边宽度（--cr-bw）。取消现有 1.5px/2px border。
- 间距只用 5 个刻度；面板内边距 --cr-sp-4，条目间隙 --cr-sp-2。
- 面板不产生文档滚动：面板视口 = 100dvh，超一屏走分页/抽屉（§4）。
- backdrop-filter 全文件只允许面板本体一处（现状 --cr-glass-blur:26px 多层叠加，index.html:1733-1740，是移动端面板卡顿直接来源之一）；列表/行/卡片一律实色 --cr-bg-1 + --cr-elev-2。
- 所有可点元素必须是 `<button>`，统一走 .cr-btn 族类名。

## 3. 组件清单与 API（新模块 src/ui/kit/）

- src/ui/kit/tokens.ts：token 常量 + 类型（TS 侧与 :root 同源）。
- src/ui/kit/components.ts：纯函数组件——入参 props，返回 HTMLElement（不拼字符串）。
- src/ui/kit/sfx.ts：从 Menu.ts:667 抽出的 `uiSfx(key: string, volume = 0.7): void`（改为导出）+ document 级事件委托自动发声。
- src/ui/kit/index.ts：统一出口。

### 3.1 组件清单

| 组件 | 类名 | 结构 | 状态 |
|---|---|---|---|
| 主按钮 | .cr-btn[data-variant=primary] | button > span.cr-btn-label | default/hover/active/disabled |
| 次级按钮 | .cr-btn[data-variant=ghost] | 同上 | 同上 |
| 图标按钮 | .cr-btn-icon[aria-label] | button > svg.cr-icon | 同上 + focus-visible |
| 标签 | .cr-tag[data-tone] | span | selected |
| 行 | .cr-row | div > .cr-row-label + .cr-row-value(button) | pressed |
| 卡片 | .cr-card[data-rarity] | div > .cr-card-icon + .cr-card-body | default/selected/disabled |
| 分区 | .cr-section | section > h2.cr-section-title + 内容 | — |
| 抽屉 | .cr-drawer[hidden] | div > header + .cr-drawer-body | open/closing |
| 底部操作条 | .cr-actionbar | div > 主/次按钮组 | — |
| 空状态 | .cr-empty | div > 图标 + 一句话 | — |
| 数值条 | .cr-meter | div > .cr-meter-fill[style=--pct] | low/ok |
| 进度环 | .cr-ring | svg circle[stroke-dasharray] | — |

### 3.2 「以后所有面板都用它」的最小示例

`html
<section class="cr-panel" id="gear-panel" hidden>
  <header class="cr-panel-head">
    <h1 class="cr-fs-t0">装备库</h1>
    <button class="cr-btn-icon" data-close aria-label="关闭"><!-- ✕ svg --></button>
  </header>
  <div class="cr-panel-body"><!-- 组件们 --></div>
  <footer class="cr-actionbar">
    <button class="cr-btn" data-variant="primary">装备</button>
    <button class="cr-btn" data-variant="ghost">返回</button>
  </footer>
</section>
`

`css
.cr-panel { position: fixed; inset: 0; display: flex; flex-direction: column;
  background: var(--cr-bg-glass); backdrop-filter: blur(16px); /* 全文件唯一一处 */
  color: var(--cr-text-hi); font-size: var(--cr-fs-t1);
  animation: cr-panel-in var(--cr-d-enter) var(--cr-ease-out); }
.cr-panel[hidden] { display: none; }
.cr-panel-head { flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: var(--cr-sp-3) var(--cr-sp-4); border-bottom: var(--cr-bd-soft); }
.cr-panel-body { flex: 1; overflow: hidden; padding: var(--cr-sp-4); min-height: 0; }
.cr-actionbar { flex: none; display: flex; gap: var(--cr-sp-2);
  padding: var(--cr-sp-3) var(--cr-sp-4) calc(var(--cr-sp-3) + env(safe-area-inset-bottom)); }
.cr-btn { min-height: var(--cr-touch-h); min-width: 96px; padding: 0 var(--cr-sp-4);
  border: var(--cr-bd-hard); border-radius: var(--cr-r-s); background: transparent;
  color: var(--cr-accent); font: inherit; letter-spacing: .06em; cursor: pointer;
  transition: transform var(--cr-d-press) var(--cr-ease-out), background var(--cr-d-press); }
.cr-btn:active { transform: scale(.97); }
.cr-btn[data-variant="primary"] { color: var(--cr-bg-2); background: var(--cr-accent); }
.cr-btn:disabled { opacity: .4; pointer-events: none; }
.cr-btn:focus-visible { outline: 2px solid var(--cr-accent); outline-offset: 2px; }
`

`ts
export function button(props: { label: string; variant?: "primary" | "ghost";
  icon?: IconName; onClick?: () => void }): HTMLButtonElement;
export function card(props: { icon?: IconName; title: string; sub?: string;
  rarity?: "common" | "rare" | "legendary"; selected?: boolean;
  onClick?: () => void }): HTMLButtonElement;
export function section(title: string, ...children: HTMLElement[]): HTMLElement;
`

无障碍（全组件强制）：focus-visible 双环 outline；图标按钮 aria-label 必填；触摸目标 ≥44px；disabled 用 opacity+pointer-events 而非移除节点；卡片选择态同时设 aria-pressed。

## 4. 移动端信息架构（393×873 首屏清单）

总策略：**分层披露**——首屏 = 选择项 + 当前值；说明文字延迟到点选后显示在面板底部固定说明区（常驻但只 2 行）。长列表一律 2 列网格（卡片 168×96）或横向轮播，不做单列长表。

| 面板 | 393×873 首屏必须看到 | 需翻页/抽屉才看到（上限） |
|---|---|---|
| 设置 | 4 个分区入口行（画面/声音/操作/游戏性），各显当前值 | 设置项进二级抽屉，每屏 ≤8 行 |
| 染色台 | 双色轮（压缩到高 200px）+ 中央结果色 | 9 色全列走轮选，不摊开 |
| 遗物柜 | 槽位状态条 + 2 列稀有度分组卡片网格 | 遗物详情进抽屉 |
| 武器 | 当前武器大卡 + 3 个升级按钮 | 形态列表进抽屉 |
| 装备库 | 4 槽 2×2 + 携带格 4 列×1 行 | 仓库网格进抽屉，说明进固定说明区 |
| 状态面板 | 2×2 装备槽 + 角色 + 5 行核心属性 | 携带物品/全部祝福进左右抽屉 |
| 三选一 | 3 卡竖排，卡高 ≤200px | 长说明卡内截断 2 行 |
| 结算 | 总分 + 4 项核心统计 + 1 个继续按钮 | 明细折叠进「展开详情」 |
| 事件 | 标题 + 2–3 选项按钮 | 结果文案在选项后出现 |

规则：任何面板本体滚动距离 0（抽屉内部允许 ≤2 屏）；底部操作条固定，safe-area 用 env(safe-area-inset-bottom)。

## 5. 动效规范

| 用途 | 时长 | 曲线 | 实现 |
|---|---|---|---|
| 按压反馈 | 120ms | ease-out（scale .97） | :active transition |
| 退场/关闭 | 180ms | ease-in | .is-exiting 类，animationend 后写 hidden |
| 进场/打开 | 260ms | ease-out | animation: cr-panel-in |
| 页面级切换（三选一卡/结算展开） | 420ms | ease-out | 仅容器级一次动画 |

消除闪烁与竞态：
1. **首帧闪烁**：hidden → 移除 hidden 的同帧加 .cr-open；只用 animation，不用「transition + 双 rAF」写法。
2. **布局跳变**：容器 100dvh + flex 三段（head/body/actionbar），body overflow hidden；禁止 JS 动画改尺寸（染**色轮 applyPadding（Menu.ts:292-299）改为容器高度固定）。
3. **字体切换**：全站唯一字族 --cr-font-body（monospace）；CR Title 子集字体只在 #start-overlay 用；随重写清除 8 档 font-size。
4. **与 loop.sleep() 竞态**：renderGate 机制不变（src/ui/renderGate.ts:51 sync），约定退场动画结束后才写 hidden/移除 .show（180ms）；GameScene.ts:786、3033、4091 已是此模式，收敛到 kit 的 `closePanel(el)` 帮助函数，status-overlay 补齐一致处理。

## 6. 音效覆盖矩阵

现有 key（Menu.ts 实证）：toggle、deny、upgrade、confirm、panel-open、collapse、alert。「新」= 需新增。

| 交互元素 | 音效 key | 现状 |
|---|---|---|
| 按钮按下（所有 .cr-btn） | click（新） | 缺：普通按钮无声 |
| hover（桌面） | hover（新，音量 0.15） | 缺 |
| 面板开 | panel-open | 有（Menu.ts:538 等） |
| 面板关 | collapse | 有（Menu.ts:780 等）；局内 4 遮罩无关闭音（GameScene.ts 侧零调用） |
| Tab 切换 | tab（新；现误用 alert 0.5，Menu.ts:768） | 改 |
| 确认（购买/装备） | confirm | 有（Menu.ts:623） |
| 升级 | upgrade | 有（Menu.ts:488） |
| 取消/返回 | cancel（新） | 缺，现用 collapse 兼 |
| 拒绝（槽满/未解锁） | deny | 有（Menu.ts:478 等） |
| 报错 | error（新） | 缺 |
| 抽屉/说明区展开 | open（新） | 缺 |
| 炮武器普攻发射 | AudioDirector 新增合成层 | 用户点名需增强（§9 P3） |

实现：kit/sfx.ts 事件委托——document 上 capture 监听 click/pointerenter，按 target.closest(".cr-btn/.cr-tab/.cr-drawer") 映射 key，一次覆盖全部组件；特殊语义（deny/upgrade）仍显式调用。不新增运行时依赖、不加音频文件，走 AudioDirector 既有合成路线。

## 7. 状态面板与结算面板重构方案

### 现状卡顿根因（读码结论）
1. `buildStatusPanel()`（src/game/scenes/GameScene.ts:848）每次打开 `body.innerHTML = …` 全量重建 40+ 节点，随后逐元素绑定监听（GameScene.ts:932-950 querySelectorAll），同步 layout；高 dpr 真机一次大表 innerHTML + 立即动画 = 掉帧。
2. 面板 CSS 大量 text-shadow/box-shadow（index.html:327-443）+ backdrop blur 叠加，首帧 paint 极贵。
3. show/hide 用 classList 直接切（GameScene.ts:824/833），无退场帧管理，与 renderGate sleep 时序抢帧。

### 重写策略
- **结构**：status-overlay 改固定骨架（§3.2 cr-panel），打开只更新数据节点，不重建 DOM。新函数 `updateStatusPanel(data)`：装备槽 4 节点、属性 5–7 行、携带格 8 格全部预建、按引用更新（textContent / style.setProperty）。
- **渲染策略**：进场动画只做容器一次（260ms opacity + translateY 12px），取消逐行 stagger（现状逐元素 animation-delay 是闪烁感主源）；阴影降为 --cr-elev-2；backdrop-filter 仅 overlay 层一处。
- **结算面板**：report-panel（GameScene.ts:735-786）同样改「骨架常驻 + 数据更新」；明细行折叠，展开时才填充。两组面板共用 kit 的 `bindPanel(el, renderFn)`：首次 open 建 DOM，之后只 patch。
- **验收数值**：打开到可交互 < 260ms；打开帧无 >33ms 帧（DevTools Performance 实测）；重复 open/close 两次后 #status-panel-body childElementCount 不变（写成 vitest 断言，新增 tests/statusPanelDom.test.ts）。

## 8. 地图交互点视觉方案

统一「装置」语汇四层编码：**底座**（深色盘 --cr-bg-2，形状分类：圆座=功能台 / 菱座=商店 / 方座=信息）+ **描边环**（功能色）+ **中央图标**（iconTextureKey 白描边，tint 功能色）+ **状态灯**（顶点小圆：mint=可用 / gold=待交互 / dim=已用完）。玩家靠「形状→类别、图标→具体、灯→状态」三层即可辨别，不再靠猜。

九个交互点的图标映射（iconPaths.ts 现有 ICON_PATHS）：染色台=burner、遗物柜=relicCell、武器架=attack、装备库=bag、设置终端=terminal、反应核心=reactor、宝箱=invest（可换新增 chest）、事件终端=schoolCat 或新增 event、商人=merchant。宝箱/事件终端如需专属图形，在 ICON_PATHS 增补 2–3 条 path（24×24 视框、细描边规范同文件头注释），assets/icons/*.svg 由 tools/build-icons.mjs 重生成（tests/localSvgIcons.test.ts 锁定一致性）。

Phaser 实现路径（读码确认的真实 API）：
- 静态底座/描边环：烘进 world-atlas——src/game/fx/WorldLayer.ts:102 `bakeWorldAtlas(scene, enemyKeys)`，在 FRAME_SIZE（WorldLayer.ts:67）注册新帧如 wl-socket 64×64，成员经 SpriteGPULayer 一次 instanced draw，整层只绑一张图集（WorldLayer.ts 头注释约束）。
- 动态状态灯/悬浮标签：少量对象用普通 Image/Text（setTint 切状态），不走批层。
- 图标纹理：src/game/visual/IconBaker.ts:75 `iconTextureKey(name) → "icon:"+name`，BootScene 已烘 24 视框白描边纹理，直接 setImage(iconTextureKey("merchant")) 后 tint。
- 呼吸光效：src/game/fx/ShapeBatch.ts:129 `new ShapeBatch(scene, capacity, blend, depth)`（ADD 混合，blendMode SKIP_CHECK 由类自管）。
- 所有装置由新增 src/game/visual/Stations.ts 的 `spawnStation(kind, x, y)` 统一创建，九种交互点同一构图、只换图标与状态灯颜色。

## 9. 实施拆解（按阶段，独立可合、独立回滚）

前置备份：重构开始前打 tag `pre-ui-overhaul`，并把 index.html 备份到 docs/设计/index.html.bak-<date>。

**P0 令牌与组件层**（不改任何面板行为）
- 改：index.html（:root 收敛为 §2.1 一处，删除现存的另外两个 :root，index.html:1637、1732）；新增 src/ui/kit/{tokens,components,sfx,index}.ts + tests/kit.test.ts。
- 验收：vitest 全绿；kit.test 断言 button/card 的 DOM 结构与 aria；页面无视觉变化（start-overlay 与大厅截图对比）。
- 风险：低。回滚：删除 kit 模块即回。

**P1 大厅 5 面板重写**
- 改：index.html（settings/dye/relic/weapon/gear 五面板 markup → cr-panel 骨架，删除面板级旧 CSS 约 1200 行）；src/ui/Menu.ts（renderSettings:60 / renderDyeWorkbench:220 / renderRelicPanel:401 及武器、装备库渲染函数改用 kit 组件；showPanel:34 改 cr-panel 语义；renderGate PANEL_IDS（renderGate.ts:28）不变，无需改）。
- 验收：393×873 下五面板零滚动（Playwright 截图 scrollHeight == clientHeight）；所有按钮 ≥44px；§6 音效矩阵落地（委托发声，DOM 事件测试断言）。
- 风险：Menu.ts 约 800 行重写；染**色轮滚动/吸附逻辑（Menu.ts:279-378）必须原样保留行为。回滚：revert 后旧 CSS 恢复。

**P2 局内遮罩重写**
- 改：src/game/scenes/GameScene.ts（buildStatusPanel:848 → updateStatusPanel 数据绑定；showRunReport:735、showUpgradeSelection:2929、openEventOverlay:3928 改 kit 组件 + 容器级动画）；src/game/scenes/UIScene.ts（HUD 与 ☰ 按钮换 .cr-btn 族）。
- 验收：状态面板重复 open/close DOM 节点数不变（tests/statusPanelDom.test.ts）；打开帧无 >33ms 帧；upgrade-overlay 卡片进场为单容器 260ms。
- 风险：GameScene 8000+ 行，只换 render 片段、不动战斗逻辑；tests/hudSnapshot.test.ts、tests/claimsMatchImplementation.test.ts 需同步更新。回滚：按函数 revert。

**P3 打击感与音效补全**
- 改：AudioDirector 普攻发射音（短促 click + 低频 punch 合成层）；kit/sfx 全覆盖（§6）；开炮瞬间屏幕微 shake（尊重 settings.shakeEnabled，SettingsState 已有开关）。
- 验收：音效矩阵逐项人工过 + 委托事件测试；炮击帧有 shake + 双层音（录屏检查）。
- 风险：低。

**P4 地图交互点装置化**
- 改：iconPaths.ts 增补 chest/event 图标；tools/build-icons.mjs 重生成；新增 src/game/visual/Stations.ts；LobbyScene 各交互点换装；WorldLayer.ts bakeWorldAtlas 注册 wl-socket 帧。
- 验收：九交互点截图四层齐备；tests/localSvgIcons.test.ts 绿。
- 风险：world-atlas 布局变化需 GpuPrewarm 真机验证。

**P5 清理与总验收**
- 删 index.html 死 CSS（预计 -1500 行）；全量 vitest（现 73 文件/976 用例）；真机 2000×900 + 竖屏 393×873 / 横屏 873×393 截图清单。
- 总验收 = §2.2 硬规则逐条 + §4 首屏表逐项 + §5 时长仅四档（grep 校验无第五种 duration）。