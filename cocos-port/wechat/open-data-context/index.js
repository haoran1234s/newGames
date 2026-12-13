'use strict';

const KEY = 'tuanzi_progress_v1';
const canvas = wx.getSharedCanvas();
const ctx = canvas.getContext('2d');
const INK = '#5A3D31';
const STEP = 72;
const ROW = 62;
const ROW_TOP = 2;
const ROW_EDGE = 1.15;
const LABEL = 28;
const MAX_REMOTE_AVATARS = 64;
let rows = [];
let simulation = [];
let live = false;
let scroll = 0;
let shown = false;
let request = 0;
let selfName = '';
let selfOpenId = '';
let selfWxName = '';
let selfQueried = false;
const avatars = new Map();
const remoteAvatars = new Map();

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

function liveAvatar(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || typeof wx.createImage !== 'function') return null;
  if (!remoteAvatars.has(url)) {
    if (remoteAvatars.size >= MAX_REMOTE_AVATARS) {
      const oldest = remoteAvatars.keys().next().value;
      if (oldest !== undefined) remoteAvatars.delete(oldest);
    }
    const image = wx.createImage();
    remoteAvatars.set(url, null);
    image.onload = () => {
      remoteAvatars.set(url, image);
      if (shown && live) draw();
    };
    image.onerror = () => {
      remoteAvatars.delete(url);
    };
    image.src = url;
  }
  return remoteAvatars.get(url) || null;
}

function querySelf() {
  if (selfQueried || typeof wx.getUserInfo !== 'function') return;
  selfQueried = true;
  try {
    wx.getUserInfo({
      openIdList: ['selfOpenId'],
      success: res => {
        const info = Array.isArray(res && res.data) ? res.data[0] : null;
        if (!info) return;
        if (typeof info.openId === 'string') selfOpenId = info.openId;
        else if (typeof info.openid === 'string') selfOpenId = info.openid;
        if (typeof info.nickName === 'string') selfWxName = info.nickName;
        if (shown && live) draw();
      },
      fail: () => { selfQueried = false; },
    });
  } catch {
    selfQueried = false;
  }
}

function isSelfRow(row) {
  if (selfOpenId && row.openid && row.openid === selfOpenId) return true;
  if (selfWxName && row.nickname === selfWxName) return true;
  if (selfName && row.nickname === selfName) return true;
  return false;
}

function roundedPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function visibleRows() {
  const height = canvas.height - (live ? 0 : LABEL);
  return Math.max(0, 1 + Math.floor((height - ROW_TOP - ROW - ROW_EDGE / 2) / STEP));
}

function firstVisibleRow() {
  return Math.round(scroll / STEP);
}

function draw() {
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  const top = live ? 0 : LABEL;
  if (!live) {
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('本地模拟榜', width / 2, LABEL / 2);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, width, Math.max(0, height - top));
  ctx.clip();
  const first = firstVisibleRow();
  const end = Math.min(rows.length, first + visibleRows());
  for (let i = first; i < end; i++) {
    const row = rows[i];
    const { nickname, level, stars, avatarId, avatarUrl } = row;
    const rowIsSelf = live ? isSelfRow(row) : Boolean(row.isSelf);
    const y = top + (i - first) * STEP;
    const face = ctx.createLinearGradient(0, y, 0, y + ROW);
    face.addColorStop(0, '#FFFDF7');
    face.addColorStop(1, rowIsSelf ? '#BFE5DE' : '#F5EADB');
    roundedPath(3, y + ROW_TOP, width - 6, ROW, 14);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.strokeStyle = '#C5A182';
    ctx.lineWidth = ROW_EDGE;
    ctx.stroke();
    const avatar = live ? (avatarUrl ? liveAvatar(avatarUrl) : null) : simulationAvatar(avatarId);
    if (avatar) {
      if (live) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(36, y + ROW / 2, 17, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatar, 19, y + (ROW - 34) / 2, 34, 34);
        ctx.restore();
      } else {
        ctx.drawImage(avatar, 19, y + (ROW - 34) / 2, 34, 34);
      }
    }
    ctx.beginPath();
    ctx.arc(17, y + (avatar ? 16 : ROW / 2), 11, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF1CD';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), 17, y + (avatar ? 16 : ROW / 2));
    ctx.textAlign = 'left';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(nickname, avatar ? 62 : 37, y + ROW / 2, avatar ? 132 : 151);
    ctx.textAlign = 'right';
    ctx.font = '14px sans-serif';
    ctx.fillText(`第 ${level} 关 · ★ ${stars}`, width - 12, y + ROW / 2, 115);
  }
  ctx.restore();
}

function readRow(record) {
  try {
    const item = record.KVDataList.find(entry => entry.key === KEY);
    const { level, stars } = JSON.parse(item.value);
    if (!Number.isSafeInteger(level) || level < 1 || !Number.isSafeInteger(stars) || stars < 0) return null;
    const avatarUrl = typeof record.avatarUrl === 'string' && /^https?:\/\//i.test(record.avatarUrl) ? record.avatarUrl : '';
    const openid = typeof record.openid === 'string' ? record.openid : (typeof record.openId === 'string' ? record.openId : '');
    return { nickname: Array.from(record.nickname || '微信玩家').slice(0, 16).join(''), level, stars, avatarUrl, openid };
  } catch {
    return null;
  }
}

function move(next) {
  const maxScroll = Math.max(0, rows.length - Math.max(1, visibleRows())) * STEP;
  scroll = Math.max(0, Math.min(maxScroll, next));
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
      if (typeof message.selfName === 'string') selfName = message.selfName;
      simulation = Array.isArray(message.rows) ? message.rows : [];
      rows = simulation;
      live = false;
      scroll = 0;
      draw();
      querySelf();
      load();
      break;
    case 'simulation':
      if (typeof message.selfName === 'string') selfName = message.selfName;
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
        const prev = firstVisibleRow();
        move(scroll - message.pixels);
        if (firstVisibleRow() !== prev) draw();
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
