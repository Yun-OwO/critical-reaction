/**
 * 把 index.html 里的 `var(--cr-*)` 展开成具体值，供测试断言使用。
 *
 * ## 为什么需要
 *
 * 2026-12-08 的数值归一化把颜色/圆角/时长/层级都换成了令牌引用
 * （`z-index: var(--cr-z-curtain)`、`background: var(--cr-curtain)` …），
 * 于是「幕布必须压住遮罩」「贴底渐变必须不透明」这类断言不能再匹配字面量。
 *
 * 但也不能因此把断言删掉——那等于放弃验收。正确做法是：**先展开再断言**，
 * 测试仍然校验最终生效的值，只是多了一层「令牌 → 值」的解析。
 */

/** 收集 CSS 里所有自定义属性定义（后定义覆盖先定义，与层叠一致）。 */
export function collectVars(css: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const m of css.matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;{}]+);/gi)) {
    vars.set(m[1], m[2].trim());
  }
  return vars;
}

/** 递归展开 var()：支持 `var(--x)` 与 `var(--x, fallback)`，最多 8 轮防循环引用。 */
export function resolveCssVars(css: string, rounds = 8): string {
  const vars = collectVars(css);
  let out = css;
  for (let i = 0; i < rounds; i += 1) {
    const next = out.replace(/var\(\s*(--[a-z0-9_-]+)\s*(?:,\s*([^()]*))?\)/gi, (whole, name: string, fallback?: string) => {
      const value = vars.get(name);
      if (value === undefined) return fallback ?? whole;
      return value;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}
