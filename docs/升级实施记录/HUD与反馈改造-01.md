# HUD 与反馈改造-01（飘字移除 / 电子核心移除 / 状态面板 HTML 化）

对应提交：本批（v0.2.11）。
用户指令（2026-10-31）：**「移除所有飘字，改为其他反馈方式；ui左下角动态展示可完全移除，改用其他反馈方式；上一轮传的图片显示背包UI存在文字图标重叠错位，且没有动画，改用HTML面板」**。

---

## 一、移除所有飘字 → 多通道反馈

### 1.1 为什么删
飘字（伤害数字、`+N 样本`、`±N e⁻`、状态提示）每一个都是**一个独立的 Phaser `Text`/`BitmapText` 对象**，而 Phaser 的 Text 每个自带一张 UUID canvas 纹理 —— 一次提交就是一个独立的批处理断裂。更关键的是它们是**屏幕中央最密集的信息层**：混战时十几个数字互相压叠，既读不清也遮住了敌人本体。

### 1.2 替代方案（按语义分四类，全部无文字）
| 类别 | 原飘字 | 新反馈 |
|---|---|---|
| 伤害 | `showDamageNumber` | `damageImpact(x, y, amount, color)`：按量级分三档的 `fx-shard` 碎片爆发（大/中/小 = 10/7/4 片 + 尺寸 0.7/0.55/0.42），暴击量级再叠一批白色 `fx-spark` |
| 资源增减 | `showElectronDelta` / `±N 样本` | `feedbackElectron()` / `feedbackPop()`：目标点一圈碎片 + HUD 对应读数脉冲 |
| HUD 读数变化 | 无（原来是飘字） | `pulseHud(channel)`：对应 HUD 元素 70ms 缩放脉冲 + `hudCache.markDirty()`；`'danger'` 通道直接触发 `flashDamage()` |
| 事件播报（房间/波次/Boss 阶段） | `showRoomBanner()` 世界层 `add.text` | `emit('banner', { text, color })` → `UIScene.showEvent()`（屏幕上方 1/6 常驻横幅，已有淡出动画） |

**保留的 `add.text`（不是飘字）**：门/祭坛/商人/宝箱/水池/日志的**交互标签**、教程提示（`反应釜 / 房间探索`、操作说明、`跳过教程`）—— 它们在原地常驻、不逐帧更新、不淡出消失，是必要的可读性设施。

### 1.3 蓄力提示去文字
`specialChargeFx.label`（「蓄力中 · N⚡强化」/「蓄力完成 · 释放（强化 ×N）」）**整个字段删除**，进度全部由环表达，并把「可释放」从文字改成颜色信号：

```ts
const ready = gameState.freeElectrons > 0 ? 0x5cffb1 : 0xd8f4ff;
fx.outer.setStrokeStyle(9 + pulse * 3, ready, .85 + pulse * .15);
fx.inner.setStrokeStyle(4, 0xffffff, .6 + pulse * .4);
fx.tipCore.setFillStyle(ready, 1);
```

### 1.4 改动面
- `src/game/scenes/GameScene.ts`：57 处 `showFloatingText` + 24 处 `showElectronDelta` + 10 处 `showDamageNumber` 全部替换；删除 `combatTextPool` / `combatNumberPool` / `obtainCombatText` / `recycleCombatText` / `showFloatingText` / `showElectronDelta` / `showDamageNumber` 与 `HUD_FONT` import；新增 `cssHex()` / `feedbackPop()` / `feedbackElectron()` / `damageImpact()` / `pulseHud()`。
- `src/game/events/EventBus.ts`：`GameEvent` 联合类型新增 `'banner'`。
- `src/game/scenes/UIScene.ts`：`on('banner')` → `showEvent()`；`onHudPulse` 通道；`flashDamage()` 复用。

### 1.5 验证（浏览器探针，走真实入口 `toggleStatusPanel()`）
```
命中后文本对象计数  before 3 → after 3   （3 = 教程文本，非飘字）
   粒子计数          14 → 240
```
真机截图确认：命中只剩碎片，屏幕中央无数字。

---

## 二、左下角电子核心动态展示 —— 整段移除

`src/game/ui/electronCoreWidget.ts`(208) + `electronCoreGeometry.ts`(71) + `tests/electronCore.test.ts`(86) 全部删除。

**为什么删得起**：上一批刚把它从 12 个显示对象压到 5 个（`staticGfx` + `dynGfx` + 3 Text），真机实测它仍占 UIScene 渲染提交的 **0.67ms/帧**（原 1.1ms）。它的信息（价电子数 / 自由电子数）在 HUD 里本来就有读数，视觉上只是装饰。删除后 UIScene 渲染提交 0.85ms → **0.35ms**。

**替代**：价电子/自由电子的读数仍由 `electronValText`；变化时由 `pulseHud('electron')` 脉冲提示；过载用 `pulseHud('danger')` → 全屏红闪。HUD 布局改用 `hudX/hudY` 回填（不再依赖 `coreR` 锚点）。

---

## 三、状态面板改回 HTML（并修排版）

### 3.1 为什么改
Phaser 版 `InventoryUI.ts`(438) 的问题：文字与图标**重叠错位**（Phaser Text 的中文基线与图标精灵各自独立定位）、**没有入场动画**（一次性 `innerHTML` 等价物）、以及每个中文标签都是一张独立 canvas 纹理。

删除 `InventoryUI.ts`，`GameScene.buildStatusPanel()` 成为唯一路径，写 `#status-panel-body`（`index.html:1179` 的骨架与 CSS 早已存在）。

### 3.2 本批新修的排版缺陷（真机截图反馈）
| 缺陷 | 根因 | 修法 |
|---|---|---|
| 面板宽度比预期宽 39px | `.status-panel` **不在** `box-sizing: border-box` 规则组里 —— `width:645px` 之外又加了 `padding 36px + border 3px` | 把 `.status-panel` 加进 `.ui-panel, .event-panel, .report-panel` 那一条 |
| 右列文字被切在面板边缘 | `.status-grid` 的网格项默认 `min-width: auto`，长中文值把列撑破，再被 `.status-panel` 的 `clip-path` 切掉 | `.status-col { min-width: 0 }`、`#status-panel-body { overflow-x: hidden }`、行改 `flex-wrap: wrap` 兜底 |
| 装备槽印出「armor armor 空」 | `buildStatusPanel` 里手写 `const meta = { armor: 'armor', ... }[slot]`，把**英文槽位 id** 当标签印出来了 | 改用 `GEAR_SLOT_META[slot].name` + `iconSvg(resolveIconName(meta.icon))`，空槽显示「护甲 · 空」 |
| 空槽芯片的虚线失效 | 旧代码把 `style="border-style:dashed..."` 拼进 `class` 属性字符串（引号错位） | 改语义类 `.status-gear-chip.is-empty` |
| 一屏只读 5 行 | `max-height: calc(100vh - 112px)` 在 393px 高的横屏上只剩 281px | 改为 `calc(100vh - 24px)`（左右仍各留 56px 空白供点击关闭） |
| 最后一行被切一半、看不出能滚 | 滚动容器没有可滚动提示 | 底部 16px 渐隐 `mask-image` |
| `.status-col h2` 换行压到芯片 | `line-height` 太紧 | `line-height: 1.45` + `margin: 10px 0 6px` |
| 下内容贴到 16px 切角上 | 设计系统给面板加了 16px 右下斜切，而底部内边距只有 11px | `padding: 15px 20px 18px` |

### 3.3 动画（用户要求「没有动画」→ 补）
- `#status-overlay.show` 淡入 0.18s。
- `.status-col` 两列错峰入场 60ms / 130ms，`translateY(10px)` + 淡入，`.34s cubic-bezier(.2,.8,.25,1)`。
- `.status-boon` 芯片 pop-in 0.26s（`scale(.88)` → 1）。
- 面板本体沿用设计系统的 `lab-reveal`（切角展开 + 轻微缩放）。

### 3.4 门禁与真机验证
- `npm run vitest`：**64 files / 909 tests passed**（原 919 − 删除的 10 条 electronCore 用例）。
- `node tools/ui-layout-check.mjs`：**✓ 5 视口 × 4 面板全绿**（居中 ±2px、四边在视口内、字号 ≥2mm、触控 ≥7mm）。面板宽度：设置 510 / 事件 465 / 结算 325 / 状态 645。
- 真机（Adreno 650，横屏 873×393 @dpr 2.75）：`panel [114,12,645,369]`、`boxSizing: border-box`、`scrollH 436 / clientH 250`、**横向溢出 0**、芯片文案 `护甲 · 空 / 核心 · 空 / 背包 · 空 / 靴子 · 空`、最小字号 13px、关闭后 `paused: false`（不再卡死）。
- 真机截图：`/tmp/opencode/status-real2.png`（面板）与 `/tmp/opencode/status-real.png`（战斗中无飘字、v0.2.11）。

---

## 四、顺带修掉的两个工具（早就坏了）
- `tools/device-verify.sh`：activity 名 `com.critical.reaction.MainActivity` → `com.criticalreaction.game/.MainActivity`（旧值 `am start` 必然打空）；`du -h "$APG"` 拼写错误删除；logcat 的包名过滤 `critical.reaction` → `criticalreaction`。
- `tools/fps-breakdown.mjs`：**整篇重写**。旧版依赖早已不存在的 `sc.glowComposer` / `setForceComposite` / 近远景双尺度。新版走真机 CDP，读 `game.loop.frame` 增量（真步进，不是 rAF 回调间隔 —— 后者测的是浏览器供给节奏）+ `window.__framePacer` 的 `rafFps/divisor/capFps`，输出六段对照（base / 藏 GameScene 全部 / 藏 UIScene / 藏 Text / 藏 Graphics / 藏 Sprite-Image）。Adreno 650 实测全部落在 8.4–8.6ms / 116–120fps。

---

## 五、验证基线
| 项 | 结果 |
|---|---|
| `npx tsc --noEmit` | 0 错 |
| `npx vitest run --maxWorkers=2` | 64 files / **909 passed** |
| `node tools/ui-layout-check.mjs` | ✓ 全绿 |
| `npm run build` | ✓ 12.61s |
| `gradlew assembleDebug --offline` | ✓（APK 28,814,955 B） |
| `adb install -r` | 233 / 141 均 Success |
| 版本 | **0.2.11 / versionCode 13** |
| 真机 | Adreno 650：状态面板几何/文案/动画/关闭恢复全部正常；战斗 117.7fps（vsync 上限 120） |

---

## 六、仍未验证 / 遗留
1. **飘字替代的可读性只能人判**：尤其「过载/熔毁」这类警告事件现在只剩碎片 + 全屏红闪 + HUD 脉冲，是否够醒目需要用户实机确认。
2. 教程文本（`反应釜 / 房间探索`、操作说明、`跳过教程`）仍是 Phaser `Text`（3 个对象）—— 它们是常驻提示不是飘字，暂留；若要进一步降对象数可并入 HUD 缓存纹理。
3. 天玑 9400（141）已装 0.2.11，但**未在其实机验证**（用户正在使用该设备）。
4. 状态面板内容仍比一屏高（436 vs 250），需要滚动；横屏小屏下这是物理限制，若要一屏读全只能把两列改三列或改用可折叠分区。

---

## 七、第二轮：冲刺文字与中央事件横幅也删掉（用户 2026-10-31 追加）

用户原话：`ui左下角有冲刺就绪的字，可以移除；飘字没有删干净，中央上部还会显示温度上升等字样`

上一轮把「伤害/资源/世界层播报」清了，但仍留下两类**出场即消失的文字**。这一轮把它们一起清掉，并把判据写死：

> **飘字 = 出场即消失的文字。常驻读数不算飘字。**
> 血量、温度、电子、定位、武器名都在固定位置持续显示 —— 它们是仪表，不是飘字。

### 7.1 删掉的东西

| 对象 | 原行为 | 处置 |
|---|---|---|
| `dashText`（左下） | `冲刺就绪` / `冲刺冷却 1.3s` 常驻一行 | 字段/创建/更新/签名项全删；冷却改由**移动端冲刺按钮压暗**表达（`dashBtnCircle.setAlpha(0.35)` / `dashBtnText.setAlpha(0.5)`）；桌面端不再有任何冲刺文字 |
| `eventText`（中央 y=140） | 20 类事件横幅：`反应触发 · 温度上升`（就是用户看到的那条）、`⚠ 临界失控`、`撤离成功`、`Boss 进入阶段N`、`染色生效`、`房间清空`、`奖励：…` | 字段 + `showEvent()` 全删 |
| `weaponText`（底部中央） | `[武器名]` 出场即淡出 | 改成**常驻** `weaponValText`（底部中央，14px），换武器时只做 1.12→1 的缩放脉冲 |
| `barTopLimit` / `barBottomLimit` | 只为给 dashText 留行高 | 一并删除 |

### 7.2 事件改走的三条无文字通道

1. **HUD 读数脉冲**（既有 `pulseHud`，70ms scale tween + 只重画一次 HUD 缓存）：
   - `reaction` → `temperature`（失控额外 `danger`）
   - `extraction` → `danger`（成功）/ `temperature`（开始）
   - `dye` → `electron`；`treasure` → 按 kind 分派 `sample`/`electron`/`temperature`
   - `room` → `sample`；`boss.defeat` → `sample`
2. **常驻读数本身**：Boss 出场/阶段只脉冲 `bossNameText`（名字与血条本来就在屏幕上），换武器只脉冲武器名。
3. **全屏红晕**：`danger` 通道复用 `flashDamage()`（既有受伤红闪），不新建任何对象。

### 7.3 定位读数：横幅的「仪表化」替代

`locationText` 放左上角 `(40*s, 22*s)`、13px、`#9FD8E8`，进 HUD 缓存纹理（签名里带 `location` / `wave`，只有换层换房换波才重画）。

`setLocation()` 只接受**定位类**文本：
- `⚡ 波 N/M · xxx` → 只更新 `locationSuffix`（显示为「第一层 · 初级实验室 · 战斗房  波 1/2」）
- 含 `通道开启|撤离|通关` 的事件类 → **直接忽略**（避免一句话把当前定位覆盖掉）
- 其余 → 清空后缀

### 7.4 测试同步

- `tests/hudCache.test.ts`：`dashCd`/`dashReadyLabel` 两条用例 → 改为 `location`/`wave` 的签名用例；`base` 夹具换成新字段。
- `tests/claimsMatchImplementation.test.ts` 的「提示如实描述为 Boss 自身锁定」：原来断言 UIScene 横幅里有「锁定 3 秒」，横幅删掉后改断言 **GameScene 阶段3 分支的说明注释**（`如实描述为 Boss 过载锁定` / `只会让 **Boss 自己**停下`），并新增反向断言「字面量里不得再出现 `麻痹|锁定 3 秒`」。

### 7.5 验证

| 项 | 结果 |
|---|---|
| `npx tsc --noEmit` | 0 错 |
| `npx vitest run --maxWorkers=2` | 64 files / **909 passed** |
| `node tools/ui-layout-check.mjs` | ✓ 全绿（5 视口 × 4 面板） |
| Playwright 本地验证 | `locationText = "第一层 · 初级实验室 · 战斗房"`、`weaponValText = "[铂电极光剑]"`、`dashText/eventText/weaponText` 三个字段均不存在、UIScene 只剩 8 个 Text（全为按钮字与温度态）、`emit('reaction')` 前后文字列表**完全一致**（确认不再写字） |
| 真机 v0.2.12 | 左上定位读数、底部武器名正常；`FPS 83.4/121.1 · 供给 117 · 步进 103`；无冲刺文字、无中央横幅 |
| 版本 | **0.2.12 / versionCode 14**，APK 28,814,755 B，233 已装（141 掉线，No route to host） |

### 7.6 本轮新增的遗留

1. `GameScene` 仍保留 3 个教程 `Text`（标题 / 操作说明 / `跳过教程`）—— 常驻提示，不是飘字，但同样是独立对象；若要再压对象数可并入 HUD 缓存。
2. 世界层的**交互标签**（`[E]`、`宝箱 [E]`、`诡商 · 持有 N 样本` 等约 10 处）也是 `add.text`，它们跟随物件、常驻可见，属于场景标注而非飘字，本轮未动。
3. 桌面端冲刺冷却现在完全没有可视提示（设置面板里能看到数值），若用户需要，可加一个极轻的 HUD 图标而不回到文字。
