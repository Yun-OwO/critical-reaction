import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('nightly build 接线守卫', () => {
  const wf = read('.github/workflows/nightly.yml');
  const gradle = read('android/app/build.gradle');
  const publisher = read('scripts/publish-release.mjs');

  it('工作流按日定时并支持手动触发', () => {
    expect(wf).toMatch(/schedule:\s*\n\s*- cron: '0 16 \* \* \*'/);
    expect(wf).toContain('workflow_dispatch: {}');
    expect(wf).toContain('contents: write');
  });

  it('构建双包、切官方 Gradle 源并用 apksigner 校验', () => {
    expect(wf).toContain('assembleDebug assembleRelease');
    expect(wf).toContain('services.gradle.org');
    expect(wf).toContain('apksigner');
    expect(wf).toContain('critical-reaction-nightly-debug.apk');
    expect(wf).toContain('critical-reaction-nightly-release.apk');
  });

  it('Gradle 支持环境变量覆盖签名密钥（CI 无 release.keystore）', () => {
    for (const key of ['CR_KEYSTORE_PATH', 'CR_KEYSTORE_PASSWORD', 'CR_KEY_ALIAS', 'CR_KEY_PASSWORD']) {
      expect(gradle).toContain(`System.getenv('${key}')`);
      expect(wf).toContain(key);
    }
    expect(gradle).toContain("storeFile file(keystorePath)");
    expect(wf).toContain('keytool -genkeypair');
  });

  it('发布脚本从 GITHUB_TOKEN 取鉴权并支持 --prerelease', () => {
    expect(publisher).toContain('process.env.GITHUB_TOKEN');
    expect(publisher).toContain("args.includes('--prerelease')");
    expect(publisher).toContain("make_latest: isPrerelease ? 'false' : 'true'");
    expect(wf).toContain("node scripts/publish-release.mjs nightly");
  });
});
