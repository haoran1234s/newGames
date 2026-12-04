'use strict';

const WIDTH = 862;
const HEIGHT = 1825;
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
  const fragment = shader(gl.FRAGMENT_SHADER, prefix + `
    precision mediump float;
    ${modern ? 'in' : 'varying'} vec2 uv;
    ${modern ? 'out vec4 pixel;' : ''}
    uniform sampler2D cover;
    uniform float progress;
    void main() {
      vec4 art = ${modern ? 'texture' : 'texture2D'}(cover, uv);
      vec2 p = uv * vec2(862.0, 1825.0);
      float start = 171.0;
      float stop = start + 524.0 * progress;
      float d = length(p - vec2(clamp(p.x, start, stop), 1390.0));
      float amount = (1.0 - smoothstep(19.0, 20.0, d)) * step(0.001, progress);
      ${modern ? 'pixel' : 'gl_FragColor'} = mix(art, vec4(1.0, 0.48, 0.54, 1.0), amount);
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
  if (!ready) return;
  const k = Math.min(w / WIDTH, h / HEIGHT);
  const cw = Math.round(WIDTH * k);
  const ch = Math.round(HEIGHT * k);
  gl.viewport(Math.round((w - cw) / 2), Math.round((h - ch) / 2), cw, ch);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(uniform, progress);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.disableVertexAttribArray(position);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.useProgram(null);
  gl.viewport(0, 0, w, h);
}

function start(alpha, antialias, useWebgl2) {
  const id = ++generation;
  const surface = window.canvas;
  const options = { alpha: alpha === 'true', antialias: antialias !== 'false' };
  const modern = useWebgl2 === 'true' && surface.getContext('webgl2', options);
  window.WebGL2RenderingContext = Boolean(modern);
  gl = modern || surface.getContext('webgl', options);
  progress = 0;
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
