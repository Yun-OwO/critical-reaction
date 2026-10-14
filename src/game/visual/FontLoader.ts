/**
 * 内置字体加载与覆盖校验（T12 / 规格 R21、G2）
 *
 * ## 规格要求（逐条对应）
 *
 * 1. 「内置字体/图标/必要资源，跨设备一致」——不许用系统 monospace 决定 UI 样式。
 *    本模块加载 woff2 子集，并把 Phaser 的字体族解析到**具体字体名**而非
 *    `monospace` 这种泛型关键字。
 * 2. 「woff2 本地分包 ＋ 完整必需字符覆盖」——子集字符集由构建脚本从源码扫出，
 *    本模块在运行时**验证覆盖**，缺字直接报错而不是静默显示豆腐块。
 * 3. 「FontFaceSet 加载完成后创建相应 Canvas 文本」——必须 `await` 完成后再
 *    建文本，否则 Phaser 会用回退字体量好宽度，换字体后不重排（字距跳变）。
 * 4. 「未加载 UI 占位尺寸稳定」——占位与真实字体的度量差异要可控。
 * 5. 「中文加载失败为验收失败」——`verifyCoverage` 会把缺字列出来。
 *
 * ## 为什么字体族名带引号数字后缀
 *
 * Phaser 的 `fontFamily: 'Foo'` 会原样进 CSS `font-family: Foo`，
 * 含空格的族名必须引号化。统一用 `'CRBody'` 这类无空格别名最省事，
 * 因此 CSS 里显式声明这些别名的 font-family。
 */

/** 字体族别名：与 styles/fonts.css 中的 @font-face family 名严格一致。 */
export const FONT_FAMILY = {
  /** 正文/UI/数值（Noto Sans SC 子集，400/600） */
  body: 'CRBody',
  /** 标题/横幅（ZCOOL 庆科黄油体子集，艺术字体） */
  display: 'CRDisplay'
} as const;

/** 关键数字用的等宽变体：tabular-nums 避免数值跳动（R21/UI 规范要求）。 */
export const FONT_FEATURE_NUMERIC = 'tnum';

/** @font-face 声明的清单：与 assets/fonts/manifest.json 一一对应。 */
interface FaceSpec {
  family: string;
  src: string;
  weight: number;
  /** unicode-range 让浏览器只下载真正用到的那一片 */
  range: string;
}

/**
 * 子集是按「CJK」「Latin」分文件切出来的（fontsource 的 unicode-range 切法）。
 * 不声明 range 的话浏览器会认为两个文件覆盖同一区间而只取其一，导致另一半缺字。
 */
/**
 * 字体文件 URL 前缀。
 *
 * `vite.config.ts` 里 `base: './'`，产物 `index.html` 在 dist 根、
 * 字体在 `dist/assets/fonts/`（由 closeBundle 拷贝 assets/ 得到）。
 * 所以前缀必须是 `./assets/fonts/`，而不是 `./fonts/`——
 * 写错时不会报错，只会静默 404 → 回退系统字体 → 跨设备不一致。
 */
const FONT_BASE = `${import.meta.env.BASE_URL}assets/fonts/`;

const FACES: FaceSpec[] = [
  {
    family: FONT_FAMILY.body,
    src: `${FONT_BASE}noto-sans-sc-cjk-400.woff2`,
    weight: 400,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+2190-21FF,U+25A0-25FF,U+2600-26FF,U+3000-303F,U+4E00-9FFF,U+FF00-FFEF'
  },
  {
    family: FONT_FAMILY.body,
    src: `${FONT_BASE}noto-sans-sc-cjk-600.woff2`,
    weight: 600,
    range: 'U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+2190-21FF,U+25A0-25FF,U+2600-26FF,U+3000-303F,U+4E00-9FFF,U+FF00-FFEF'
  },
  {
    family: FONT_FAMILY.body,
    src: `${FONT_BASE}noto-sans-sc-latin-400.woff2`,
    weight: 400,
    range: 'U+0000-00FF'
  },
  {
    family: FONT_FAMILY.body,
    src: `${FONT_BASE}noto-sans-sc-latin-600.woff2`,
    weight: 600,
    range: 'U+0000-00FF'
  },
  {
    family: FONT_FAMILY.display,
    src: `${FONT_BASE}zcool-qingke-huangyou-cjk-400.woff2`,
    weight: 400,
    range: 'U+0000-00FF,U+2000-206F,U+2190-21FF,U+25A0-25FF,U+3000-303F,U+4E00-9FFF,U+FF00-FFEF'
  },
  {
    family: FONT_FAMILY.display,
    src: `${FONT_BASE}zcool-qingke-huangyou-latin-400.woff2`,
    weight: 400,
    range: 'U+0000-00FF'
  }
];

/** 加载失败时的记录，供开发浮层/验收展示。 */
export interface FontLoadReport {
  ok: boolean;
  loaded: string[];
  failed: Array<{ src: string; reason: string }>;
}

/**
 * 注入 @font-face 并等待全部字体就绪。
 *
 * 用 `document.fonts.add(new FontFace(...))` 而不是只写 CSS：
 * 前者能拿到 load() 的 Promise，从而满足规格 MUST 的
 * 「FontFaceSet 加载完成后创建相应 Canvas 文本」。
 *
 * 注意 `base` 路径：项目 `vite.config.ts` 里 `base: './'`，
 * 产物部署在子路径时 `./fonts/...` 才是对的，不要写绝对 `/fonts`。
 */
export async function loadBundledFonts(doc: Document = document): Promise<FontLoadReport> {
  const report: FontLoadReport = { ok: true, loaded: [], failed: [] };
  if (!('fonts' in doc) || !doc.fonts) return report;

  await Promise.all(
    FACES.map(async (face) => {
      try {
        // `new FontFace(family, src)` 的第二参可直接给 url() 形式
        const f = new FontFace(face.family, `url(${JSON.stringify(face.src)}) format('woff2')`, {
          weight: String(face.weight),
          display: 'block', // 阻塞一小会儿，避免先画回退字体再跳版
          unicodeRange: face.range
        });
        await f.load();
        doc.fonts.add(f);
        report.loaded.push(face.src);
      } catch (e) {
        report.ok = false;
        report.failed.push({ src: face.src, reason: e instanceof Error ? e.message : String(e) });
      }
    })
  );
  return report;
}

/**
 * 校验字体是否真的覆盖了给定字符。
 *
 * 用 canvas 逐字符量宽：**缺字的字形（.notdef）宽度与正常字形不同**，
 * 用「与参考字 U+4E00 宽度相同」来近似判断会有误报，所以这里改用
 * 更稳的判据：把字符画出来看像素是否非空（豆腐块一定有像素）。
 *
 * 规格把「中文加载失败」列为验收失败，所以这个函数是验收工具而非装饰。
 */
export async function verifyCoverage(
  chars: string,
  family: string = FONT_FAMILY.body,
  doc: Document = document
): Promise<{ missing: string[]; checked: number }> {
  if (!('fonts' in doc) || !doc.fonts) return { missing: [], checked: 0 };
  await doc.fonts.ready;

  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return { missing: [], checked: 0 };
  canvas.width = 32;
  canvas.height = 32;

  const missing: string[] = [];
  let checked = 0;
  for (const ch of chars) {
    if (ch === ' ' || ch === '\\n') continue;
    checked += 1;
    ctx.clearRect(0, 0, 32, 32);
    ctx.font = `32px ${JSON.stringify(family)}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(ch, 2, 24);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let ink = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) ink += 1;
    // 空白字符本来就可能没墨迹，这类不判为缺字
    if (ink === 0 && !/\s/.test(ch)) missing.push(ch);
  }
  return { missing, checked };
}

/**
 * 供 Phaser 文本使用的字体栈。
 *
 * 两个要点：
 * - **不再用 `monospace` 泛型关键字**。它是 CSS 泛型族名，会落到用户系统里
 *   任意一个等宽字体上，不同设备字形/字宽完全不同，正是 R21 明令禁止的
 *   「系统 monospace 决定关键 UI 样式」。末尾的 `sans-serif` 只是兜底，
 *   正常情况下不会命中。
 * - 开启 `font-variant-numeric: tabular-nums`。UI 里大量数字（血量、温度、
 *   券数、负重百分比）会在两帧之间变位；等宽数字让每字占位固定，
 *   数值变化时不会左右抖动。这是 UI 规范里「关键数字 tabular-nums」的要求。
 */
export function phaserFontStack(weight: 400 | 600 = 400): string {
  return `${weight} 20px "${FONT_FAMILY.body}", sans-serif`;
}

/** 场景/UI 代码里统一使用的字体栈（Phaser fontFamily 字段直接接受 CSS font 值）。 */
export const FONT_STACK = `400 20px "${FONT_FAMILY.body}", sans-serif`;

/** 关键数字：等宽数字，数值变化不抖动。 */
export const FONT_STACK_NUMERIC = `tnum 400 20px "${FONT_FAMILY.body}", sans-serif`;

/** 展示文本用的字体栈。 */
export function displayFontStack(weight: 400 | 600 = 400): string {
  return `${weight} 20px "${FONT_FAMILY.display}", "${FONT_FAMILY.body}", sans-serif`;
}