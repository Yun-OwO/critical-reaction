/**
 * GLSL 预编译验证（T06 路径 A · 第 1 步）
 *
 * ## 为什么要单独验证着色器
 *
 * 路径 A 的完整实现需要串三件事：Phaser 自定义渲染节点、G-buffer 深度预通道、
 * SSR 求交。三者耦合在一起时，一旦失败**无法定位是哪一环**。
 *
 * 而其中风险最高、最可能失败的一环是**着色器本身**：移动端 WebView 的
 * GLSL ES 版本、精度限定符、不支持的指令，都可能让编译直接失败。
 * 这一环**不依赖 Phaser**，可以在真实 WebGL2 上下文里独立验证。
 *
 * 用法：`node tools/glsl-check.mjs`（需先起 dev server）
 */

import { chromium } from 'playwright';

const URL = process.env.SMOKE_URL ?? 'http://localhost:5173/';

/** SSR 求交片元着色器：正交相机 + 深度纹理步进（参照 Godot 的正交分支）。 */
export const SSR_FRAG = `
precision highp float;

varying vec2 fragCoord;
varying vec2 resolution;

uniform sampler2D uColor;   // 场景颜色
uniform sampler2D uDepth;   // 深度（视平面线性深度，归一化到 0..1）
uniform vec2  uResolution;
uniform float uMaxSteps;
uniform float uThickness;
uniform float uEdgeFade;
uniform float uMaxDistance;

vec3 viewFromDepth(vec2 uv) {
    float d = texture2D(uDepth, uv).r;
    // 本项目是正交投影：视空间 z 与深度线性，可直接反投影
    return vec3(uv * 2.0 - 1.0, d);
}

vec2 projectPoint(vec3 p) {
    return (p.xy / p.z) * 0.5 + 0.5;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;

    // 只在「有深度」的表面上求交（深度 0 表示空）
    float centerDepth = texture2D(uDepth, uv).r;
    if (centerDepth <= 0.0) {
        gl_FragColor = vec4(0.0);
        return;
    }

    vec3 pos = viewFromDepth(uv);
    // 正交相机：视线恒为 (0,0,-1)
    vec3 viewDir = vec3(0.0, 0.0, -1.0);
    // 本作地面法线在视空间近似 (0, 1, 0)（正交俯视）
    vec3 normal = vec3(0.0, 1.0, 0.0);

    vec3 rayDir = normalize(reflect(viewDir, normal));
    // 避免自相交：若射线指向背面则再弹一次
    if (dot(rayDir, normal) < 0.0) {
        rayDir = normalize(reflect(rayDir, normal));
    }

    vec3 endPos = pos + rayDir * uMaxDistance;
    vec2 endUV = projectPoint(endPos);

    vec2 delta = endUV - uv;
    delta /= abs(endPos.z) > 1e-5 ? abs(endPos.z) : 1e-5;

    float steps = uMaxSteps;
    vec2 stepUV = delta * steps;
    float invSteps = 1.0 / steps;

    vec2 curUV = uv;
    float depth = centerDepth;

    for (float i = 0.0; i < 64.0; i += 1.0) {
        if (i >= steps) { break; }
        curUV += stepUV * invSteps;
        if (curUV.x < 0.0 || curUV.x > 1.0 || curUV.y < 0.0 || curUV.y > 1.0) { break; }
        float sceneDepth = texture2D(uDepth, curUV).r;
        if (sceneDepth <= 0.0) { continue; }
        // 射线深度是否越过该表面
        if (rayDir.z > 0.0 ? (sceneDepth - depth) > uThickness : (depth - sceneDepth) > uThickness) {
            float edge = min(min(curUV.x, 1.0 - curUV.x), min(curUV.y, 1.0 - curUV.y));
            float fade = smoothstep(0.0, uEdgeFade, edge);
            if (fade <= 0.0) { break; }
            gl_FragColor = vec4(texture2D(uColor, curUV).rgb, fade);
            return;
        }
        depth = sceneDepth;
    }
    gl_FragColor = vec4(0.0);
}
`;

/** 全屏四边形顶点着色器。 */
export const QUAD_VERT = `
attribute vec2 aPosition;
varying vec2 fragCoord;
void main() {
    fragCoord = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

/** 深度预通道：把可反射表面写进深度纹理（红通道）。 */
export const DEPTH_FRAG = `
precision highp float;
varying vec2 fragCoord;
uniform vec2 uResolution;
// 地面深度 = 线性插值（正交投影下沿屏幕 y 变化最显著）
uniform vec2 uDepthRange;
void main() {
    vec2 uv = fragCoord;
    float d = mix(uDepthRange.x, uDepthRange.y, uv.y);
    gl_FragColor = vec4(d, d, d, 1.0);
}
`;

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox']
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });

const results = await page.evaluate(async ({ vert, ssrFrag, depthFrag }) => {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const gl = cv.getContext('webgl2');
  if (!gl) return [{ name: 'webgl2', ok: false, log: 'no webgl2 context' }];

  const compile = (type, src, label) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
    return { name: label, ok, log: ok ? '' : String(gl.getShaderInfoLog(sh)).slice(0, 500) };
  };

  const out = [compile(gl.VERTEX_SHADER, vert, 'quad.vert')];
  for (const [name, src] of [['ssr.frag', ssrFrag], ['depth.frag', depthFrag]]) {
    out.push(compile(gl.FRAGMENT_SHADER, src, name));
    // 链接阶段：用**已编译成功**的着色器对象，避免自造未编译对象导致假失败
    const fOk = out[out.length - 1].ok;
    if (out[0].ok && fOk) {
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, vert); gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, src); gl.compileShader(fs);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      const lok = gl.getProgramParameter(prog, gl.LINK_STATUS);
      out.push({ name: `link:${name}`, ok: lok, log: lok ? '' : String(gl.getProgramInfoLog(prog)).slice(0, 500) });
    }
  }
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return { results: out, renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
}, { vert: QUAD_VERT, ssrFrag: SSR_FRAG, depthFrag: DEPTH_FRAG });

console.log('渲染器:', Array.isArray(results) ? '(无上下文)' : results.renderer);
const list = Array.isArray(results) ? results : results.results;
let bad = 0;
for (const r of list) {
  if (!r.ok) bad += 1;
  console.log(`${r.ok ? '✅' : '❌'} ${r.name}${r.log ? '\n   ' + r.log : ''}`);
}
await browser.close();
console.log(bad === 0 ? '\n全部通过' : `\n${bad} 项失败`);
process.exit(bad === 0 ? 0 : 1);