/**
 * 构建版本号注入（vite.config.ts 的 `define: __APP_VERSION__`）。
 *
 * 为什么需要：真机验收时用户与开发者在不同设备/不同安装包之间来回切，
 * 没有可见的版本号就只能靠「我装的是不是那个包」猜。调试叠层里显示它，
 * 一张截图就能确认被测的是哪一版（版本源 = package.json，单一真源，
 * android/app/build.gradle 的 versionName 与它同步维护）。
 */
declare const __APP_VERSION__: string;

/**
 * 当前构建版本（如 "0.2.6"）。
 * 非 vite 环境（vitest / node）下 __APP_VERSION__ 未注入，回落到占位符。
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
