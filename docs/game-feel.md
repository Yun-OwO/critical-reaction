# 手感与表现事件规格（局部记录）

## 武器命中打击反馈增强（WeaponHitFx）

范围：仅武器命中的**视觉表现层**。伤害、电子增减、击退（`pushX/pushY` / tween）、顿帧（`confirmStrike` / `applyFeedback`）、屏震、受击变形、音效与触感均维持原路径不变；武器本体外形与地图不在本项范围内。

统一入口：`fxKit.weaponHit`（`src/game/fx/kit/WeaponHitFx.ts`），数值唯一真源为 `P.fx.weaponHit`（`src/config/params.ts`），纯配方函数在 `src/game/fx/kit/specs.ts`（`slashHitSpec` / `bulletHitSpec` / `beamHitSpec` / `beamContactPoint`）。

| 事件 | 触发点（GameScene） | 坐标空间与锚点 | 表现层组合 | 时长 / 生命周期与清理 | 重复与降级策略 |
| --- | --- | --- | --- | --- | --- |
| 近战普攻命中 `slash(..., heavy=false)` | `meleeAttack` → `impactHitAt` | 世界坐标，敌人中心 `(view.x, view.y)`；`angle` 为挥砍朝向 | 原切割亮线（白芯+模式色光晕）+ 垂直刀线十字亮线 + 白热核（直径 96px）+ 14 根定向光丝火花扇（半张角 0.62 rad，初速 440–760 px/s，`drag=2.6`，长轴严格对齐速度）+ 冲击环（半径 14→78px） | 切线 0.15s、亮核 0.1s、十字线 0.14s、冲击环 0.2s、光丝 0.18–0.26s；全部进共享 `FxPool` 槽位池并复用 `fx.opts()`（零分配、无显示对象插拔/tween），寿命到自动回收 | 非 `rich` 档（低配/高负载）光丝颗数自动减半，池满 FIFO 逐出；随机走注入的种子化 `FxRng.real/chance`，不读 `Math.random` |
| 近战重击命中 `slash(..., heavy=true)` | `spinSlash` 每次斩击命中敌人/Boss | 同上，`angle` 为该斩朝向 | 普攻全部层 + 两笔对称偏角（±0.58 rad）交叉斜刃；光丝速度与尺寸、冲击环、亮核、亮线 ×`heavyScale=1.28`，火花颗数 ×1.2（17 根） | 同上 | 旋斩多段各自触发局部命中粒子，顿帧仍只在首次命中由 `confirmStrike` 给一次 |
| 弹体命中 `bullet` | `updateProjectiles` 命中普通敌人或 Boss（`return false` 前） | 世界坐标，弹体接触点 `(view.x, view.y)`；`angle = atan2(vy, vx)` | 白热核（72px）+ 沿弹道/垂直弹道十字星芒 + 11 根跳弹光丝扇（半张角 0.78 rad，480–860 px/s）+ 冲击环（8→58px） | 亮核 0.09s、十字线 0.13s、环 0.17s、光丝 0.15–0.23s；`FxPool` 自回收 | 主弹强度 `primaryIntensity=1`；多重副弹 `secondaryIntensity=0.68`；配方钳制 `[0.4, 1.4]` 防异常放大 |
| 激光灼伤 `beam` | `laserAttack` 的 `isDamageTick`（每段激光 5–9 次） | 世界坐标，`beamContactPoint` 投影到光束轴上的表面接触点（非敌人中心） | 7 根小束光丝（320–560 px/s）+ 小型白热核（58px）+ 细冲击环（8→38px） | 亮核 0.11s、环 0.15s、光丝 0.12–0.2s；`FxPool` 自回收 | 只在伤害 tick 触发，非伤害 tick 不发粒子，避免持续贴住时糊屏 |

时钟与暂停：粒子推进挂在 `GameScene.update` 早退之前的 `this.fx.update(delta)`（表现时钟），命中定格冻结 sim 时命中火花/环仍在绽放；场景暂停/睡眠时不推进。命中反馈全部绑定表现寿命（≤0.26s），换房/重开由 `FxPool` 全局上限与场景销毁兜底，无跨房间残留。

实现备注：初版曾用 `FxPool.sparkCone/burst`，但 `FxPool` 内 `speed×size` 复合倍率与 0.08 尾缩导致光丝在 60ms 时位移仅 ~25px、宽不足 4px（截图实证偏弱），故改为组件内 `sparkFan` 直接发射 `FX_TEX.spark` 光丝，参数单位全部改为显式 px/s 与像素缩放。

验收：`tests/weaponHitFx.test.ts`（11 例：纯配方、速度方向与光丝朝向一致性、种子随机可复现与低配减半、真实 `FxPool` 生命周期回收、GameScene 接线行为）+ 浏览器运行期验证（普攻/重击/弹体/激光同时触发入池峰值 67 颗、推进 1s 后 `activeCount=0`、0 控制台报错；截图 `docs/验证截图/weapon-hit-vfx-t60.png` 与 `-t120.png`）。人工观感与真机手感仍由用户验收。
