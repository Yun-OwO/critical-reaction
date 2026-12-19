/**
 * scripts/figma-import.mjs 的类型声明。
 *
 * 脚本本体是 ESM 的 .mjs（要能被 `node` 直接跑，不经过 tsc），
 * 但 tests/ 需要 import 它来做回归门禁。这里只声明被测试用到的表面。
 */

export const LEGAL_WIDTHS: readonly string[];
export const EXTENDED_WIDTHS: readonly string[];
export const BANNED_TAGS: readonly string[];

export interface FigmaOpts {
  viewBox?: string;
  outlineWidth?: string;
  themeStrokes?: string[];
  minNodes?: number;
  ladder?: readonly string[];
}

export interface Validation {
  pass: boolean;
  fails: string[];
  warns: string[];
  nodes: number;
  widths: string[];
}

export interface ProcessResult {
  file: string;
  ok: boolean;
  fails: string[];
  warns: string[];
  notes?: string[];
  text?: string;
  outPath?: string | null;
}

export function ladderFor(viewBox: string): readonly string[];
export function snapWidth(w: string, ladder?: readonly string[]): string | null;
export function normalize(doc: unknown, opts: FigmaOpts): string[];
export function validate(svgText: string, opts: FigmaOpts): Validation;
export function serialize(doc: unknown): string;
export function loadSvg(file: string): { doc: unknown; errs: string[] };
export function inferOpts(existingFile: string): FigmaOpts;
export function walkSvg(dir: string): string[];
export function processFile(
  srcFile: string,
  opts: FigmaOpts,
  extra?: { write?: boolean; outPath?: string | null }
): ProcessResult;
