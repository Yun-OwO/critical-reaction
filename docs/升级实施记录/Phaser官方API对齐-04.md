# Phaser 官方 API 对齐 04

状态：implemented-verified（技术回归通过；真机观感仍待用户验收）。基线 8abf624，提交 `c719785`。

触发：用户提示「参加项目/phaser-4.2.1 下有针对 Phaser 的文档、skill、示例等，请善加利用」。
该目录实际路径为 `/home/yun/Documents/参考项目/phaser-4.2.1`，版本与项目一致（node_modules 也是 4.2.1）。

## 本批读了什么

- `skills/scale-and-responsive/SKILL.md` —— ScaleManager 三个 Size（gameSize / baseSize / displaySize）、
  `displayScale` 的定义、RESIZE 事件签名 `(gameSize, baseSize, displaySize, prevW, prevH)`、
  「resize() 只用于 NONE，FIT 要用 setGameSize()」（本项目已符合）。
- `skills/text-and-bitmaptext/SKILL.md` —— Text/TextStyle 全部字段（resolution、wordWrap、fixedWidth…）、
  Text 每次 setText 都重画 canvas、BitmapText 更快。
- `skills/filters-and-postfx/SKILL.md` + `examples-master/public/src/filters/parallel filters/bloom with parallel filters.js`
  —— v4 没有独立 Bloom 滤镜，用 `camera.filters.internal.addParallelFilters()`（threshold → blur → ADD blend）
  或 `Phaser.Actions.AddEffectBloom()`。本项目已在用后者，无需迁移。
- `skills/v3-to-v4-migration/SKILL.md` —— v3 已移除 API 清单。
- `src/scale/ScaleManager.js` 源码 —— 确认 `refresh()` 无条件 emit RESIZE、`displaySize` 在 emit 前已更新。

## 据此改了什么

1. **per（1 设计单位对应多少 CSS px）改用官方 `displaySize`**
   新增 `uiScale.displayCssPerUnit(scale)` = `scale.displaySize.width / scale.width`。
   UIScene / LobbyScene / GameScene / ElectronCoreWidget 的字号换算全部走它。

   为什么不用 `canvas.getBoundingClientRect()`：每次调用强制同步布局，而字号换算在热路径上；
   且 create() 早期画布 CSS 尺寸可能尚未落定（读到 0），换算会退化成 1:1、字号凭空翻倍。
   真机实测两者数值完全相等（320×568 竖屏：displaySize 266.25 / 内部分辨率 900 = 0.29583，
   与 rect 宽算出的 per 一致），所以这是「同值、更稳」，不是行为变更。

2. **重建条件从「内部分辨率变了」扩展为「内部分辨率或 per 变了」**
   Phaser 4 的 `refresh()` 无论 gameSize 是否变化都会 emit RESIZE，第三个参数就是最新 displaySize，
   所以不必再在 `update()` 里每帧轮询 canvas 尺寸（已删除该逻辑）。
   真实背景：640×360 / 1280×720 / 1366×768 都映射到 1920×1080，per 分别是 0.333 / 0.667 / 0.711，
   字号却是按各自 create 时刻的 per 固化的。实测大厅站点标签：
   640×360 建 → 1366×768 看会变成 34 CSS px（过大），1024×768 看只有 9.5（过小）；
   修完四个视口稳定 16 CSS px。

3. **ElectronCoreWidget 的字号校正逻辑此前从未执行**
   构造函数第 5 参 `fontScale` 没有存成字段，`refresh()` 里 `if (this.fontScale)` 恒假。
   核内数字在 320×568 上只有 13.9 CSS px。现已存字段并用 `displayCssPerUnit` 重算（目标 14 CSS px）。

4. **HUD 祝福芯片把资源键当文字渲染（还原旧 UIScene 时重新引入的缺陷）**
   `this.add.text(cx, cy, b.icon, …)` 会把 `passive` / `schoolH` 直接画出来——正是 6d7e158 修过的问题。
   由 `tools/boon-ui-regression.mjs` 抓到（`hudIconKeys: []`），改为 `iconTextureKey(resolveIconName(b.icon))` 贴图。

5. **触控按钮标签字号 5–7 CSS px**
   原式 `Math.floor(radius * 0.6)` 是设计单位，会被 FIT 缩放吃掉：320×568 实测「攻/»/R/E/Q/☰」
   全部只有 5 CSS px。改为按目标 CSS 像素反推（11–16 区间），按钮半径不变。

## 顺带的排查结论（不改代码）

- **v3 遗留 API 扫描为 0**：`preFX/postFX`、`setPipeline(`、`BitmapMask`、`Geom.Point`、`Math.PI2`、
  `tintFill/setTintFill`、`TextureManager.generate`、`Mesh/Plane/Camera3D` 全部无命中。
- **Text resolution**：Phaser 4 里 `resolution` 默认 0→1，且 `width/height` 始终是设计单位
  （提高 resolution 只加栅格清晰度、不动布局）。本项目手机端 per×dpr 多数 ≤1（0.296×2.75=0.81），
  844×390 为 1.21，收益很小而每帧 setText 的栅格成本 ×4，**本批不动**；若日后真机反馈字发糊再评估。
- **T05 双尺度 Bloom 的官方做法**已确认（`addParallelFilters()` 多条链 + ADD blend），
  等确认要做再动，属可见画面变更。

## 验证

- `npm run typecheck` 0；`npm test` 868 全过（新增 `displayCssPerUnit` 3 例、
  「字号换算不用 getBoundingClientRect」1 例）；`npm run build` 成功。
- `node tools/ui-readability-regression.mjs`：10 视口 + 极限读数 + 教程横幅 + Canvas 真实接受 CRBody，
  新增「全场景文本 ≥11 CSS px」断言后仍全绿。
- `tools/render-regression.mjs`、`tools/boon-ui-regression.mjs`、`tools/panel-text-regression.mjs` 全绿。
- 大厅视口切换实测（640×360 → 1366×768 → 1024×768 → 320×568）：站点标签恒定 16 CSS px，无 page error。