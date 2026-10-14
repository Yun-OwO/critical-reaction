/**
 * 构建内置字体子集（T12 / 规格 R21）
 *
 * ## 为什么需要这一步
 *
 * 规格要求：内置可分发中文字体，跨设备一致，不允许「系统 monospace 决定
 * 关键 UI 样式」。但完整中日韩字体是 10–20MB，在移动端 WebView 里不可接受。
 * 规格同时要求「woff2 本地分包 ＋ 完整必需字符覆盖」。
 *
 * 所以做法是：从字体源取出**项目实际用到的字符**，各自子集化成一个小 woff2。
 * 子集字符集由 `collectCharset()` 从源码里扫出来，而不是手写维护——
 * 手写清单必然会漏字，而漏字在中文界面上是「某个字变成豆腐块」。
 *
 * ## 字体选择（含一次显式资源变更记录）
 *
 * 规格首轮固定 Noto Sans SC / 400+600。此处遵循它做**正文与数值**字体。
 * 另外按用户要求引入一款**有艺术性的标题字体** ZCOOL QingKe HuangYou，
 * 仅用于标题/横幅等少量展示文本。这是规格 §G2 所说的「显式资源变更」，
 * 已记录在 `assets/fonts/README.md`，不是默默替换。
 *
 * 用法：`node tools/build-fonts.mjs`
 */
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import subsetFont from 'subset-font';

/** 字体定义：源文件、输出名、字重、用途。 */
const FONTS = [
  {
    id: 'noto-sans-sc',
    role: '正文/数值/UI',
    note: '规格首轮固定的本地可分发版本',
    faces: [
      { weight: 400, files: ['noto-sans-sc-chinese-simplified-400-normal.woff2', 'noto-sans-sc-latin-400-normal.woff2'] },
      { weight: 600, files: ['noto-sans-sc-chinese-simplified-600-normal.woff2', 'noto-sans-sc-latin-600-normal.woff2'] }
    ]
  },
  {
    id: 'zcool-qingke-huangyou',
    role: '标题/横幅（展示文本）',
    note: '显式资源变更：按用户要求引入的艺术字体，仅用于展示',
    faces: [
      { weight: 400, files: ['zcool-qingke-huangyou-chinese-simplified-400-normal.woff2', 'zcool-qingke-huangyou-latin-400-normal.woff2'] }
    ]
  }
];

/**
 * 扫描源码里出现的、需要字形覆盖的字符。
 *
 * 覆盖范围比「界面上会显示的字」更宽：任何进了字符串的符号都可能
 * 被玩家看到（倍率 ×、温度 °C、箭头 →、几何 ◇）。宁可多收几个，
 * 也不能漏——漏字表现为豆腐块，而豆腐块在验收时很容易被忽略。
 */
function collectCharset() {
  const files = execSync('git ls-files', { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter((f) => /\.(ts|html|css)$/.test(f));
  let all = '';
  for (const f of files) {
    try { all += readFileSync(f, 'utf8'); } catch { /* 未跟踪文件跳过 */ }
  }
  // 基础拉丁 + 常用符号（即使源码里暂时没出现，界面随时可能用到）
  const always = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    + ' !?.,:;%/\\()[]{}<>+-_=*&#@\'"`|~^$'
    + '×÷±°′″…—–·「」『』【】《》〈〉，。、；：？！（）【】'
    + '→←↑↓↔⇒★☆■□▲△●○◆◇◆·※→…';
  const set = new Set();
  const add = (ch) => set.add(ch);
  for (const ch of always) add(ch);
  for (const ch of all) {
    const c = ch.codePointAt(0);
    if (
      (c >= 0x4e00 && c <= 0x9fff) ||   // CJK 统一表意
      (c >= 0x3000 && c <= 0x303f) ||   // CJK 标点
      (c >= 0xff00 && c <= 0xffef) ||   // 全角
      (c >= 0x2000 && c <= 0x206f) ||   // 常用标点
      (c >= 0x2190 && c <= 0x21ff) ||   // 箭头
      (c >= 0x2500 && c <= 0x257f) ||   // 制表
      (c >= 0x2580 && c <= 0x259f) ||   // 方块
      (c >= 0x25a0 && c <= 0x25ff) ||   // 几何
      (c >= 0x2600 && c <= 0x26ff) ||   // 杂项符号
      (c >= 0x0370 && c <= 0x03ff)      // 希腊字母（化学式用）
    ) add(ch);
  }
  return [...set].sort().join('');
}

const chars = collectCharset();
mkdirSync('assets/fonts', { recursive: true });
console.log(`子集字符数: ${chars.length}`);

const report = [];
for (const font of FONTS) {
  for (const face of font.faces) {
    const merged = [];
    for (const f of face.files) {
      try {
        merged.push(readFileSync(`node_modules/@fontsource/${font.id}/files/${f}`));
      } catch {
        console.warn(`  跳过缺失源文件: ${f}`);
      }
    }
    if (merged.length === 0) continue;
    // fontsource 按 unicode-range 切分，中文与拉丁是不同文件。
    // subset-font 只吃单个字体，因此分别子集化后由 CSS 的 unicode-range 合并加载。
    for (let i = 0; i < merged.length; i += 1) {
      const suffix = i === 0 ? 'cjk' : 'latin';
      const out = await subsetFont(merged[i], chars, { targetFormat: 'woff2' });
      const file = `assets/fonts/${font.id}-${suffix}-${face.weight}.woff2`;
      writeFileSync(file, out);
      const bytes = statSync(file).size;
      const hash = createHash('sha256').update(out).digest('hex').slice(0, 16);
      report.push({ id: font.id, suffix, weight: face.weight, file, bytes, hash });
      console.log(`  ${file}  ${(bytes / 1024).toFixed(1)}KB  sha256:${hash}`);
    }
  }
}

// 许可证：必须随字体一起归档，规格要求「保存许可证与字体来源/hash」
for (const font of FONTS) {
  try {
    const lic = readFileSync(`node_modules/@fontsource/${font.id}/LICENSE`);
    writeFileSync(`assets/fonts/${font.id}-LICENSE.txt`, lic);
    console.log(`  许可证: assets/fonts/${font.id}-LICENSE.txt`);
  } catch {
    console.warn(`  未找到 ${font.id} 的 LICENSE，需人工补齐`);
  }
}

writeFileSync('assets/fonts/manifest.json', JSON.stringify({
  generatedBy: 'tools/build-fonts.mjs',
  charsetSize: chars.length,
  fonts: report
}, null, 2));
console.log('\n已写入 assets/fonts/manifest.json');