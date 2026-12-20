/**
 * 样式的唯一入口（按编号顺序 import，级联顺序 = 设计系统的覆盖顺序）。
 *
 * `src/main.ts` 与 `src/ui/preview/main.ts` 都从这里取样式：
 * 这样「游戏里看到的」和「预览页里调出来的」永远是同一份文件，
 * 不会出现「预览页调好了、游戏里没变」这种最气人的情况。
 *
 * 手动美化建议：
 *  - 改令牌（颜色/间距/圆角）→ `00-tokens-base.css`
 *  - 改面板/按钮/行/芯片 → `50-design-system.css`
 *  - 改局内遮罩（状态/战报/事件/三选一）→ `70-overlays.css`
 *  - 改术语提示 → `75-keyword-tooltip.css`
 * 保存后 Vite 会热更新样式；配合 `npm run ui:preview` 的预览页可以一屏看全部表面。
 */
import './00-tokens-base.css';
import './10-battle-surfaces.css';
import './20-cards-panels.css';
import './30-dye-workbench.css';
import './40-lobby-art.css';
import './50-design-system.css';
import './60-panels-p1.css';
import './70-overlays.css';
import './75-keyword-tooltip.css';
import './85-local-scroll.css';
