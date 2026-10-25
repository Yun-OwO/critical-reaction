# B2 instanced 渲染层研究-01（2026-10-25）

> 触发：交接报告-16 的 M4 决策（战斗 120fps 需要自研 instanced 层）。
> 本文档是**研究结论**，不是实施记录；实施从这里的规格起步。
> 还原点：`v0.2.3-restorepoint-m3-batched`（deb6b65）。

## 一、Spike 结论先行（真机 Adreno 650，2026-10-25）

动态叠加 SpriteGPULayer 测边际成本（`probe_instanced.mjs`）：

| 配置 | 帧中位 | 增量 |
|---|---|---|
| 基线（6 层） | 13.6 ms | — |
| +16 层（各 100 成员） | 13.9 ms | **+0.3 ms / 16 draw** |
| 再 +1 层 5000 成员 | 13.8 ms | ≈0 |
| 再 +1 层 10000 成员 | 13.9 ms | **≈0** |

**每 draw ≈ 0.02ms；每成员 ≈ 0（静态成员不触发缓冲更新时）。**

### 这推翻了原 B2 方案的两个假设

1. ~~「段落数 ~89 → 3 次 draw call 是核心收益」~~——错。GPU 层的 draw 本身近乎免费。
   WorldLayer 六带 + FxPool 共 7 个 draw 全部成本 ≈ 0.15ms。
2. 真正的成本结构（-12 §4.2 曲线重述）：
   - **经典对象税 ≈ 0.15ms/对象**（display-list 遍历 + 渲染节点提交 + 批处理）；
   - **零渲染地板 8.2ms**（Phaser 步进 + 逻辑 + rAF，全部 willRender=false 时）。
   当前战斗 44 对象 ≈ 8.2 + 44×0.13 ≈ 13.9ms ✓ 与实测吻合。

### 修订后的 120fps 路径（三段，缺一不可）

```
目标 8.33ms = 地板压到 ≤6.5ms + 经典对象压到 ≤12 个 + GPU 层 draw ~0.3ms
```

| 段 | 内容 | 预期收益 |
|---|---|---|
| **B2-S1 ShapeGPULayer** | 自研 SDF 形状实例层（圆盘/环/矩形/线段），吃掉 Arc/Rect/Graphics 全家 | -10~15 对象 ≈ -1.5~2ms |
| **B2-S2 地板收尾** | 查清全隐藏时仍跑的 batch 0.6ms；逻辑项已证非瓶颈（§四） | ≤-0.6ms |
| **B2-S3 残余迁移** | terrain 烘焙、Text 收编、UIScene 核心进成员位 | -0.5~1ms |

合计预期：13.6 → **9.5~11ms**（p50 90–110fps）。120 锁帧受 rAF 节拍限制，
验收口径见 §四。

SpritePass「六带合一」**降级为不必要**（只省 ~0.1ms），从计划中删除。

## 二、引擎 API 勘定（全部源码级验证过）

### 2.1 绘制 API

```js
renderer.drawInstancedArrays(drawingContext, textures, program, vao, first, count, instanceCount, topology)
// → gl.drawArraysInstanced(TRIANGLE_STRIP, ...)   // WebGL2 原生，无需扩展
```
内部依次 `drawingContext.beginDraw() → program.bind() → vao.bind() → bindUnits(textures) → draw`。

### 2.2 成员缓冲布局（SubmitterSpriteGPULayer 实测）

`WebGLVertexBufferLayoutWrapper`，`instanceDivisor: 1`，13 个属性：
`inPositionX/Y`、`inRotation`、`inScaleX/Y`、`inAlpha`、`inFrame`、`inTintBlend`
（各 4 float = 基值+幅值+时长+延迟，GPU 侧动画）、四角 tint（归一化 UBYTE）、
`inOriginAndTintModeAndCreationTime`（4 float）、`inScrollFactor`（2 float）。
顶点缓冲 = 4 顶点（TRIANGLE_STRIP 四边形）。

### 2.3 着色器与 uniform 约定

- `ProgramManager(renderer, [vertexLayout, instanceLayout], indexBuffer)` +
  `setBaseShader(name, vert, frag)`；`addAddition/addFeature` 做变体。
- 自定义着色器必须遵循的 uniform：`uProjectionMatrix`(mat4) /
  `uViewMatrix`(mat3) / `uCameraScrollAndAlpha`(vec3——相机滚动+alpha 一起传，
  scrollFactor 在顶点着色器里乘) / `uResolution`。
  `renderer.setProjectionMatrixFromDrawingContext(drawingContext)` 现成可用。

### 2.4 GameObject → RenderNode 接线

SpriteGPULayer 的最小形态（照抄即可）：
- `GameObject` + `renderWebGL(renderer, src, drawingContext)` 里调
  `(customRenderNodes.Submitter || defaultRenderNodes.Submitter).run(drawingContext)`；
- 自己 `new SubmitterXxx(renderer.renderNodes, config, this)` 挂成 `submitterNode`；
- `manager.startStandAloneRender()` 包住 run（脱离批处理共享状态）。
- 成员缓冲更新按位段标记（`bufferUpdateSegments` 位图，`buffer.update(byteSize, offset)`
  只传脏段）——WorldLayer 已经用 editMember 享受到这套。

## 三、B2-S1 实施规格：ShapeGPULayer

### 3.1 目标形态

一个 GameObject、两个 draw（NORMAL + ADD），成员 = SDF 形状实例：

```glsl
// 顶点：4 顶点 quad + 实例属性（简化，无 GPU 动画）
attribute vec2 inCenter;      // 世界坐标
attribute vec4 inGeom;        // [半径或半宽, 半高/厚度, 旋转, 类型]
attribute vec4 inColor;       // RGBA（tint×alpha）
attribute vec2 inScroll;
// 片元：按类型走 SDF
// 0=填充圆盘  1=圆环(描边)  2=矩形(可空芯)  3=线段/胶囊
//   float d = sdCircle/sdRing/sdBox(uv, geom);
//   float a = 填充: smoothstep(-aa, aa, -d);  描边: smoothstep(-w-aa, -w+aa, abs(d)-w*0.5)
// AA 用 fwidth(d)，1~1.5px 边缘——ArcBatch 的硬边圆直接升级为抗锯齿圆。
```

容量 512 成员 ×2 槽（填充/描边可合一个 SDF 槽：内径参数 w=0 即填充）。

### 3.2 迁移清单（按收益排序）

| 现状 | 对象数 | 去向 |
|---|---|---|
| arcBatch 三画布（Graphics） | 3 | ShapeGPULayer（玩家卫星/敌人轨道电子） |
| 玩家接触阴影 ×3（MULTIPLY Arc） | 3 | ShapeGPULayer **需第三个 draw 槽（MULTIPLY）** |
| 近战预警圈/蓄力标记（瞬态 Arc） | 0–4 | ShapeGPULayer |
| 撤离点椭圆+矩形、光圈、警示圈 | ~4 | ShapeGPULayer |
| gear 拾取 pop、炸弹、烟雾 | 瞬态 | ShapeGPULayer |
| ambient/roomTint 全屏矩形 | 2 | 可留（各 1 quad，0.06ms）或成员位拉伸 |

预期：GameScene 26 → ~13 对象；配合 UIScene 侧（电子核心 7 → 成员位）总 ~26。

### 3.3 风险与注意

1. **MULTIPLY 槽**：阴影是 MULTIPLY 混合——第三个 draw 槽，或把阴影烘进 AO 合成层
   （OcclusionComposer 已经是乘性暗化，语义更对）——推荐后者，省一个槽。
2. **描边宽度语义**：Arc 的 lineWidth 是像素宽，SDF 环用 `w×fwidth` 对齐。
3. **不能迁移的**：带 Glow 滤镜的（玩家/精英/Boss）、TileSprite 网格、Text。
4. **回滚**：ShapeGPULayer 独立文件 + 迁移点各自小提交，出问题逐点退回。

## 四、B2-S2：8.2ms 地板拆账（已测，2026-10-25，12 敌 + 全渲染关）

`probe_floor.mjs`：12 只怪真实 AI 负载、全部 willRender=false，帧中位 8.2ms
（与曲线的零对象地板吻合），10s CPU profile：

```
idle 27.0% | (program) 19.7% | batch 9.8% | update 6.2% | run 5.9% | render 3.4%
| n 2.7% | bufferSubData 1.5% | GC 1.4% | step 1.4% | 其余长尾（addMember/
updateOrbitVisual/splat/emit 等各 <1%）
```

### 关键结论：地板是 vsync 节拍，不是算力

**idle 27%**——关掉渲染后主线程每帧有 27% 时间在等下一个 vsync。CPU 实际
工作量 ≈ 6ms/帧，8.2ms 中位就是 WebView rAF 的 120Hz 节拍（8.33ms）本身。
推论：

1. 「零渲染 = 122fps」的上限是节拍给的，不是省出来的；
2. **锁定 120 的真实条件 = 每帧总工作量 < 8.33ms**（赶上每个 vsync），
   而不是「渲染零成本」——即使渲染全免，rAF 抖动（地板 p90 10.4ms）也在；
3. 合理验收口径修正为：**p50 ≤ 8.33、p90 ≤ 10.4、>95% 帧 ≤ 16.7ms**
   （日常观感 100–120fps，永不低于 60）。对用户口径：120 目标以
   「p50 达标 + 无 60 以下掉帧」为达成线。

### 地板里的可疑项（B2-S2/S3 的具体活）

- **batch 9.8%（≈0.6ms）在全隐藏时仍在跑**——相机 clear/收尾或某个漏网
  提交（候选：ui-hud-cache 的 DynamicTexture flush、相机背景 quad），
  值得查清；
- (program) 19.7%（≈1.6ms）：GL/驱动常驻，WebView 环境基本动不了；
- update 6.2% + step 1.4%：Phaser 步进机器 + 场景 update 链 ≈ 0.6ms，
  健康；
- 逻辑项（addMember/updateOrbitVisual/splat）各 <0.1ms——**逻辑侧不是
  瓶颈**，B2-S3 的逻辑瘦身预期收益从 -1.5~2ms 下调到 -0.5ms 以下。

## 五、里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| B2-0 | 地板拆账（本文档 §四） | 地板构成有数字 |
| B2-1 | ShapeGPULayer 骨架（2 draw，disc/ring）真机点亮 | 视觉与 ArcBatch 1:1 |
| B2-2 | arcBatch + 阴影 + 预警圈迁移 | 对象 26→~15，帧中位 ≤12ms |
| B2-3 | 逻辑分帧/瘦身（按 B2-0 结论） | 地板 ≤6.5ms |
| B2-4 | UIScene 核心组件成员化 + 残余 | 总对象 ≤15，帧中位 ≤9ms |
| B2-5 | 冲刺 120：p90 ≤8.33ms 达成率 ≥95% | 真机长测（3 分钟战斗） |

## 六、本次新增探针

`probe_instanced.mjs`（GPU 层边际成本阶梯——B2 收益外推的基准工具）。
