/**
 * 从 TrueType Collection（.ttc）里抽出单个字体，重写为独立 .ttf/.otf。
 *
 * ## 为什么需要它
 *
 * 规格 R21 要求内置可分发中文字体，但本机只有 Noto CJK 的 **.ttc 集合**
 * （一个文件内含多个 face：SC/TC/JP/KR…）。而 `subset-font` 及其底层的
 * `fontverter` 只接受单字体容器，遇到 `ttcf` 签名单独报错：
 *
 *   Error: Unrecognized font signature: ttcf
 *
 * .ttc 的结构很简单，无需第三方库：
 *   - 头部 `ttcf`：version(4) numFonts(4) offsets[numFonts](4×4)
 *   - 每个 offset 指向一个与单字体完全相同的 sfnt offset table
 *   - 每个 face 自带 table directory，其中的表偏移是**相对于文件起点**的
 *
 * 所以只要保留所需 face 的那份目录、并把它的表数据整体搬过来即可。
 *
 * 一次性工具：产物提交进 assets/fonts/，无需在构建里保留。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const TTC_TAG = 0x74746366; // 'ttcf'

/** 列出 .ttc 内的各个 face 及其 name 表里的家族名。 */
export function listFaces(buf) {
  if (buf.readUInt32BE(0) !== TTC_TAG) return null;
  const numFonts = buf.readUInt32BE(8);
  const out = [];
  for (let i = 0; i < numFonts; i += 1) {
    const off = buf.readUInt32BE(12 + i * 4);
    out.push({ index: i, offset: off, family: readFamily(buf, off) });
  }
  return out;
}

/** 读取 sfnt offset table 处的 name 表，取 nameID=1（家族名）。 */
function readFamily(buf, off) {
  const numTables = buf.readUInt16BE(off + 4);
  for (let t = 0; t < numTables; t += 1) {
    const rec = off + 12 + t * 16;
    const tag = buf.toString('latin1', rec, rec + 4);
    if (tag !== 'name') continue;
    const nameOff = buf.readUInt32BE(rec + 8);
    const count = buf.readUInt16BE(nameOff + 2);
    const stringOffset = buf.readUInt16BE(nameOff + 4);
    for (let n = 0; n < count; n += 1) {
      const r = nameOff + 6 + n * 12;
      const platformID = buf.readUInt16BE(r);
      const nameID = buf.readUInt16BE(r + 6);
      const len = buf.readUInt16BE(r + 8);
      const so = buf.readUInt16BE(r + 10);
      if (nameID !== 1) continue;
      const raw = buf.subarray(nameOff + stringOffset + so, nameOff + stringOffset + so + len);
      return platformID === 3 ? raw.swap16().toString('utf16le') : raw.toString('latin1');
    }
  }
  return '(unknown)';
}

/**
 * 抽出第 `faceIndex` 个 face，写成独立字体文件。
 *
 * 表数据保持原样（不重定位），因此输出体积与源集合同量级——
 * 子集化交给 `subset-font` 在这一步之后做。
 */
export function extractFace(buf, faceIndex, sfntVersion = 0x00010000) {
  if (buf.readUInt32BE(0) !== TTC_TAG) throw new Error('not a ttc');
  const faceOffset = buf.readUInt32BE(12 + faceIndex * 4);
  const numTables = buf.readUInt16BE(faceOffset + 4);
  const dirStart = faceOffset + 12;

  // 收集需要搬运的表（checksum/length 原样保留）
  const tables = [];
  let end = 0;
  for (let t = 0; t < numTables; t += 1) {
    const rec = dirStart + t * 16;
    const tag = buf.toString('latin1', rec, rec + 4);
    const checksum = buf.readUInt32BE(rec + 4);
    const offset = buf.readUInt32BE(rec + 8);
    const length = buf.readUInt32BE(rec + 12);
    tables.push({ tag, checksum, offset, length });
    end = Math.max(end, offset + length);
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1)); // 目录要求 tag 有序

  const headerLen = 12 + numTables * 16;
  const out = Buffer.alloc(headerLen + (end - headerLen) + 16);
  out.writeUInt32BE(sfntVersion, 0);
  out.writeUInt16BE(numTables, 4);
  // searchRange / entrySelector / rangeShift：供部分读取器快速二分
  const entrySelector = Math.floor(Math.log2(numTables));
  const searchRange = 16 * 2 ** entrySelector;
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(numTables * 16 - searchRange, 10);

  let cursor = headerLen;
  for (let t = 0; t < numTables; t += 1) {
    const { tag, checksum, offset, length } = tables[t];
    const rec = 12 + t * 16;
    out.write(tag, rec, 4, 'latin1');
    out.writeUInt32BE(checksum, rec + 4);
    out.writeUInt32BE(cursor, rec + 8);
    out.writeUInt32BE(length, rec + 12);
    buf.copy(out, cursor, offset, offset + length);
    cursor += length;
  }
  return out.subarray(0, cursor);
}