#!/usr/bin/env node
/**
 * HTML 面板几何验收（Playwright + 本地 dev 服务，不需要真机）
 *
 * 为什么需要这个脚本
 * ------------------
 * 2026-10-25 给 HTML 面板加了「按画布比例二次缩放」（`--cr-ui-scale` = CSS视口宽/1920），
 * 结果是 2026-10-30 用户报「html ui 缩放有问题且面板未居中」：
 *   ① `scale` 属性在 transform 之后合成，把 `.ui-panel` 已经平移的 -50% 又缩了一次，
 *      净位移只有 -s·50%，偏移量 = (1-s)×面板尺寸/2 → 除 s=1 的大屏外全部偏到右下；
 *   ② 面板本身已经是 CSS px + clamp()/vw 响应式，再乘一次画布比例就是双重缩放，
 *      800×360 视口下 11px 正文只剩 4.58 物理 px（不可读）。
 *
 * 这类缺陷用肉眼在小屏上很难判、用真机装机验证一次要 3–5 分钟且要占用用户的手机。
 * 面板是纯 DOM，几何与字号都能在桌面 Chromium 里按真机视口精确复现 —— 所以做成这个脚本：
 * 列出的每个视口都必须满足「居中、不溢出、字号可读、触控目标够大」。
 *
 * 用法
 * ----
 *   node tools/ui-layout-check.mjs                      # 默认 http://127.0.0.1:5173
 *   node tools/ui-layout-check.mjs http://127.0.0.1:5199
 *   node tools/ui-layout-check.mjs --shots /tmp/ui      # 额外落盘截图
 *
 * 退出码 0 = 全绿，1 = 有断言失败（每条形如 `✗ 873x393 .report-panel 水平偏移 12.4px`）。
 *
 * 视口取值依据（真机实测，见 docs/升级实施记录/实机验收-01.md）
 * - 873×393  Adreno 650 / 22021211RC 横屏 CSS 视口（dpr 2.75）
 * - 800×363  同机型 FIT 后的等效视口（历史缺陷最严重的档）
 * - 1272×560 天玑 9400 / PLC110 横屏 CSS 视口（dpr 3.5）
 * - 393×873  竖屏（部分机型允许竖持，面板必须不溢出）
 * - 1920×1080 桌面预览
 */

import { chromium } from 'playwright';

const DEFAULT_URL = 'http://127.0.0.1:5173';

/** 真机视口（CSS px）+ 该设备的 dpr/ppi。
 *  `small` 表示「小屏」，用于收紧字号/触控断言。
 *  dpr/ppi 必须逐视口写：同一个 14px 在 395ppi 上是 2.48mm、在 264ppi 上是 3.7mm，
 *  混用一套换算会让判据在换设备时悄悄失真。 */
const VIEWPORTS = [
  { width: 873, height: 393, label: '873x393', small: true, dpr: 2.75, ppi: 395, dev: '22021211RC' },
  { width: 800, height: 363, label: '800x363', small: true, dpr: 2.75, ppi: 395, dev: '22021211RC' },
  { width: 1272, height: 560, label: '1272x560', small: false, dpr: 3.5, ppi: 510, dev: 'PLC110' },
  { width: 393, height: 873, label: '393x873', small: true, dpr: 2.75, ppi: 395, dev: '22021211RC' },
  { width: 1920, height: 1080, label: '1920x1080', small: false, dpr: 1, ppi: 96, dev: 'desktop' },
];

/** 要检查的面板：选择器 + 让它在 DOM 里可见的手段。 */
const PANELS = [
  { sel: '.ui-panel', name: '#settings-panel', reveal: 'ui-panel' },
  { sel: '.event-panel', name: '.event-panel', reveal: 'overlay', overlay: '#event-overlay' },
  { sel: '.report-panel', name: '.report-panel', reveal: 'overlay', overlay: '#report-overlay' },
  { sel: '.status-panel', name: '.status-panel', reveal: 'overlay', overlay: '#status-overlay' },
];

/* 判据一律用**物理尺寸**，不用 CSS px。
   原因：CSS px 在不同 ppi 上对应的物理大小差很多，同一个 14px 在 395ppi 上是 2.48mm、
   在 264ppi 上是 3.7mm。用 CSS px 当阈值，等于把「清晰度」和「屏幕密度」绑死，
   换个设备就得重调阈值——那不是验收标准，是一个会随时失效的魔数。
   项目自己已经有物理标准：src/game/ui/uiScale.ts 的 MIN_READABLE_MM = 2.0。
   这里直接沿用，于是判据变成「换任何设备都成立」。
   换算：mm = cssPx × dpr ÷ ppi × 25.4。 */
const MIN_FONT_MM = 2.0; // = src/game/ui/uiScale.ts 的 MIN_READABLE_MM
const MIN_TAP_MM = 7.0; // 指腹 ≈7–10mm；本机 44px = 7.78mm、36px = 6.36mm（不合格）

/** CSS px → 物理毫米（按该视口的设备换算）。 */
const mm = (cssPx, vp) => ((cssPx * vp.dpr) / vp.ppi) * 25.4;
/** 反解：物理毫米 → 该设备的 CSS px（报错里给「至少多少 px」的提示）。 */
const pxFor = (minMm, vp) => ((minMm * vp.ppi) / vp.dpr) / 25.4;
/** 居中容差：亚像素取整 + 滚动条宽度都会带来 1px 级误差。 */
const CENTER_TOL_PX = 2;

const args = process.argv.slice(2);
const shotsIdx = args.indexOf('--shots');
const shotsDir = shotsIdx >= 0 ? args[shotsIdx + 1] : null;
const url = args.find((a) => a.startsWith('http')) ?? DEFAULT_URL;

/** 在页面里量一个面板：几何 + 偏移 + 字号 + 触控高度 + 滚动状态。 */
const measure = (panel) => {
  const el = document.querySelector(panel.sel);
  if (!el) return { missing: true };

  // 让它可见：面板默认 hidden，遮罩默认没有 .show。
  if (panel.reveal === 'ui-panel') {
    el.hidden = false;
    el.style.display = 'flex';
  } else if (panel.overlay) {
    const ov = document.querySelector(panel.overlay);
    if (ov) ov.classList.add('show');
  }
  // 动画会把 transform 停在中间帧，量几何前先关掉。
  el.style.animation = 'none';

  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // 面板里的「正文」取一批常见节点，报最小的那个字号——这才是用户读的尺寸。
  const textNodes = [...el.querySelectorAll('p, span, div, h1, h2, button')];
  let minFont = Infinity;
  let minFontText = '';
  for (const n of textNodes) {
    if (!n.textContent || !n.textContent.trim()) continue;
    if (n.children.length > 0 && n.tagName !== 'BUTTON') continue; // 只看叶子节点
    const fs = parseFloat(getComputedStyle(n).fontSize);
    if (fs > 0 && fs < minFont) {
      minFont = fs;
      minFontText = n.textContent.trim().slice(0, 16);
    }
  }

  const buttons = [...el.querySelectorAll('button, .ui-button')].filter((b) => b.offsetParent !== null);
  const btnRects = buttons.map((b) => b.getBoundingClientRect());
  // 触控目标是「高」决定好不好点；宽度只做参考（行内小标签本来就窄）。
  const minTap = btnRects.length ? Math.min(...btnRects.map((r) => r.height)) : null;
  const minTapW = btnRects.length ? Math.min(...btnRects.map((r) => r.width)) : null;

  const scroller = el.querySelector('.ui-panel-scroll, #settings-content, #status-panel-body') ?? el;

  return {
    missing: false,
    vw,
    vh,
    w: +rect.width.toFixed(1),
    h: +rect.height.toFixed(1),
    offX: +((rect.x + rect.width / 2) - vw / 2).toFixed(1),
    offY: +((rect.y + rect.height / 2) - vh / 2).toFixed(1),
    fitsW: rect.width <= vw + 0.5,
    fitsH: rect.height <= vh + 0.5,
    // 面板必须整体落在视口内（不是「中心在内」就算过）
    insideX: rect.left >= -0.5 && rect.right <= vw + 0.5,
    insideY: rect.top >= -0.5 && rect.bottom <= vh + 0.5,
    minFont: Number.isFinite(minFont) ? +minFont.toFixed(2) : null,
    minFontText,
    minTap: minTap === null ? null : +minTap.toFixed(1),
    minTapW: minTapW === null ? null : +minTapW.toFixed(1),
    scrollable: scroller.scrollHeight > scroller.clientHeight + 1,
    overflowY: getComputedStyle(scroller).overflowY,
    // 二次缩放的残留：这两个都不该是「非 1 的 scale」或带平移的 transform
    scale: cs.scale,
    transform: cs.transform,
    cssUiScaleVar: getComputedStyle(document.documentElement).getPropertyValue('--cr-ui-scale').trim(),
  };
};

const failures = [];
const rows = [];

const browser = await chromium.launch({ args: ['--disable-gpu', '--disable-dev-shm-usage'] });
try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      isMobile: vp.small,
      hasTouch: vp.small,
    });
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(String(e).slice(0, 140)));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 140));
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    // 让 Menu 把设置行渲染出来（行是 mountMenuUi 之后才有的）
    await page.waitForTimeout(500);

    for (const panel of PANELS) {
      const r = await page.evaluate(measure, panel);
      const where = `${vp.label} ${panel.name}`;

      if (r.missing) {
        // 面板不存在不算失败（不同版本可能改名），但要报出来
        rows.push(`${vp.label.padEnd(10)} ${panel.name.padEnd(16)} (DOM 中不存在，跳过)`);
        continue;
      }

      rows.push(
        `${vp.label.padEnd(10)} ${panel.name.padEnd(16)} ` +
        `rect ${r.w}x${r.h} off ${r.offX},${r.offY} ` +
        `font ${r.minFont === null ? '-' : `${r.minFont}px/${mm(r.minFont, vp).toFixed(2)}mm`}` +
        `${vp.small ? '' : '(n/a)'} ` +
        `tap ${r.minTap === null ? '-' : `${r.minTap}px/${mm(r.minTap, vp).toFixed(2)}mm`} ` +
        `scroll ${r.scrollable ? 'yes' : 'no'}`
      );

      if (Math.abs(r.offX) > CENTER_TOL_PX) failures.push(`${where} 水平未居中：偏移 ${r.offX}px（容差 ${CENTER_TOL_PX}）`);
      if (Math.abs(r.offY) > CENTER_TOL_PX) failures.push(`${where} 垂直未居中：偏移 ${r.offY}px（容差 ${CENTER_TOL_PX}）`);
      if (!r.fitsW) failures.push(`${where} 宽度 ${r.w} 超出视口 ${r.vw}`);
      if (!r.fitsH) failures.push(`${where} 高度 ${r.h} 超出视口 ${r.vh}`);
      if (!r.insideX) failures.push(`${where} 左右越界（rect 不在视口内）`);
      if (!r.insideY) failures.push(`${where} 上下越界（rect 不在视口内）`);

      // 二次缩放残留：--cr-ui-scale 不该被写，scale 不该是非 1
      if (r.cssUiScaleVar) failures.push(`${where} 仍在写 --cr-ui-scale=${r.cssUiScaleVar}（画布比例不应再参与 DOM 排版）`);
      if (r.scale && r.scale !== 'none' && !/^1(\s|$)/.test(r.scale)) failures.push(`${where} scale=${r.scale}（非 1，疑似二次缩放）`);

      if (r.minFont !== null && mm(r.minFont, vp) < MIN_FONT_MM) {
        failures.push(
          `${where} 最小字号 ${r.minFont}px = ${mm(r.minFont, vp).toFixed(2)}mm < ${MIN_FONT_MM}mm` +
            `（文本「${r.minFontText}」；本机至少 ${pxFor(MIN_FONT_MM, vp).toFixed(1)}px）`
        );
      }
      if (r.minTap !== null && mm(r.minTap, vp) < MIN_TAP_MM) {
        failures.push(
          `${where} 触控目标 ${r.minTap}px = ${mm(r.minTap, vp).toFixed(2)}mm < ${MIN_TAP_MM}mm` +
            `（本机至少 ${pxFor(MIN_TAP_MM, vp).toFixed(1)}px）`
        );
      }
      // 内容超长必须可滚动，否则用户看不到下面的行
      if (r.scrollable && r.overflowY !== 'auto' && r.overflowY !== 'scroll') {
        failures.push(`${where} 内容溢出但 overflow-y=${r.overflowY}（应可滚动）`);
      }
    }

    // 小屏专项：设置面板的内容（9 行设置项）必须能滚到底
    if (vp.small) {
      const scrollCheck = await page.evaluate(() => {
        const el = document.querySelector('#settings-panel');
        if (!el) return null;
        const sc = el.querySelector('.ui-panel-scroll, #settings-content') ?? el;
        sc.scrollTop = sc.scrollHeight;
        const reached = Math.abs(sc.scrollTop + sc.clientHeight - sc.scrollHeight) <= 2;
        return { reached, scrollH: sc.scrollHeight, clientH: sc.clientHeight };
      });
      if (scrollCheck && !scrollCheck.reached) {
        failures.push(`${vp.label} #settings-panel 无法滚到底（scrollHeight ${scrollCheck.scrollH} / clientHeight ${scrollCheck.clientH}）`);
      }
    }

    if (consoleErrors.length) {
      failures.push(`${vp.label} 页面报错：${consoleErrors.slice(0, 2).join(' | ')}`);
    }

    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/ui-${vp.label}.png` });
    }
    await page.close();
  }
} finally {
  await browser.close();
}

console.log('视口 → 面板几何（off = 面板中心 − 视口中心，单位 CSS px）\n');
for (const r of rows) console.log('  ' + r);

if (failures.length) {
  console.error(`\n✗ ${failures.length} 项不合格：`);
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log(
  `\n✓ 全部通过：${VIEWPORTS.length} 个视口 × ${PANELS.length} 个面板` +
    `（居中容差 ${CENTER_TOL_PX}px；小屏字号 ≥${MIN_FONT_MM}mm、` +
    `触控 ≥${MIN_TAP_MM}mm）`
);
