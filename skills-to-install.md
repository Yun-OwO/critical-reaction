# 项目 skill 安装清单（2026-11-30 执行结果）

安装位置：`.agents/skills/`（项目级，非全局）；`skills-lock.json` 已同步上游来源与哈希。
执行命令：`node node_modules/skills/bin/cli.mjs add <local-clone> --skill <name> -y`
（直接 `add <github-repo>` 在本机不可用，原因见文末「环境限制」）

| 名称 | 分类 | 对 2.5D 肉鸽搜打撤的作用 | 获取/安装 | 状态 |
|------|------|------------------------|-----------|------|
| scenario-game-assets | 2D美术-批量出图 | 角色/敌人/道具/tileset/透明底批量生产 | `scenario-labs/skills` | ✅ 已装（Scenario MCP，需配 MCP 与额度） |
| scenario-sprite-animation | 2D美术-序列帧 | 行走/待机/攻击/VFX帧序列与切片 | `scenario-labs/skills` | ✅ 已装 |
| scenario-textures | 2D美术-材质 | 无缝地面/墙面/金属/血污 | `scenario-labs/skills` | ✅ 已装 |
| scenario-consistency | 2D美术-风格统一 | 同一角色跨批次保持画风一致 | `scenario-labs/skills` | ✅ 已装 |
| scenario-quality-gate | 美术-验收质检 | 出图打分、brief比对、废图剔除 | `scenario-labs/skills` | ✅ 已装 |
| sprite-sheet | 2D美术-图集 | walk/attack/idle/death网格帧+Phaser配置 | `SummerEngine/summer` → `library/skills/sprite-sheet` | ✅ 已装 |
| pixel-art-sprites | 2D美术-像素 | 限色精灵、调色板、像素2.5D | 该仓库无此名 → 用 `SummerEngine/summer` 的 **`pixel-art`** | ⚠ 替代（`pixel-art` 已装） |
| character-portrait | 2D美术-立绘 | 干员/遗物持有者立绘与头像 | `SummerEngine/summer` | ✅ 已装 |
| tileable-texture | 2D美术-地形 | 墙/地/天花板无缝材质 | `SummerEngine/summer` | ✅ 已装（此前已在库） |
| sprite-animator | 2D美术-动画 | 出 walk/run/jump/attack 再拼 sheet | `toymoil/skills` | ❌ 仓库 404 → 用 **`character-animation-wiring`** 替代 |
| vfx-prompt | 特效-提示词 | 预警圈/命中/冲击/flipbook | `toymoil/compile-prompt-vfx` | ❌ 仓库 404 → 无等价物（VFX 生成走 `scenario-sprite-animation`） |
| icon-ui-prompt | UI-图标 | 技能图标/遗物/HUD/卡牌框 | `toymoil/compile-prompt-icon-ui` | ❌ 仓库 404 → 用 **`ui-graphics`** 替代 |
| material-prompt | 材质-提示词 | 可平铺、像素化不破缝 | `toymoil/compile-prompt-material` | ❌ 仓库 404 → 由 `scenario-textures` 覆盖 |
| asset-lineage-planner | 美术-资产管理 | 杂兵→精英→Boss→掉落继承 | `toymoil/skills` | ❌ 仓库 404 → 用 **`art-direction`** + `asset-strategy` 覆盖 |
| asset-style-kit-router | 美术-风格路由 | Hades写实 vs 方舟扁平比例控制 | `toymoil/skills` | ❌ 仓库 404 → 用 **`art-direction`** 替代 |
| score-readability-from-game-camera | 美术-可读性 | 按2.5D镜头评远处小怪清晰度 | `toymoil/skills` | ❌ 仓库 404 → 无等价物（用 `scenario-quality-gate` 人工验） |
| sprite-asset-pipeline | 工程-美术管线 | raw→aseprite→pack→Phaser加载→压缩 | `code-brain/skills` | ❌ 仓库 404 → 用 **`create-asset-sheet`** 替代 |
| asset-strategy | 工程-需求路由 | 2D/3D/音频/VFX分诊派发 | `SummerEngine/summer` | ✅ 已装 |
| act-combat-design | 战斗设计 | Hades式Boss招式/打击感基线（中文） | `koisama0411/act-combat-design` | ✅ 已装（此前已在库） |
| combat-feel | 战斗手感 | startup/active/recovery/hitstop帧数据 | `omer-metin/combat-design` | ❌ 仓库 404 → 由 `act-combat-design`+`game-feel`+`game-juice` 覆盖 |
| roguelike-run | 肉鸽系统 | 种子/RNG/房间/掉落/难度/搜打撤 | 自建 | ⬜ 未做（该项目逻辑已在 `src/game/data`） |
| rogue-build | 构筑经济 | 遗物hook/synergy/能量/删除卡 | 自建 | ⬜ 未做，同上 |
| roster-nodes | 干员/节点 | 招募成本/进阶/节点事件/难度选项 | 自建 | ⬜ 未做 |
| phaser4-arch | 工程架构 | Phaser4场景/物理/试跑/性能复查 | 摘 yakoub-ai/phaser4-gamedev | ✅ 已装（`phaser-architect`/`phaser-playtest` 等） |

**本次结果**：清单 24 行 → 已装 13 个新 skill（项目内共 54 个）+ 6 个此类前已在库；5 行用替代物；6 行仓库 404 无等价物（已注明覆盖来源）。

## 环境限制（下次重装会再撞上）

1. **`raw.githubusercontent.com` 与各 CDN（jsdelivr/statically/gitcdn）在本机被重置**，只有 `api.github.com` 通；
   而 `skills add <github-repo>` 走的是整仓 clone，遇到大仓（scenario-labs 2828 文件、SummerEngine 2824 文件）会
   `unexpected disconnect` 或超时（实测 300s 未完成 → 报 "No skills found"）。
2. **可用绕法**（本次采用）：
   ```bash
   git -c http.version=HTTP/1.1 clone --depth 1 --filter=blob:none --sparse -q <repo> /tmp/x
   cd /tmp/x && git sparse-checkout set <只勾选需要的 skill 目录>
   node node_modules/skills/bin/cli.mjs add /tmp/x --skill <name> -y   # 本地路径安装，能写 lock
   ```
   装完把 `skills-lock.json` 里的 `source` 从本地路径改回上游仓库 + `skillPath`（哈希不用动，内容一致）。
3. `npx skills add` 首次会连 GitHub 拿 catalog，慢但不阻塞；`--list` 可用。
