'use strict';

const KEY = 'tuanzi_progress_v1';
const canvas = wx.getSharedCanvas();
const ctx = canvas.getContext('2d');
const PAPER = '#FFFDF7';
const INK = '#5A3D31';
const STEP = 64;
const ROW = 57;
const LABEL = 28;
let rows = [];
let simulation = [];
let live = false;
let scroll = 0;
let shown = false;
let request = 0;
const avatars = new Map();

function simulationAvatar(id) {
  if (typeof id !== 'string' || !/^[a-z]+[0-9]?$/.test(id) || typeof wx.createImage !== 'function') return;
  if (!avatars.has(id)) {
    const image = wx.createImage();
    avatars.set(id, null);
    image.onload = () => {
      avatars.set(id, image);
      if (shown && !live) draw();
    };
    image.src = `open-data-context/avatars/${id}-normal.png`;
  }
  return avatars.get(id);
}

function draw() {
  const { width, height } = canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  const top = live ? 0 : LABEL;
  if (!live) {
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('本地模拟榜', width / 2, LABEL / 2);
  }
  const first = Math.floor(scroll / STEP);
  const end = Math.min(rows.length, Math.ceil((scroll + height - top) / STEP));
  for (let i = first; i < end; i++) {
    const { nickname, level, stars, avatarId } = rows[i];
    const y = top + i * STEP - scroll;
    ctx.fillStyle = i % 2 ? '#FFF6E9' : '#F0F9ED';
    ctx.fillRect(0, y, width, ROW);
    ctx.fillStyle = INK;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), 23, y + ROW / 2);
    const avatar = !live && simulationAvatar(avatarId);
    if (avatar) ctx.drawImage(avatar, 45, y + (ROW - 30) / 2, 30, 30);
    ctx.textAlign = 'left';
    ctx.fillText(nickname, avatar ? 80 : 47, y + ROW / 2, avatar ? 113 : 132);
    ctx.textAlign = 'right';
    ctx.font = '14px sans-serif';
    ctx.fillText(`第 ${level} 关 · ★ ${stars}`, width - 12, y + ROW / 2, 115);
  }
}

function readRow(record) {
  try {
    const item = record.KVDataList.find(entry => entry.key === KEY);
    const { level, stars } = JSON.parse(item.value);
    if (!Number.isSafeInteger(level) || level < 1 || !Number.isSafeInteger(stars) || stars < 0) return null;
    return { nickname: Array.from(record.nickname || '微信玩家').slice(0, 16).join(''), level, stars };
  } catch {
    return null;
  }
}

function move(next) {
  scroll = Math.max(0, Math.min(rows.length * STEP - canvas.height + (live ? 0 : LABEL), next));
}

function load() {
  const current = ++request;
  const apply = entries => {
    if (current !== request || !shown) return;
    const hasData = entries.length > 0;
    if (!hasData && !live) return;
    if (live !== hasData) scroll = 0;
    live = hasData;
    rows = live ? entries : simulation;
    move(scroll);
    draw();
  };
  try {
    wx.getFriendCloudStorage({
      keyList: [KEY],
      success: ({ data }) => {
        const entries = (Array.isArray(data) ? data : []).map(readRow).filter(Boolean);
        entries.sort((a, b) => b.level - a.level || b.stars - a.stars);
        apply(entries);
      },
      fail: () => apply([]),
    });
  } catch {
    apply([]);
  }
}

wx.onMessage(message => {
  switch (message.type) {
    case 'show':
      shown = true;
      simulation = Array.isArray(message.rows) ? message.rows : [];
      rows = simulation;
      live = false;
      scroll = 0;
      draw();
      load();
      break;
    case 'simulation':
      if (shown && Array.isArray(message.rows)) {
        simulation = message.rows;
        if (!live) {
          rows = simulation;
          move(scroll);
          draw();
        }
      }
      break;
    case 'refresh':
      if (shown) load();
      break;
    case 'scroll':
      if (shown && Number.isFinite(message.pixels)) {
        const prev = scroll;
        move(scroll - message.pixels);
        if (scroll !== prev) draw();
      }
      break;
    case 'hide':
      shown = false;
      request++;
      rows = [];
      simulation = [];
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      break;
  }
});
