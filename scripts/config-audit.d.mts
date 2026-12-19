/**
 * scripts/config-audit.mjs 的类型声明（测试 import 用）。
 */

export interface NamedConst {
  file: string;
  name: string;
  value: string;
  line: number;
}

export interface InlineStat {
  file: string;
  count: number;
  colors: number;
}

export interface AuditReport {
  files: number;
  named: NamedConst[];
  inline: InlineStat[];
  totals: { named: number; inline: number; inlineColors: number };
}

export const NAMED_CONST_ALLOWLIST: Record<string, string>;

export function scanSources(root?: string, options?: { scope?: 'non-ui' | 'all' }): AuditReport;
export function findNamedConstLiterals(
  root?: string,
  allowlist?: Record<string, string>,
  options?: { scope?: 'non-ui' | 'all' }
): NamedConst[];
