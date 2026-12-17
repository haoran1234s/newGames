'use strict';

// 750×1334 素材与 Cocos 的 375×667 设计区居中对齐。
const WIDTH = 750;
const HEIGHT = 1334;
const COVER = 'tuanzi-first-screen.jpg';
let gl;
let program;
let buffer;
let texture;
let uniform;
let position;
let ready = false;
let progress = 0;
let generation = 0;
let frameId;
let motion;
let startedAt;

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
  // 填充 tuanzi-first-screen.jpg 中的凹陷焦糖进度槽（2x 坐标 x:86..538, y:1070..1104，圆角半径 17px）
  // 带斜纹糖果光带与顶部果冻高光，引擎启动阶段推进至 30%，随后无缝移交给 Cocos LoadingScreen(0.30) 继续推进至 100%
  const fragment = shader(gl.FRAGMENT_SHADER, prefix + `
    precision mediump float;
    ${modern ? 'in' : 'varying'} vec2 uv;
    ${modern ? 'out vec4 pixel;' : ''}
    uniform sampler2D cover;
    uniform float progress;
    uniform vec2 coverScale;
    uniform vec4 motion;
    // 羽化只落在切片周围的天空/水面，标题、角色内部与进度条不拉伸。
    float region(vec2 p, vec2 center, vec2 halfSize, vec2 edge) {
      vec2 fade = smoothstep(halfSize, halfSize + edge, abs(p - center));
      return (1.0 - fade.x) * (1.0 - fade.y);
    }
    void main() {
      vec2 artUV = (uv - 0.5) * coverScale + 0.5;
      vec2 size = vec2(750.0, 1334.0);
      vec2 p = artUV * size;
      vec2 offset = vec2(0.0);
      if (p.y > 311.0 && p.y < 600.0) {
        offset += motion.xy * region(p, vec2(154.0, 390.0), vec2(66.0, 74.0), vec2(32.0, 5.0));
        offset += motion.zw * region(p, vec2(487.0, 455.0), vec2(90.0, 131.0), vec2(28.0, 12.0));
        offset -= motion.xy * region(p, vec2(692.0, 377.0), vec2(31.0, 34.0), vec2(16.0, 20.0));
      } else if (p.y >= 600.0 && p.y < 840.0) {
        offset.y = motion.w * (
          region(p, vec2(272.0, 745.0), vec2(35.0, 41.0), vec2(16.0)) -
          region(p, vec2(401.0, 665.0), vec2(32.0), vec2(16.0)) +
          region(p, vec2(563.0, 722.0), vec2(38.0), vec2(16.0)) -
          region(p, vec2(375.0, 774.0), vec2(40.0, 32.0), vec2(16.0)));
      }
      vec4 art = ${modern ? 'texture' : 'texture2D'}(cover, artUV - offset / size);
      // 超出主画面的部分柔和过渡到天空或云霞，避免把最后一行纹理拉成条纹。
      if (artUV.y < 0.0 || artUV.y > 1.0) {
        float height = abs(artUV.y - 0.5) - 0.5;
        float x = artUV.x;
        vec3 sky = mix(vec3(1.0, 0.95, 0.73), vec3(0.27, 0.77, 0.89),
          smoothstep(0.0, 0.66, x + height * 2.05));
        vec3 clouds = mix(vec3(1.0, 0.86, 0.82), vec3(0.91, 0.69, 0.78),
          smoothstep(0.0, 1.0, height * 4.3 + x * 0.3));
        vec3 edge = artUV.y < 0.0 ? sky : clouds;
        ${modern ? 'pixel' : 'gl_FragColor'} = vec4(mix(art.rgb, edge, smoothstep(0.0, 0.065, height)), 1.0);
        return;
      }
      if (artUV.x < 0.0 || artUV.x > 1.0) {
        ${modern ? 'pixel' : 'gl_FragColor'} = art;
        return;
      }
      float barP = 0.04 + 0.26 * clamp(progress, 0.0, 1.0);
      float start = 103.0;
      float stop = start + 418.0 * barP;
      float d = length(p - vec2(clamp(p.x, start, stop), 1087.0));
      float mask = (1.0 - smoothstep(15.5, 17.0, d)) * step(0.001, progress);
      float vGrad = clamp((p.y - 1070.0) / 34.0, 0.0, 1.0);
      vec3 baseCol = mix(vec3(1.0, 0.678, 0.725), vec3(0.89, 0.275, 0.376), vGrad);
      float stripe = step(0.5, fract((p.x + p.y) / 36.0));
      vec3 candyCol = mix(baseCol, vec3(1.0, 0.992, 0.969), stripe * 0.16);
      float sheen = (1.0 - smoothstep(4.0, 8.0, abs(p.y - 1077.0))) * step(start - 12.0, p.x) * step(p.x, stop + 12.0);
      vec3 fillCol = mix(candyCol, vec3(1.0, 0.95, 0.96), sheen * 0.48);
      ${modern ? 'pixel' : 'gl_FragColor'} = mix(art, vec4(fillCol, 1.0), mask);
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
  motion = gl.getUniformLocation(program, 'motion');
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
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(uniform, progress);
  const a = startedAt == null ? 0 : ((Date.now() - startedAt) % 4000) * Math.PI / 2000;
  const sway = Math.sin(a);
  const bob = Math.sin(a * 2);
  gl.uniform4f(motion, 10 * sway, 2 * bob, 16 * sway, 3 * bob);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.disableVertexAttribArray(position);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.useProgram(null);
  gl.viewport(0, 0, w, h);
}

function animate(id) {
  if (typeof requestAnimationFrame !== 'function' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  startedAt = Date.now();
  let last = startedAt;
  function tick() {
    if (generation !== id || !ready) return;
    const now = Date.now();
    if (now - last >= 32) {
      draw();
      last = now;
    }
    frameId = requestAnimationFrame(tick);
  }
  frameId = requestAnimationFrame(tick);
}

function start(alpha, antialias, useWebgl2) {
  const id = ++generation;
  const surface = window.canvas;
  const info = typeof wx !== 'undefined' && typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : null;
  if (info && info.windowWidth > 0 && info.windowHeight > 0) {
    const dpr = Math.max(1, Math.min(3, info.pixelRatio || 1));
    const width = Math.round(info.windowWidth * dpr);
    const height = Math.round(info.windowHeight * dpr);
    if (surface.width !== width) surface.width = width;
    if (surface.height !== height) surface.height = height;
  }
  // 务必保留 stencil: true，确保微信小游戏内排行/进度条裁剪蒙版正常生效
  const options = { alpha: alpha === 'true', antialias: antialias !== 'false', stencil: true };
  const modern = useWebgl2 === 'true' && surface.getContext('webgl2', options);
  window.WebGL2RenderingContext = Boolean(modern);
  gl = modern || surface.getContext('webgl', options);
  progress = 0.02;
  draw();
  if (!gl || !setup(Boolean(modern))) return Promise.resolve();
  return new Promise(resolve => {
    const image = wx.createImage();
    const time = setTimeout(resolve, 450);
    image.onload = () => {
      if (id === generation && gl) {
        texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.bindTexture(gl.TEXTURE_2D, null);
        ready = true;
        draw();
        animate(id);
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

function setProgress(value) {
  progress = Math.max(progress, Math.min(1, Number(value) || 0));
  draw();
  return Promise.resolve();
}

function end() {
  generation++;
  if (frameId != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameId);
  frameId = startedAt = null;
  if (gl) {
    if (texture) gl.deleteTexture(texture);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
  }
  ready = false;
  gl = program = buffer = texture = null;
  return Promise.resolve();
}

module.exports = { start, setProgress, end };
