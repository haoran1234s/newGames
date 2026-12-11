'use strict';

// 750×1334 素材与 Cocos 的 375×667 设计区居中对齐。
const WIDTH = 750;
const HEIGHT = 1334;
const COVER = 'tuanzi-first-screen.jpg';
let gl;
let program;
let buffer;
let texture;
let progressTexture;
let uniform;
let position;
let ready = false;
let progress = 0;
let generation = 0;

function shader(type, text) {
  const result = gl.createShader(type);
  gl.shaderSource(result, text);
  gl.compileShader(result);
  if (gl.getShaderParameter(result, gl.COMPILE_STATUS)) return result;
  gl.deleteShader(result);
  return null;
}

function setup(modern) {
  const prefix = modern ? '#version 300 es\n' : '';
  const vertex = shader(gl.VERTEX_SHADER, prefix + `
    ${modern ? 'in' : 'attribute'} vec2 point;
    ${modern ? 'out' : 'varying'} vec2 uv;
    void main() {
      uv = vec2(point.x * 0.5 + 0.5, 0.5 - point.y * 0.5);
      gl_Position = vec4(point, 0.0, 1.0);
    }
  `);
  // 750×1334: x=102, y=966, w=474, h=56
  // 引擎启动阶段推进至 30%，随后无缝移交给 Cocos LoadingScreen(0.30) 继续推进至 100%
  const fragment = shader(gl.FRAGMENT_SHADER, prefix + `
    precision mediump float;
    ${modern ? 'in' : 'varying'} vec2 uv;
    ${modern ? 'out vec4 pixel;' : ''}
    uniform sampler2D cover;
    uniform sampler2D glyphs;
    uniform bool glyphsReady;
    uniform float progress;
    uniform vec2 coverScale;
    vec4 mark(vec2 pos, vec2 size, vec2 origin) {
      if (min(pos.x, pos.y) < 0.0 || any(greaterThanEqual(pos, size))) return vec4(0.0);
      return ${modern ? 'texture' : 'texture2D'}(glyphs, (pos + origin) / vec2(286.0, 81.0));
    }
    void main() {
      vec2 artUV = (uv - 0.5) * coverScale + 0.5;
      vec4 art = ${modern ? 'texture' : 'texture2D'}(cover, artUV);
      if (any(lessThan(artUV, vec2(0.0))) || any(greaterThan(artUV, vec2(1.0)))) {
        ${modern ? 'pixel' : 'gl_FragColor'} = art;
        return;
      }
      vec2 p = artUV * vec2(750.0, 1334.0);
      float w = 474.0 * 0.3 * clamp(progress, 0.0, 1.0);
      float r = min(28.0, w * 0.5);
      vec2 delta = abs(p - vec2(102.0 + w * 0.5, 994.0)) - vec2(w * 0.5 - r, 28.0 - r);
      float d = length(max(delta, 0.0)) + min(max(delta.x, delta.y), 0.0) - r;
      float mask = 1.0 - smoothstep(-0.5, 0.5, d);
      vec3 fillCol = mix(vec3(0.839, 0.953, 0.910), vec3(0.553, 0.796, 0.753), clamp((p.y-966.0)/56.0, 0.0, 1.0));
      art = mix(art, vec4(fillCol, 1.0), mask);
      if (glyphsReady) {
        float ratio = w / 474.0;
        vec4 paw = mark(p - vec2(115.0 + 438.0*ratio, 969.5), vec2(42.0,49.0), vec2(0.0,32.0));
        art = mix(art, vec4(paw.rgb, 1.0), paw.a);
        float n = floor(ratio * 100.0 + 0.5);
        float start = n < 10.0 ? 595.0 : 587.0;
        float i = floor((p.x-start)/18.0);
        float glyph = n < 10.0 ? (i == 0.0 ? n : 10.0)
          : (i == 0.0 ? floor(n/10.0) : i == 1.0 ? mod(n,10.0) : 10.0);
        if (i >= 0.0 && i < (n < 10.0 ? 2.0 : 3.0)) {
          vec4 text = mark(vec2(mod(p.x-start,18.0)+4.0,p.y-978.0), vec2(26.0,32.0), vec2(glyph*26.0,0.0));
          art = mix(art, vec4(text.rgb, 1.0), text.a);
        }
      }
      ${modern ? 'pixel' : 'gl_FragColor'} = art;
    }
  `);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return false;
  }
  program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  uniform = gl.getUniformLocation(program, 'progress');
  position = gl.getAttribLocation(program, 'point');
  buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return true;
}

function draw() {
  if (!gl) return;
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  gl.viewport(0, 0, w, h);
  gl.clearColor(1, 246 / 255, 233 / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (!ready || !w || !h) return;
  const k = Math.min(w / WIDTH, h / HEIGHT);
  gl.useProgram(program);
  gl.uniform2f(gl.getUniformLocation(program, 'coverScale'), w / (WIDTH * k), h / (HEIGHT * k));
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, progressTexture || texture);
  gl.uniform1i(gl.getUniformLocation(program, 'glyphs'), 1);
  gl.uniform1i(gl.getUniformLocation(program, 'glyphsReady'), progressTexture ? 1 : 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(uniform, progress);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.disableVertexAttribArray(position);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.useProgram(null);
  gl.viewport(0, 0, w, h);
}

function start(alpha, antialias, useWebgl2) {
  const id = ++generation;
  const surface = window.canvas;
  const info = typeof wx !== 'undefined' && wx.getWindowInfo?.();
  if (info?.windowWidth > 0 && info.windowHeight > 0) {
    const dpr = Math.max(1, Math.min(3, info.pixelRatio || 1));
    const width = Math.round(info.windowWidth * dpr);
    const height = Math.round(info.windowHeight * dpr);
    if (surface.width !== width) surface.width = width;
    if (surface.height !== height) surface.height = height;
  }
  const options = { alpha: alpha === 'true', antialias: antialias !== 'false', stencil: true };
  const modern = useWebgl2 === 'true' && surface.getContext('webgl2', options);
  window.WebGL2RenderingContext = Boolean(modern);
  gl = modern || surface.getContext('webgl', options);
  progress = 0.02;
  draw();
  if (!gl || !setup(Boolean(modern))) return Promise.resolve();
  const progressImage = wx.createImage();
  progressImage.onload = () => {
    if (id !== generation || !gl) return;
    progressTexture = uploadTexture(progressImage);
    draw();
  };
  progressImage.src = 'tuanzi-first-progress.png';
  return new Promise(resolve => {
    const image = wx.createImage();
    const time = setTimeout(resolve, 450);
    image.onload = () => {
      if (id === generation && gl) {
        texture = uploadTexture(image);
        ready = true;
        draw();
      }
      clearTimeout(time);
      resolve();
    };
    image.onerror = () => {
      clearTimeout(time);
      resolve();
    };
    image.src = COVER;
  });
}

function uploadTexture(image) {
  const result = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, result);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return result;
}

function setProgress(value) {
  progress = Math.max(progress, Math.min(1, Number(value) || 0));
  draw();
  return Promise.resolve();
}

function end() {
  generation++;
  if (gl) {
    if (texture) gl.deleteTexture(texture);
    if (progressTexture) gl.deleteTexture(progressTexture);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
  }
  ready = false;
  gl = program = buffer = texture = progressTexture = null;
  return Promise.resolve();
}

module.exports = { start, setProgress, end };
