/**
 * Phaser 文本字体栈。
 *
 * ## 内置字体已按用户要求移除（2026-10-16）
 *
 * 此前这里会注入 `@font-face`（Noto Sans SC / ZCOOL 庆科黄油体子集，共约 860KB），
 * 以满足规格 R21「不用系统 monospace 决定关键 UI 样式」。用户看过效果后要求
 * 「取消内置字体，回退到原来的默认字体和字号」，因此：
 *
 * - 不再加载任何 woff2 子集，`assets/fonts/*.woff2` 已删除，构建产物也不再包含；
 * - 不再有「等字体加载完再建文本」的启动等待（`loadBundledFonts` 一并移除）——
 *   字体随时可用，这个 Promise 只会拖慢进大厅；
 * - 族名回到项目一直以来的 `monospace`（index.html 的 `--cr-font-body/--cr-font-display`
 *   同步回到 `monospace`）。
 *
 * 代价要写清楚：`monospace` 是 CSS 泛型族名，会落到用户系统里任意一个等宽字体，
 * 跨设备字形/字宽不一致（R21 关注的正是这一点）。这是**已知并被接受的取舍**，
 * 由用户决定，不由实现方自行取舍。
 *
 * ## fontFamily 只能放族名
 *
 * 把 `font-size` / `font-weight` 之类的 font 简写塞进 fontFamily 会拼出
 * `48px 400 20px "CRBody"` 这种非法值，Canvas 静默拒绝后整段退回 10px sans-serif
 * （真机曾表现为「所有文字都一样小」）。字号与字重必须走 Phaser 的
 * `fontSize` / `fontStyle`。
 */

/** Phaser 文本字体栈：系统默认等宽族（用户要求回退到的原始设定）。 */
export const FONT_STACK = 'monospace';

/**
 * 关键数字用的栈。
 *
 * Canvas 字体简写里没有 `font-variant-numeric`，Phaser 的 TextStyle 也不暴露
 * `font-feature-settings`，所以 tabular-nums 只能留在 CSS 侧（DOM HUD）；
 * 这里与正文同栈，避免两边族名不一致导致度量不同。
 */
export const FONT_STACK_NUMERIC = FONT_STACK;