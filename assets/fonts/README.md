# 内置字体（T12 / 规格 R21、G2）

## 为什么有这套字体

规格 R21 明确要求「内置字体/图标/必要资源，跨设备一致」，
并把「系统 monospace / Emoji 决定关键 UI 样式」列为**不合格**。

本项目此前全项目使用 `fontFamily: 'monospace'`（Phaser 55 处、
`index.html` 40 处）。`monospace` 是 CSS **泛型族名**——它会落到用户系统里
任意一个等宽字体上：Windows 是 Consolas/Cascadia，macOS 是 Menlo，
Android 是 Roboto Mono/Droid Sans Mono。不同设备的字宽、字重、行高都不同，
于是同一个界面在不同机器上排版不一致，这正是 R21 要消除的。

## 字体选择（含一次显式资源变更记录）

| 字体 | 用途 | 说明 |
|---|---|---|
| **Noto Sans SC** 400/600 | 正文、数值、全部 UI | 规格首轮固定的本地可分发版本（OFL-1.1） |
| **ZCOOL QingKe HuangYou** 400 | 标题 / 房间横幅等展示文本 | **显式资源变更**：应用户要求引入的艺术字体 |

规格原文要求「字体首轮固定本地 Noto Sans SC……使用思源黑体代替必须在 T12
记为显式资源变更并重新核对字形/布局；不留二选一让实现模型随意选」。

本次的处理：
- **正文/数值严格用 Noto Sans SC**，未偏离规格；
- 艺术字体**只用于标题类展示文本**，不参与任何数值与操作信息的呈现，
  因此不影响可读性与布局稳定性；
- 该变更已在此处登记（= 规格要求的「记为显式资源变更」）。

**待你确认**：如果「标题也必须用 Noto Sans SC」，删掉
`zcool-qingke-huangyou-*` 与 `@font-face` 对应条目即可，其余不受影响。

## 字重与数字

- 规格要求 400/600 两字重，Noto Sans SC 两个字重都已子集化。
- ZCOOL 只有 400 单字重，因此**不使用粗体模拟**——`fontStyle: 'bold'`
  会触发合成加粗，与几何风格的细笔画冲突。标题需要强调时用字号/字距/发光，
  不用 `bold`。
- 关键数字开启 `font-variant-numeric: tabular-nums`：
  血量、温度、券数、负重百分比每帧都在变，非等宽数字会左右抖动。

## 子集化

完整 Noto Sans SC 是 10MB 级，移动端 WebView 无法接受。

`tools/build-fonts.mjs` 从**源码里扫出实际用到的字符**（约 1773 个：
CJK + 常用标点 + 箭头/几何/希腊字母），各自子集化成小 woff2：

| 产物 | 体积 |
|---|---|
| noto-sans-sc-cjk-400 | 228KB |
| noto-sans-sc-cjk-600 | 232KB |
| noto-sans-sc-latin-400 / 600 | 各 8.4KB |
| zcool-qingke-huangyou-cjk-400 | 376KB |
| zcool-qingke-huangyou-latin-400 | 9.3KB |

**字符集由脚本扫描生成，不手工维护**——手写清单必然漏字，
而漏字在中文界面上表现为「某个字变成豆腐块」，且很容易在验收里被忽略。

拉丁与 CJK 分成两个文件，并在 `@font-face` 里用 `unicode-range` 声明，
浏览器只下载真正用到的那一片。

重新生成：`node tools/build-fonts.mjs`

## 来源、许可证与校验

- 来源：npm `@fontsource/noto-sans-sc`、`@fontsource/zcool-qingke-huangyou`
- 许可证：均为 **SIL Open Font License 1.1**，副本见
  `noto-sans-sc-LICENSE.txt` / `zcool-qingke-huangyou-LICENSE.txt`
- 每个产物的 sha256（前 16 位）记录在 `manifest.json`，便于复现核对

## 已知边界（重要）

**几何符号图标不在字体子集里。** 实测以下字符在两个字体的子集中均**缺失**：

```
⚗ ▤ ◈ ⚙ ◇ ◆ ⬡ ○ △ ● ▲ ✦ →
```

它们属于装饰性符号区，多数中文字体不收录。若用字符当图标，
浏览器会回退到系统字体渲染 → 跨设备不一致 → 违反 R21。

因此规格要求的「关键图标全用本地几何 SVG」不是可选项，已按 SVG 实现，
见 `assets/icons/`。

## 加载时机

规格 MUST：「FontFaceSet 加载完成后创建相应 Canvas 文本」。
`BootScene` 先 `await loadBundledFonts()` 再进入大厅，
否则 Phaser 会用回退字体量好文本宽度，换字体后不重排（字距跳变）。

字体加载失败**不阻断游戏**（宁可回退系统字体也不能卡在启动画面），
但结果记录在 `BootScene.fontLoadReport`，供验收查看——
规格把「中文加载失败」列为验收失败项。