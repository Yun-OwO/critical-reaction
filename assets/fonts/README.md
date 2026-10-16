# 字体资源：内置子集已移除（2026-10-16）

## 结论

本目录曾包含两套 woff2 子集（约 860KB）：

| 原字体 | 用途 |
|---|---|
| Noto Sans SC 400/600 | 正文、数值、全部 UI |
| ZCOOL QingKe HuangYou 400 | 标题 / 房间横幅 |

**用户看过效果后要求「取消内置字体，回退到原来的默认字体和字号」**，
因此两个子集、LICENSE 副本、`manifest.json` 已从仓库删除，
构建产物 `dist/assets/fonts/` 不再产生任何字体文件。

- Phaser 侧：`src/game/visual/fontStack.ts` 的 `FONT_STACK = 'monospace'`
- DOM 侧：`index.html` 的 `--cr-font-body` / `--cr-font-display` 均为 `monospace`
- 启动流程：不再注入 `@font-face`，也不再「等字体加载完再建文本」
  （系统字体随时可用，那个 Promise 只会拖慢进大厅）
- 已删除：`src/game/visual/FontLoader.ts`、`tests/bundledFonts.test.ts`、
  `tools/boot-font-regression.mjs`（后者测的是已不存在的字体加载竞态）

## 代价（已知并被接受）

规格 R21「内置字体跨设备一致」把「系统 monospace 决定关键 UI 样式」列为不合格，
而 `monospace` 是 CSS **泛型族名**，会落到用户系统里任意一个等宽字体：
Windows 是 Consolas / Cascadia，macOS 是 Menlo，Android 是 Roboto Mono。
字宽、字重、行高随设备变化，同一界面跨机器排版不一致。

这是**用户明确要求的取舍**，不是遗漏；若之后要恢复，
资源仍在 fontsource 上可重新子集化，历史见 `git show 4271574`。

## 字号

字号回到 T12 之前的原设计值（对照 `git show 4271574^:src/game/scenes/UIScene.ts`）：
血量 15 / 电子数 16 / 模式 14 / 催化券 13 / 温度读数 14 / 状态行 12 /
温度大字 22 / 横幅 20 / 右下读数 14 / 开发浮层 12；大厅 prompt 20、站点标签 18。

但**字号通道没有退回** `字号 × 补偿乘数`：那套算法算出来的是设计单位字号，
还要再乘 FIT 缩放（真机实测血量只剩 11.7 CSS px，即「字体太小」的根因）。
现在统一按「目标 CSS 像素 → 设计单位」反推，于是：
桌面 `per=1` 时与原实现逐像素一致，手机上则不再被缩放吃掉。