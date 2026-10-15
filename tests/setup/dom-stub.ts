/**
 * Vitest 全局前置：给 Phaser 补上最小 DOM 桩。
 *
 * ## 为什么需要
 *
 * 任何 `import Phaser from 'phaser'` 的模块在 node 环境下会立刻抛
 * `ReferenceError: window is not defined`——Phaser 在模块初始化时就读
 * `window.documentElement` 与 `navigator.maxTouchPoints`。
 *
 * 这会让「只需要用到某个纯函数/常量」的测试也整个失败，
 * 逼着人改用读源码正则的写法（而正则断言只能证明代码里出现过某个词，
 * 证明不了行为——本项目因此漏掉过三个真实数值缺陷）。
 *
 * 所以这里补最小桩，让**可以真正 import 模块并断言行为**。
 *
 * 注意：这不是浏览器环境，**不能**据此判断渲染结果。
 * 渲染相关一律用 `tools/browser-smoke.mjs`（真实 Chromium）与真机截图验证。
 */

/**
 * 最小 Canvas2D 上下文桩。
 *
 * Phaser 在模块初始化时会做一次 canvas 探测并调用少量 2D API；
 * 返回 null 会让它在 `fillStyle` 处直接抛错。
 * 这里只实现「能被安全调用」的 no-op 方法，**不模拟任何真实绘制**。
 */
function stubContext2D(): Record<string, unknown> {
  const noop = (): void => {};
  return {
    canvas: null,
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    globalAlpha: 1, globalCompositeOperation: 'source-over',
    font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic',
    imageSmoothingEnabled: true, shadowBlur: 0, shadowColor: 'transparent',
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    measureText: (t: string) => ({ width: t.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    putImageData: noop, createImageData: (_w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(4, _w * h * 4)), width: _w, height: h }),
    save: noop, restore: noop, scale: noop, rotate: noop, translate: noop, transform: noop,
    setTransform: noop, resetTransform: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, bezierCurveTo: noop,
    quadraticCurveTo: noop, arc: noop, arcTo: noop, ellipse: noop, rect: noop,
    fill: noop, stroke: noop, clip: noop, isPointInPath: () => false,
    drawImage: noop, fillText: noop, strokeText: noop, setLineDash: noop, getLineDash: () => []
  };
}

/** 最小 DOM 元素桩。 */
function stubElement(tag: string): Record<string, unknown> {
  const el: Record<string, unknown> = {
    tagName: String(tag).toUpperCase(),
    style: {},
    dataset: {},
    children: [] as unknown[],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    getContext: () => stubContext2D(),
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
    appendChild(c: unknown) { (el.children as unknown[]).push(c); },
    removeChild() {},
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    blur() {}
  };
  return el;
}

const g = globalThis as unknown as Record<string, unknown>;

if (typeof g.window === 'undefined') {
  const doc = {
    documentElement: stubElement('html'),
    body: stubElement('body'),
    head: stubElement('head'),
    createElement: (t: string) => stubElement(t),
    createElementNS: (_ns: string, t: string) => stubElement(t),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  g.window = g;
  g.document = doc;
  // node 22+ 的 globalThis.navigator 是只读 getter，直接赋值会抛
  // 「Cannot set property navigator of #<Object> which has only a getter」
  if (typeof g.navigator === 'undefined') {
    Object.defineProperty(g, 'navigator', {
      value: { userAgent: 'node', maxTouchPoints: 0, vibrate() {} },
      configurable: true,
      writable: true
    });
  }
  g.self = g.window;
  g.location = { href: 'http://localhost/', protocol: 'http:' };
  g.Image = class { onload() {} onerror() {} };
  g.HTMLCanvasElement = class {};
  g.HTMLImageElement = class {};
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.devicePixelRatio = 1;
  g.requestAnimationFrame = (cb: (t: number) => void): number => setTimeout(() => cb(0), 16) as unknown as number;
  g.cancelAnimationFrame = (id: number): void => { clearTimeout(id as unknown as NodeJS.Timeout); };
}