'use strict';

const KEY = 'tuanzi_progress_v1';
const canvas = wx.getSharedCanvas();
const ctx = canvas.getContext('2d');
const PAPER = '#FFFDF7';
const INK = '#5A3D31';
const STEP = 64;
const ROW = 57;
let rows = [];
let scroll = 0;
let shown = false;
let status = '';
let request = 0;

function draw() {
  const { width, height } = canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  if (status || !rows.length) {
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(status || '暂无参与排行的微信好友', width / 2, height / 2);
    return;
  }
  const first = Math.floor(scroll / STEP);
  const end = Math.min(rows.length, Math.ceil((scroll + height) / STEP));
  for (let i = first; i < end; i++) {
    const { nickname, level, stars } = rows[i];
    const y = i * STEP - scroll;
    ctx.fillStyle = i % 2 ? '#FFF6E9' : '#F0F9ED';
    ctx.fillRect(0, y, width, ROW);
    ctx.fillStyle = INK;
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), 23, y + ROW / 2);
    ctx.textAlign = 'left';
    ctx.fillText(nickname, 47, y + ROW / 2, 132);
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
  scroll = Math.max(0, Math.min(rows.length * STEP - canvas.height, next));
}

function load() {
  const current = ++request;
  wx.getFriendCloudStorage({
    keyList: [KEY],
    success: ({ data }) => {
      if (current !== request || !shown) return;
      rows = (Array.isArray(data) ? data : []).map(readRow).filter(Boolean);
      rows.sort((a, b) => b.level - a.level || b.stars - a.stars);
      status = '';
      move(scroll);
      draw();
    },
    fail: () => {
      if (current !== request || !shown) return;
      if (!rows.length) status = '微信好友榜暂不可用，请稍后重试';
      draw();
    },
  });
}

wx.onMessage(message => {
  switch (message.type) {
    case 'show':
      shown = true;
      rows = [];
      scroll = 0;
      status = '正在加载微信好友榜…';
      draw();
      load();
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
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      break;
  }
});
