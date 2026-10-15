import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // 给 Phaser 补最小 DOM 桩，使测试能真正 import 模块并断言行为，
    // 而不必退化成「读源码 + 正则」这种只能证明字面存在的弱断言。
    setupFiles: ['tests/setup/dom-stub.ts']
  }
});
