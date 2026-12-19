# Figma 制作规范（临界反应 · v1）

> 这不是审美建议，是**已被测试钉死的硬约束**。来源：`tests/svgDetail.test.ts`、`tests/roomThemeIcons.test.ts`、
> `tests/assetPaths.test.ts`、`tests/fontReadability.test.ts`。在 Figma 里画的东西只要过不了这几条，
> `scripts/figma-import.mjs` 会直接判 FAIL，进不了资产库。

---

## 0. 一句话结论

Figma 替代的是「画布」，不是「生成器」——它不生成美术，它让你精确地画；管线负责把你的画压进项目规范。
本项目 70 张资产全是矢量霓虹描边，这套画法与 Figma 的布尔运算/组件/描边对齐能力高度契合，
但**渐变、模糊、投影、图片填充这一整套「设计软件默认审美」在本项目里是禁项**。

---

## 1. 画布尺寸（Frame 尺寸 == viewBox，一个用途一个 Frame）

| 用途 | Frame / viewBox | 加载尺寸 | 实际显示 | 现有文件 |
|---|---|---|---|---|
| UI 图标（技能/装备/词条） | `24 × 24` | 24 | 16–24 | `assets/icons/*.svg`（39 张） |
| 房间图标（门） | `80 × 88` | 80×88 | 53 | `assets/sprites/icons/room-*.svg`（10 张） |
| 掉落物图标 | `96 × 96` | 96 | — | `boon-pickup.svg` |
| 敌人（普通） | `96 × 96` | 96 | 96 | `assets/sprites/enemies/*.svg` |
| 敌人（polymer） | `112 × 112` | 112 | 112 | `polymer.svg` |
| Boss | `192 × 192` | 384 | 192+ | `boss-*.svg` |
| 玩家 | `128 × 128` | 128 | 92 | `hydrogen-core.svg` |
| 场景装饰 | `64 × 64` | 64 | — | `decor/*.svg` |
| 长条装饰 | `256 × 64` | 256×64 | — | `decor/polymer.svg` |
| 地面贴片 | `375 × 135` | — | — | `decor/tile-surface.svg` |

**必须用 Frame，不要用 Group 当画布**：Group 导出时 bbox 会随内容漂移，viewBox 就跟着变，脚本会判 `viewBox` 不符。

---

## 2. 线宽阶梯（只有这些值合法）

```
1.2  1.4  1.6  1.8  2  2.2  2.4  2.6  2.8  3  3.2  3.4
```

**大画布（≥112px：玩家 128、Boss 192、polymer 112）额外允许 `3.6 / 3.8 / 4`** —— 这是既有画法
（玩家主轮廓 4、Boss 3.8），缩到 3.4 会让 128px 的角色明显变虚。

各档用法（照抄现有资产）：

| 部位 | 线宽 |
|---|---|
| 房间图标主轮廓 | 2.6 ~ 3.2 |
| 房间图标排线 | 1.2 |
| 玩家 / 敌人主轮廓 | 3.2 ~ 4 |
| Boss 主轮廓 | 3.8 |
| 暗面排线 | 1.2 |
| UI 图标描边 | 1.6 ~ 2 |

脚本会把任意线宽**吸附**到最近的合法档（并列取更粗），并在报告里逐条列出改了什么。

---

## 3. 图层顺序：主轮廓必须在最前

`svgDetail.test.ts` 读的是**文件里第一处 `stroke-width`**，用它判断主轮廓线宽有没有漂移。

- 正确：`outline` → `shade` → `hatch` → `core`
- 错误：`hatch` 在最前（Figma 常见，因为排线是最后画的却被你拖到了顶层）

脚本会自动把线宽最大的元素沿父链提到最前（只重排同级兄弟，不跨 `<g>` 的 transform/clip，几何不变），
但自己排好可以省掉一次 diff。

---

## 4. 明暗：硬边色块，禁止渐变

本项目的「五阶明暗」是**实色 + fill-opacity**，不是「一层渐变遮罩」：

| 阶 | 做法 |
|---|---|
| 深底 | `fill=#0b1622` + `fill-opacity=.92` |
| 暗面 | `fill-opacity=.90` |
| 受光面 | `fill-opacity=.75` |
| 贴边深色月牙 | 实心色块 |
| 亮边 / 亮芯 | 最亮一档 + 白色 `<circle>` 焦点 |

**禁用**（`R02` 禁项，测试硬性断言）：线性渐变、径向渐变、图层模糊、投影（Drop Shadow / feDropShadow）、
图案填充、图片填充、混合模式。

为什么：ADD 混合 + 渐变会把暗面压成透明、所有面拉成同一亮度——这是历史上房间图标「颜色单调、不像主角」
的根因，一次踩过就别再踩第二次。

脚本会把渐变**压平成首档实色**并报警告，但压平出来的图必然少了层次，正解是别用渐变。

---

## 5. 排线（hatch）

- 必须是**一个 Group**，组内**只有直线（Line）**；
- 线宽设在**组上**（`stroke-width=1.2`），不要每根线单独设；
- 间距均匀（现有资产用 6px 间距、`1.2` 线宽）。

脚本会把「含 `<line>` 的 `<g>`」统一成 1.2 并摘掉子线自带的线宽；测试要求所有排线组线宽都等于
`room-combat.svg` 的最细档（1.2）。

---

## 6. 颜色

- **房间图标的主轮廓色 = 该房间主题边界色**（`ROOM_THEMES[type].boundary`），脚本会核对是否出现在 stroke 集合里；
- 提亮只允许改 `fill-opacity` / 加亮色描边，**不允许改主轮廓色相**；
- 需要整体压暗时用 `fill-opacity` 或直接换更深的实色，**不要用图层透明度**（导出后是 `opacity`，会把描边一起压淡）。

---

## 7. 导出设置（逐条照做）

| 设置 | 值 | 原因 |
|---|---|---|
| Format | **SVG** | 位图进不了库（除流式贴图） |
| Include "id" attribute | 开 | 脚本会清理；不开也不影响 |
| Outline stroke | **关** | 一旦烘焙，线宽变成路径宽度，脚本无法吸附到阶梯 |
| Include bounding box / 背景矩形 | 关 | 会多出一个填满画布的 rect，viewBox 与画面对不上 |
| 缩放 | 1x | 绝对坐标不要被缩放成小数 |

**一个 Frame 一个文件**，文件名 = 目标资产名（`room-combat.svg`）。

---

## 7.5 免费档（Starter）能不能用？——能，但只有手动导出一条路

Figma 在 **2025-11-17** 改了 REST API 的限流口径，按「席位 + 资源所在计划」双维度计量：
用个人 access token 读 Starter 计划里的文件，**每月只有 6 次**（Rate Limits 文档原文）。
也就是说：免费档 ≠ 不能导出，而是**不能自动化拉取**——脚本一个月只能跑 6 次，等于不可用。

| 能力 | Starter（免费） | 与本项目的关系 |
|---|---|---|
| 手动导出 SVG / PNG | ✅ 不限次 | **主路径**，够用 |
| 文件读取 REST API | ⚠️ 约 6 次/月 | 不可用，别指望脚本自动拉 |
| 团队文件夹里的设计文件数 | 3 个（草稿不限） | 设计放草稿即可 |
| 单文件页数 | 3 页（插件文档明确） | 按资产类别分文件，别把 39 个图标塞进同一文件的多页 |
| Dev Mode MCP（官方） | ❌ 需付费席位 + 桌面端 | 本来就不在我们的链路上 |

结论：**你继续用免费档，走「Export SVG → docs/figma-in/ → npm run figma:check」**，一天导出 50 张也不受限。
真需要自动化时再升 Professional（120 req/min），届时把 token 给我，我把 `figma-import.mjs` 的 `--in` 换成拉取即可。

---

## 8. 三条命令

```bash
# 1) 把你的导出丢进 docs/figma-in/，预检（不写盘，只报告会改什么）
npm run figma:check

# 2) 归一化后写入目标目录（默认 assets/sprites/icons）
npm run figma:import

# 3) 跑门禁——过不了就是没过
npm test -- tests/svgDetail.test.ts tests/figmaImport.test.ts
```

退出码 `0` = 全部通过；`1` = 有 FAIL（报告会逐条写「哪张图、哪条规则、期望什么」）。

---

## 9. UI / HUD 稿（DOM 层）怎么交付

Figma 在 UI 层的价值是**规格**，不是代码。交付时请做到：

1. **Frame 写清设计基准**：当前基准 `1600 × 900`；标注用 CSS 像素，不要用设备像素；
2. **文字标最小可读尺寸**：`tests/fontReadability.test.ts` 会卡 `designPxForCssPx` 与 `minReadableCssPx`，
   移动端有可读性下限——Figma 里 10px 好看，进游戏会被判不可读；
3. **动效只引用现有 token**：`MOTION`（press 120 / exit 180 / enter 260 / page 420 ms），
   面板入场统一 500ms，DOM 幕布 `#scene-curtain` 颜色 `#071522`；
4. **面板容器沿用既有机制**：`PANEL_IDS` + `showPanel/closePanel`，不要引入第二套遮罩层；
5. **已验收的 UI 不做「顺手重设计」**：改版要有明确收益，否则只做局部微调。

可交付两种形态：Figma 链接（我给你逐帧 list 尺寸/色值/间距的表）+ 我按现有 CSS 令牌实现；
或直接导出 PNG 做视觉基准，我据此改代码。

---

## 10. 一页速查

```
Frame 尺寸 = viewBox（房间图标 80×88，UI 图标 24×24，玩家 128，Boss 192）
线宽 ∈ {1.2 … 3.4}，大画布可到 4
主轮廓在最前，线宽最大
明暗 = 实色 + fill-opacity，禁渐变/模糊/投影/图片
排线 = 一个 Group + 纯 Line，组上设 1.2
房间图标主轮廓色 = 主题 boundary 色
导出 SVG、关 Outline stroke、1x
文件名 = 目标资产名 → docs/figma-in/ → npm run figma:check
```
