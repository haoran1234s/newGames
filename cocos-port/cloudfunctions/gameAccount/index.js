'use strict';

const { createHash, randomInt } = require('node:crypto');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const commands = db.command;
const accounts = db.collection('game_accounts');

const MAX_SCORE = 1_000_000_000;
const TOP_LIMIT = 20;
const NAME_LIMIT = 12;
const NAME_STYLES = ['软糯的', '奶呼呼的', '甜滋滋的', '迷路的', '追月亮的', '冒泡的', '爱发呆的', '裹着云朵的'];
const NAME_FLAVORS = ['抹茶', '草莓布丁', '豆沙', '芋泥波波', '蜂蜜', '海盐芝士', '蜜桃', '焦糖曲奇'];
const users = () => db.collection('users');

function randomName(previous) {
  const names = NAME_STYLES.flatMap(style => NAME_FLAVORS.map(flavor => `${style}${flavor}团子`))
    .filter(name => name !== previous);
  return names[randomInt(names.length)];
}

function publicProfile({ nickname, avatar, nameSource }) {
  return { nickname, avatar, nameSource };
}

async function findProfile(id) {
  const { data } = await users().where({ _id: id }).limit(1).get();
  return data[0];
}

async function login(id) {
  const existing = await findProfile(id);
  if (existing) return publicProfile(existing);
  const now = db.serverDate();
  const data = { _id: id, nickname: randomName(), avatar: null, nameSource: 'random', createdAt: now, updatedAt: now };
  try {
    await users().add({ data });
    return publicProfile(data);
  } catch (error) {
    const concurrent = await findProfile(id);
    if (concurrent) return publicProfile(concurrent);
    throw error;
  }
}

async function updateProfile(id, openid, event) {
  const { nameSource } = event;
  if (nameSource !== 'random' && nameSource !== 'custom' && nameSource !== 'wechat') {
    return { error: 'INVALID_NAME' };
  }
  let nickname;
  let avatar = null;
  if (nameSource !== 'random') {
    const input = event.nickname;
    if (typeof input !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(input)) return { error: 'INVALID_NAME' };
    nickname = input.trim();
    if (!nickname || Array.from(nickname).length > NAME_LIMIT) return { error: 'INVALID_NAME' };
    if (nameSource === 'wechat') {
      if (nickname === '微信用户') return { error: 'WECHAT_PLACEHOLDER' };
      if (typeof event.avatar === 'string' && event.avatar.length <= 512
        && /^https:\/\/(?:thirdwx\.qlogo\.cn|wx\.qlogo\.cn)\/[^\s]+$/i.test(event.avatar)) avatar = event.avatar;
    }
    try {
      const check = await cloud.openapi.wxa.game.contentSpam.msgSecCheck({
        openid, version: 2, scene: 1, content: nickname,
      });
      if (!check || (check.errCode ?? check.errcode ?? 0) !== 0 || !check.result?.suggest) {
        return { error: 'MODERATION_UNAVAILABLE' };
      }
      if (check.result.suggest !== 'pass') return { error: 'NAME_REJECTED' };
    } catch {
      return { error: 'MODERATION_UNAVAILABLE' };
    }
  }
  const current = await login(id);
  if (nameSource === 'random') nickname = randomName(current.nickname);
  if (nameSource !== 'wechat') avatar = current.avatar;
  const profile = { nickname, avatar, nameSource };
  await users().where({ _id: id }).update({ data: { ...profile, updatedAt: db.serverDate() } });
  return { profile };
}

async function find(id, fields) {
  let query = accounts.where({ _id: id }).limit(1);
  if (fields) query = query.field(fields);
  const { data } = await query.get();
  return data[0];
}

function validateSnapshot(snapshot) {
  if (!snapshot || !Number.isSafeInteger(snapshot.modified) || snapshot.modified < 0
    || !snapshot.values || typeof snapshot.values !== 'object' || Array.isArray(snapshot.values)) {
    throw new Error('Invalid snapshot');
  }
  const entries = Object.entries(snapshot.values);
  if (entries.length > 64 || entries.some(([key, value]) => !/^tt_[a-zA-Z0-9_]{1,45}$/.test(key) || typeof value !== 'string')
    || Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 512 * 1024) {
    throw new Error('Invalid snapshot contents');
  }
  const score = Number(snapshot.values.tt_cloud_best_score ?? 0);
  if (!Number.isSafeInteger(score) || score < 0 || score > MAX_SCORE) throw new Error('Invalid score');
  return score;
}

async function writeSave(id, revision, snapshot) {
  if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid revision');
  const score = validateSnapshot(snapshot);
  const data = { snapshot, score, revision: revision + 1 };
  if (revision !== 0) {
    const { stats } = await accounts.where({ _id: id, revision }).update({
      data: { ...data, snapshot: commands.set(snapshot) },
    });
    return { written: stats.updated === 1 };
  }
  try {
    await accounts.add({ data: { _id: id, ...data } });
    return { written: true };
  } catch (error) {
    if (await find(id, { _id: true })) return { written: false };
    throw error;
  }
}

async function getGlobalRank(id) {
  const [{ data }, account] = await Promise.all([
    accounts.where({ score: commands.gt(0) }).orderBy('score', 'desc').limit(TOP_LIMIT).field({ _id: true, score: true }).get(),
    find(id, { _id: true, score: true }),
  ]);
  const ids = [...new Set([...data.map(row => row._id), id])];
  const profiles = new Map();
  try {
    const { data: names } = await users().where({ _id: commands.in(ids) }).limit(ids.length)
      .field({ _id: true, nickname: true }).get();
    for (const { _id, nickname } of names) if (nickname) profiles.set(_id, nickname);
  } catch { /* 旧版云环境未建立用户集合时仍可读榜单 */ }
  let rank = 1;
  const rows = data.map((entry, i) => {
    if (i > 0 && entry.score !== data[i - 1].score) rank = i + 1;
    const isSelf = entry._id === id;
    return { name: profiles.get(entry._id) ?? (isSelf ? '我' : `玩家 ${entry._id.slice(0, 6).toUpperCase()}`), score: entry.score, rank, isSelf };
  });
  if (!account?.score) return { rows, self: null };
  const selfRow = rows.find(row => row.isSelf && row.score === account.score);
  const selfRank = selfRow?.rank ?? ((await accounts.where({ score: commands.gt(account.score) }).count()).total + 1);
  return { rows, self: { score: account.score, rank: selfRank, ...(profiles.has(id) ? { name: profiles.get(id) } : {}) } };
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) throw new Error('Missing WeChat identity');
  const id = createHash('sha256').update(OPENID).digest('hex').slice(0, 32);
  switch (event.action) {
    case 'login':
      return { profile: await login(id) };
    case 'updateProfile':
      return updateProfile(id, OPENID, event);
    case 'readSave': {
      const account = await find(id);
      return account ? { revision: account.revision, snapshot: account.snapshot } : { revision: 0, snapshot: null };
    }
    case 'writeSave':
      return writeSave(id, event.revision, event.snapshot);
    case 'getGlobalRank':
      return getGlobalRank(id);
    default:
      throw new Error('Unknown action');
  }
};
