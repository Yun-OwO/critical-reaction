# SSR 可用方案调研（2026-10-15）

> 背景：T06 因几何约定问题 blocked，用户建议先查现有生态是否有可复用实现。
> 结论：**没有可直接用于 Phaser 的 SSR 插件**，但生态调研揭示了真正的技术前提。

## 1. 调研结果：没有 Phaser 可用的 SSR 插件

搜索到的全部 SSR 实现都绑定 **3D 引擎**：

| 方案 | 形态 | 可用于本作 |
|---|---|---|
| `screen-space-reflections` (three.js, npm) | EffectComposer 特效 | ❌ 依赖 three 场景图/相机/G-buffer |
| `SSReflectionPlugin` (threepipe) | three.js 插件 | ❌ 同上 |
| Godot 内置 SSR | 引擎内建 | ❌ |
| Unity URP / Flax / Orillusion / SimVX | 引擎内建 | ❌ |
| **SSWaterReflection2D** | Unity 商业资产 | ❌ Unity 专用，且为付费资产 |

**没有任何一个面向 2D Web 游戏（Phaser/PixiJS）的 SSR 库。**

## 2. 关键发现：所有 SSR 的共同前提是「逐像素深度缓冲」

所有上述实现的算法骨架完全一致：

1. 渲染 **G-buffer**：颜色 + **深度** + 法线 + 粗糙度
2. 对每个反射面像素，`ray_dir = reflect(view_dir, normal)`
3. 沿 `ray_dir` 在**深度缓冲**上步进，比较采样深度与射线深度
4. 命中则取该像素颜色，按粗糙度/置信度混合

Godot 的 `screen_space_reflection.glsl` 里甚至显式支持正交相机
（`params.orthogonal`）——说明连「正交投影」这个前提我们都是满足的。

**唯一缺的��深度缓冲。**

## 3. 为什么这解释了 T06 的失败

我在 `SurfaceBuffer` 里用 CPU 侧网格**模拟**深度缓冲。失败不是代码写错，
而是：

- CPU 模拟必须自己推导「世界坐标 → 深度」的约定；
- T01 的 `forward` 零空间方向选得与俯视直觉相反（`forward.y = +0.811`）；
- 于是抬高面 `vd` 变大、被 `write()` 的「保留较小 vd」规则整体剔除；
- **深度模型从源头就是反的**，射线方向怎么调都命中不到。

3D 引擎没有这个问题，因为深度缓冲由 **GPU 深度测试**产生，
不依赖任何人手选方向约定。

## 4. Phaser 4 的扩展能力（已核实）

| 能力 | 位置 | 可用性 |
|---|---|---|
| 预制滤镜 | `Phaser.Filters.*`（Barrel/Blur/Glow/Displacement/**NormalTools**…） | ✅ 公共 API |
| 渲染节点工厂 | `Phaser.RenderNodes`（dist:191391，公共命名空间） | ✅ 公共 API |
| 着色器工厂 | `Phaser.ShaderProgramFactory.createShaderProgram()`（dist:191392） | ✅ 公共 API |
| 自定义渲染节点 | `initRenderNodes(defaultNodes)` / `customRenderNodes` 钩子 | ✅ 设计上的扩展点 |
| **G-buffer 写入** | `RenderNodes.TexturerImage` + `SubmitterSpriteGPULayer` | ✅ 可组合出深度预通道 |
| `Phaser.Filters.Sampler` | `filters/Sampler.js` | ⚠️ **是 CPU 回读**（`readPixels` + 回调），**不可**用作逐帧 GPU 通道，移动端会拖垮帧率 |
| WebGPU 后端 | `renderer/` 下仅 `webgl` + `canvas` | ❌ Phaser 4 **没有** WebGPU 后端 |

### 修正一处此前的说法

我先前口头说「filters + ShaderProgramFactory 可注入自定义 GLSL」——方向正确，
但不够准确：**`Phaser.Filters.Sampler` 不是着色器扩展点，而是 CPU 回读**。
真正能做逐帧 GPU 通道的是 `RenderNodes` + `ShaderProgramFactory` 的组合，
且 `BaseFilterShader` 虽可用于继承，但它**未导出到公共命名空间**，
属于内部实现，升级 Phaser 时有断裂风险。

**结论**：路径 A 技术上可行，但依赖相当底层的 API，
应当**分步验证**而不是一次写完：先证明「自定义片元着色器能在移动端跑起来」，
再做深度预通道，最后做 SSR 求交。每一步都用 `tools/browser-smoke.mjs` 实测。

最后一行值得注意：用户提到「WebGPU 生态大概率存在」——
生态里 WebGPU SSR 的实现（如 Orillusion）确实存在且成熟，
但 **Phaser 4 本身尚未提供 WebGPU 渲染后端**，
所以那些实现对本项目不可直接利用。

## 5. 结论与建议路径

**不建议**：继续找插件（不存在）或引入 three.js（等于换引擎，
规格明确禁止）。

**可行的两条路**：

### A. 在 Phaser 里自建深度 + SSR 着色器（推荐）
用 `ShaderProgramFactory` 写两个自定义滤镜：
1. **深度预通道**：把可反射表面渲到一张 RenderTexture，
   片元里按**游戏自己的投影**算出深度写入；
2. **SSR 合成**：在该纹理上做射线步进，取命中颜色。

优势：走 GPU，不受 CPU 模拟的约定歧义影响；
Godot 那套正交 SSR 参数（steps/thickness/edge fade）可直接照搬。

代价：需要真正写 GLSL，且要验证 WebGL2 下 RenderTexture 的可行性。
这是本项目**第一次**需要自定义着色器，风险中等但路径清晰。

### B. 先修 T01 的 forward 符号，继续用 CPU 侧缓冲
成本低（改一处 + 重跑 40 条断言），但：
- 只是让 CPU 模拟「自洽」，不是真正的深度缓冲；
- 会继续为「约定方向」付维护成本；
- 与 3D 引擎的做法差距仍在。

**我的建议：走 A**。理由是它绕开了本次 blocked 的根因
（CPU 重建深度时的方向约定歧义），而不是在歧义上继续打补丁；
且做完之后 AO 材质响应、2.5D 层次也能共用同一套深度来源。

## 6. 未验证项（需实机）

- Phaser 4 的 `ShaderProgramFactory` 自定义片元着色器在移动端 WebView 的兼容性
- RenderTexture 做 G-buffer 在 Adreno 650 上的实际带宽与帧成本
- 以上均**未实测**，不得当作已通过