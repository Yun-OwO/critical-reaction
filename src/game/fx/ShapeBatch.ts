import Phaser from 'phaser';
import { P } from '../../config/params';

/**
 * SDF 形状实例层（渲染重构 B2-1，设计见 docs/升级实施记录/B2-instanced研究-01.md §三）。
 *
 * ## 是什么
 *
 * 一个显示对象、一次 `drawArraysInstanced`，把整帧的圆盘/圆环/矩形（填充或描边）
 * 全部画完——替代「ArcBatch 三张 Graphics」这类逐帧重三角化的形状批处理。
 * 真机 spike（研究-01 §一）：GPU 层每 draw ≈0.02ms、每成员 ≈0；
 * Graphics ≈0.28ms/对象——一次迁移换掉的是每帧的形状重三角化成本。
 *
 * 引擎管线全部走一等公民 API（勘定结论，勿绕开）：
 *  - 数据写入 `WebGLVertexBufferLayoutWrapper.buffer.viewF32/viewU32`（CPU 侧即写即用）；
 *  - `WebGLBufferWrapper.update()` 整块 bufferSubData；
 *  - `ProgramManager(renderer, [顶点布局, 实例布局])` + `setBaseShader` 编译/管 VAO；
 *  - 渲染时 `renderNodes.finishBatch()`（刷新共享批，等价 SpriteGPULayer 的
 *    startStandAloneRender）→ `drawingContext.setBlendMode` →
 *    `renderer.drawInstancedArrays(drawingContext, [], program, vao, 0, 4, count)`。
 *
 * ## 形状语义（inGeom / inMeta）
 *
 *  - 圆：`inGeom.x` = 半径；`inGeom.w` = 描边半宽（0 = 填充圆盘）
 *  - 矩形：`inGeom.x/y` = 半宽/半高；`inGeom.w` 同上
 *  - `inGeom.z` = 旋转（弧度）；`inMeta.x` = 类型（0 圆 / 1 矩形）
 *  - SDF 边缘 2px 抗锯齿（`smoothstep(-1, 1, d)`）——旧 Graphics 是硬边，
 *    这里更平滑，属升级而非回归。
 *
 * ## 混合与预乘
 *
 * 片元输出**预乘**颜色（Phaser 4 约定：NORMAL = ONE/ONE_MINUS_SRC_ALPHA，
 * ADD = ONE/DST_ALPHA——见 WebGLRenderer 构造器里的 blendModes 表）。
 * 每个实例一种混合模式（构造时定）：ArcBatch 三画布都是 ADD，天然适配。
 *
 * ## WebGL 专用
 *
 * Canvas 渲染器下退化为哑对象（renderCanvas 为空）；本项目只跑 WebGL。
 */

/** 成员字数（f32 计）：center(2) + geom(4) + color(1 word，UBYTE 视图写) + meta(4)。 */
const WORDS_PER_MEMBER = P.fx.wordsPerShapeMember;
/** 成员字节数：44 = 11 words × 4B（UBYTE 颜色对齐安全）。 */
const BYTES_PER_MEMBER = WORDS_PER_MEMBER * 4;

/** 形状类型（inMeta.x）：0 = 圆，1 = 矩形。 */
export const SHAPE_CIRCLE = 0;
export const SHAPE_RECT = 1;

const VERT_SRC = [
  'precision highp float;',
  'attribute float inVertex;',
  'attribute vec2 inCenter;',
  'attribute vec4 inGeom;',
  'attribute vec4 inColor;',
  'attribute vec4 inMeta;',
  'uniform mat4 uProjectionMatrix;',
  'uniform mat3 uViewMatrix;',
  'uniform vec3 uCameraScrollAndAlpha;',
  'varying vec2 vLocal;',
  'varying vec4 vColor;',
  'varying vec4 vGeom;',
  'varying float vType;',
  'void main () {',
  '  vColor = inColor;',
  '  vGeom = inGeom;',
  '  vType = inMeta.x;',
  '  vec2 corner = vec2(mod(inVertex, 2.0) * 2.0 - 1.0, floor(inVertex * 0.5) * 2.0 - 1.0);',
  '  float pad = (vGeom.w > 0.5 ? vGeom.w : 0.0) + 1.5;',
  '  vec2 extent = vec2(vGeom.x + pad, (vType > 0.5 ? vGeom.y : vGeom.x) + pad);',
  '  vLocal = corner * extent;',
  '  float c = cos(vGeom.z);',
  '  float s = sin(vGeom.z);',
  '  vec2 world = inCenter + vec2(vLocal.x * c - vLocal.y * s, vLocal.x * s + vLocal.y * c);',
  '  vec3 view = uViewMatrix * vec3(world, 1.0);',
  '  vColor.a *= uCameraScrollAndAlpha.z;',
  '  gl_Position = uProjectionMatrix * vec4(view.xy, 0.0, 1.0);',
  '}'
].join('\n');

const FRAG_SRC = [
  'precision mediump float;',
  'varying vec2 vLocal;',
  'varying vec4 vColor;',
  'varying vec4 vGeom;',
  'varying float vType;',
  'void main () {',
  '  float d;',
  '  if (vType < 0.5) {',
  '    d = length(vLocal) - vGeom.x;',
  '  } else {',
  '    vec2 q = abs(vLocal) - vec2(vGeom.x, vGeom.y);',
  '    d = max(q.x, q.y);',
  '  }',
  '  if (vGeom.w > 0.5) {',
  '    d = abs(d) - vGeom.w;',
  '  }',
  '  float alpha = vColor.a * (1.0 - smoothstep(-1.0, 1.0, d));',
  '  if (alpha <= 0.003) discard;',
  '  gl_FragColor = vec4(vColor.rgb * alpha, alpha);',
  '}'
].join('\n');

/** 颜色打包：0xRRGGBB + alpha → 归一化 UBYTE 字（小端 RGBA 字节序）。 */
function packColor(tint: number, alpha: number): number {
  const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  const r = (tint >> 16) & 0xff;
  const g = (tint >> 8) & 0xff;
  const b = tint & 0xff;
  return ((a * 255) << 24) | (b << 16) | (g << 8) | r;
}

/** 布局配置的宽松类型（引擎 d.ts 对 layout 项的字段是联合类型，这里收窄成我们要的）。 */
interface AttrDef {
  name: string;
  size?: number;
  type?: string;
  normalized?: boolean;
}

/** ProgramManager 的最小面（d.ts 不完整：setUniform/getCurrentProgramSuite/applyUniforms）。 */
interface ProgramManagerLike {
  setBaseShader(name: string, vertexSource: string, fragmentSource: string): unknown;
  setUniform(name: string, value: unknown): unknown;
  applyUniforms(program: unknown): unknown;
  getCurrentProgramSuite(): { program: unknown; vao: unknown } | null;
  destroy?(): unknown;
}

export class ShapeBatch extends Phaser.GameObjects.GameObject {
  public visible = true;
  public depth = 0;
  /**
   * 混合模式声明：SKIP_CHECK = 本对象自管混合（renderWebGL 里自行 setBlendMode）。
   * 必须存在——相机的 ListCompositor 遍历显示列表时读 child.blendMode，
   * undefined 会让它查 blendModes[undefined] 直接崩（真机踩过）。
   */
  public readonly blendMode: Phaser.BlendModes = Phaser.BlendModes.SKIP_CHECK;

  private readonly webgl: boolean;
  private readonly renderer: Phaser.Renderer.WebGL.WebGLRenderer | null;
  private readonly capacity: number;
  private readonly blend: number;
  private f32: Float32Array | null = null;
  private u32: Uint32Array | null = null;
  private programManager: ProgramManagerLike | null = null;
  private instanceLayout: { buffer: { viewF32: Float32Array | null; viewU32: Uint32Array | null; viewU8: Uint8Array | null; update(bytes?: number, offset?: number): unknown } } | null = null;
  /** 本帧形状数；begin() 清零。 */
  private count = 0;
  private dirty = false;

  public constructor(scene: Phaser.Scene, capacity = 256, blend: Phaser.BlendModes = Phaser.BlendModes.ADD, depth = 0) {
    super(scene, 'ShapeBatch');
    this.capacity = Math.max(1, capacity);
    this.blend = blend;
    this.depth = depth;
    const renderer = scene.sys.renderer as Phaser.Renderer.WebGL.WebGLRenderer | null;
    this.webgl = !!renderer && renderer.type === Phaser.WEBGL;
    this.renderer = this.webgl ? renderer : null;
    if (this.webgl && renderer) {
      // 顶点缓冲：4 个 UBYTE（0..3 角点索引），TRIANGLE_STRIP 展开
      // d.ts 对底层 wrapper 构造器的签名不完整（第二个参数实为布局配置，
      // 见 node_modules/phaser/src/renderer/webgl/wrappers/WebGLVertexBufferLayoutWrapper.js），
      // 接缝处断言、运行时以引擎 JS 源码为准
      const LayoutWrapper = Phaser.Renderer.WebGL.Wrappers.WebGLVertexBufferLayoutWrapper as unknown as
        new (renderer: unknown, layout: unknown, buffer: unknown) => Phaser.Renderer.WebGL.Wrappers.WebGLVertexBufferLayoutWrapper;
      // 注意：裸 wrapper 不做默认值补全（SubmitterSpriteGPULayer 的配置管线才会
      // 默认 type:'FLOAT'）——每个属性必须显式写全 type/size/normalized，
      // 否则 completeLayout 里 constants[undefined].size 直接崩。
      const vertexLayout = new LayoutWrapper(
        renderer,
        { usage: 'STATIC_DRAW', count: 4, layout: [{ name: 'inVertex', size: 1, type: 'UNSIGNED_BYTE', normalized: false }] },
        null
      );
      const vBuf = vertexLayout.buffer;
      vBuf.viewU8[0] = 0;
      vBuf.viewU8[1] = 1;
      vBuf.viewU8[2] = 2;
      vBuf.viewU8[3] = 3;
      vBuf.update();

      // 实例缓冲：capacity × 44B，属性顺序 = 着色器声明顺序
      const instanceLayoutConfig = {
        usage: 'STATIC_DRAW',
        count: this.capacity,
        instanceDivisor: 1,
        layout: [
          { name: 'inCenter', size: 2, type: 'FLOAT', normalized: false },
          { name: 'inGeom', size: 4, type: 'FLOAT', normalized: false },
          { name: 'inColor', size: 4, type: 'UNSIGNED_BYTE', normalized: true },
          { name: 'inMeta', size: 4, type: 'FLOAT', normalized: false }
        ] as AttrDef[]
      };
      this.instanceLayout = new LayoutWrapper(renderer, instanceLayoutConfig, null);
      this.f32 = this.instanceLayout.buffer.viewF32;
      this.u32 = this.instanceLayout.buffer.viewU32;
      if (!this.f32 || !this.u32) {
        // 视图缺失说明缓冲未按容量建好（异常路径）：退化为哑对象
        this.instanceLayout = null;
      }

      const PM = Phaser.Renderer.WebGL.ProgramManager as unknown as
        new (renderer: unknown, layouts: unknown, indexBuffer: unknown) => ProgramManagerLike;
      this.programManager = new PM(renderer, [vertexLayout, this.instanceLayout], null);
      this.programManager.setBaseShader('ShapeBatch', VERT_SRC, FRAG_SRC);
    }
    scene.add.existing(this);
  }

  /** 深度（显示列表排序用；也可逐帧调整——排序每帧重算）。 */
  public setDepth(depth: number): this {
    this.depth = depth;
    this.scene.sys.queueDepthSort();
    return this;
  }

  public setVisible(visible: boolean): this {
    this.visible = visible;
    return this;
  }

  /** 帧首清空（对应旧 ArcBatch.begin/beginWorld 的语义）。 */
  public begin(): void {
    this.count = 0;
  }

  private push(type: number, cx: number, cy: number, gx: number, gy: number, rot: number, strokeHalf: number, tint: number, alpha: number): void {
    if (this.count >= this.capacity || !this.f32 || !this.u32) return;
    const w = this.count * WORDS_PER_MEMBER;
    this.f32[w] = cx;
    this.f32[w + 1] = cy;
    this.f32[w + 2] = gx;
    this.f32[w + 3] = gy;
    this.f32[w + 4] = rot;
    this.f32[w + 5] = strokeHalf;
    this.u32[w + 6] = packColor(tint, alpha);
    this.f32[w + 7] = type;
    this.f32[w + 8] = 1; // scrollX
    this.f32[w + 9] = 1; // scrollY
    this.f32[w + 10] = 0;
    this.count += 1;
    this.dirty = true;
  }

  /** 填充圆盘。 */
  public disc(x: number, y: number, radius: number, tint: number, alpha: number): void {
    this.push(SHAPE_CIRCLE, x, y, radius, radius, 0, 0, tint, alpha);
  }

  /** 描边圆环：radius 为中线半径，strokeWidth 为像素线宽（与 Arc.strokeCircle 语义一致）。 */
  public ring(x: number, y: number, radius: number, strokeWidth: number, tint: number, alpha: number): void {
    this.push(SHAPE_CIRCLE, x, y, radius, radius, 0, strokeWidth * 0.5, tint, alpha);
  }

  /** 填充矩形（中心锚点）。 */
  public rectFill(x: number, y: number, halfW: number, halfH: number, rot: number, tint: number, alpha: number): void {
    this.push(SHAPE_RECT, x, y, halfW, halfH, rot, 0, tint, alpha);
  }

  /** 描边矩形。 */
  public rectStroke(x: number, y: number, halfW: number, halfH: number, rot: number, strokeWidth: number, tint: number, alpha: number): void {
    this.push(SHAPE_RECT, x, y, halfW, halfH, rot, strokeWidth * 0.5, tint, alpha);
  }

  public get shapeCount(): number {
    return this.count;
  }

  /** 直接渲染入口（GameObject 构造器已把它装进默认渲染步）。 */
  public renderWebGL(renderer: Phaser.Renderer.WebGL.WebGLRenderer, src: Phaser.GameObjects.GameObject, drawingContext: Phaser.Renderer.WebGL.DrawingContext): void {
    // 引擎把 renderWebGL 作为**未绑定函数引用**装进渲染步（GameObject 构造器
    // addRenderStep(this.renderWebGL)），调用时 this 为 undefined——必须操作
    // src 参数（SpriteGPULayer 的 renderWebGL 同款约定）。
    const self = src as ShapeBatch;
    if (!self.webgl || self.count === 0 || !self.programManager || !self.instanceLayout) return;
    drawingContext.camera?.addToRenderList(self);

    // 有脏数据才上传：静止帧（形状未变）零 bufferSubData
    if (self.dirty) {
      self.instanceLayout.buffer.update();
      self.dirty = false;
    }

    const pm = self.programManager;
    const camera = drawingContext.camera!;
    pm.setUniform('uResolution', [drawingContext.width, drawingContext.height]);
    renderer.setProjectionMatrixFromDrawingContext(drawingContext);
    pm.setUniform('uProjectionMatrix', renderer.projectionMatrix.val);
    // 相机视图矩阵：必须用它做世界→屏幕变换（含 zoom / 旋转 / 镜头偏移）。
    // 早期版本只减 scroll，于是相机一放大（CAMERA_ZOOM_IN = 1.5）形状层的
    // 尺寸与位置就全错——轨道电子看起来「没适配缩放」正是这条。
    const cm = camera.matrixCombined;
    pm.setUniform('uViewMatrix', [cm.a, cm.b, 0, cm.c, cm.d, 0, cm.tx, cm.ty, 1]);
    pm.setUniform('uCameraScrollAndAlpha', [camera.scrollX, camera.scrollY, 1]);

    drawingContext.setBlendMode(self.blend);

    const suite = pm.getCurrentProgramSuite();
    if (!suite) return;
    pm.applyUniforms(suite.program);

    // 刷新共享批（等价 SpriteGPULayer 的 startStandAloneRender），再直接出 draw
    renderer.renderNodes.finishBatch();
    renderer.drawInstancedArrays(
      drawingContext,
      [],
      suite.program as Phaser.Renderer.WebGL.Wrappers.WebGLProgramWrapper,
      suite.vao as unknown as Phaser.Renderer.WebGL.Wrappers.WebGLVAOWrapper,
      0,
      4,
      self.count
    );
  }

  public renderCanvas(): void {
    // Canvas 渲染器不支持（本项目仅 WebGL；保持空实现防崩）
  }

  public destroy(): void {
    this.programManager?.destroy?.();
    this.programManager = null;
    this.instanceLayout = null;
    this.f32 = null;
    this.u32 = null;
    super.destroy();
  }
}
