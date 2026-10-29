import { defineConfig } from 'vite';
import { cpSync, readFileSync } from 'node:fs';

const pkgVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string;

export default defineConfig({
  base: './',
  define: {
    // 版本号单一真源 = package.json；调试叠层显示它，便于真机验收时确认被测版本。
    __APP_VERSION__: JSON.stringify(pkgVersion)
  },
  server: {
    host: '0.0.0.0',
    port: 5173
  },
  plugins: [
    {
      // 游戏美术资源在根目录 assets/（dev 下 vite 会兜底伺服根文件，但 build 只拷 public/）。
      // 构建后手动并入 dist/assets/，与打包 JS 的同名目录合并（子目录不冲突）。
      name: 'copy-game-assets',
      apply: 'build',
      closeBundle: () => {
        cpSync('assets', 'dist/assets', { recursive: true });
      }
    }
  ]
});
