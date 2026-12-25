'use strict';

const { createHash, randomBytes, randomInt } = require('node:crypto');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const commands = db.command;
const accounts = db.collection('game_accounts');

const MAX_SCORE = 1_000_000_000;
const TOP_LIMIT = 20;
const NAME_LIMIT = 12;
const PROFILE_NAME_PARTS = [
  ['星光', '酥酥', '奶盖', '焦糖', '软绵绵', '柴犬', '暖呼呼的', '迷路的', '追月亮的', '今晚追月亮的'],
  ['火龙果', '草莓', '波波', '羊', '丸子', '海盐芝士', '小熊', '云朵', '蘑菇', '汽水'],
];
const DOLL_IDS = [
  'cat', 'rabbit', 'bear', 'strawberry', 'shiba', 'unicorn', 'sheep', 'mouse', 'blueberry', 'cheese', 'pig', 'potato',
  'avocado', 'octopus', 'corn', 'chocolate', 'tomato', 'watermelon', 'onion', 'carrot', 'cucumber', 'eggplant', 'donut',
  'cookie', 'pineapple', 'pomegranate', 'tangyuan', 'matcha', 'persimmon', 'mushroom', 'durian', 'melon', 'lotus',
  'pumpkin', 'broccoli', 'kiwi', 'octopus2', 'chestnut', 'coconut',
];
const users = () => db.collection('users');
const VISIT_TTL = 72 * 60 * 60 * 1000;
const VISIT_LIMIT = 20;
const ISLAND_ZONES = ['strawberry', 'dessert', 'apartment', 'mushroom', 'spring'];

// 只接受可展示的枚举与款式，额外上传的姓名、房客编号、背包和存档都不会公开。
function publicIsland(scene) {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return null;
  const { theme, decor, zones, dolls } = scene;
  if (![0, 1, 2].includes(theme) || !Array.isArray(decor) || decor.length !== 3
    || !Array.isArray(zones) || zones.length < 1 || zones.length > ISLAND_ZONES.length
    || !Array.isArray(dolls) || dolls.length > 5) return null;
  if (![...decor].every(n => Number.isInteger(n) && n >= 0 && n <= 4)
    || ![...zones].every(zone => ISLAND_ZONES.includes(zone)) || new Set(zones).size !== zones.length
    || ![...dolls].every(doll => DOLL_IDS.includes(doll))) return null;
  return { theme, decor: [...decor], zones: [...zones], dolls: dolls.length ? [...dolls] : ['cat'] };
}

function publicNote({ sticker, host, guest, at }) {
  return { sticker, host, guest, at };
}

const visitDigest = value => createHash('sha256').update(value).digest('hex');

async function createVisit(id, input) {
  const scene = publicIsland(input);
  if (!scene) return { error: 'INVALID_ISLAND' };
  await login(id);
  const token = randomBytes(16).toString('hex');
  const expires = Date.now() + VISIT_TTL;
  // 每人只有一张有效卡。更换邀请只覆盖展示内容，过去的合影仍在留言板。
  const { stats } = await users().where({ _id: id }).update({ data: {
    visitHash: visitDigest(token), visitExpires: expires, visitScene: commands.set(scene), visitVersion: 0,
  } });
  return stats.updated === 1 ? { token, expires } : { error: 'VISIT_UNAVAILABLE' };
}

async function visitIsland(id, event, leave) {
  const { token, guest, sticker } = event;
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) return { error: 'VISIT_EXPIRED' };
  if (leave && (!DOLL_IDS.includes(guest) || ![0, 1, 2, 3].includes(sticker))) return { error: 'INVALID_NOTE' };
  const visitHash = visitDigest(token);
  const visitor = visitDigest(token + id);
  const { data } = await users().where({ visitHash, visitExpires: commands.gt(Date.now()) }).limit(1)
    .field(leave ? { _id: true } : { _id: true, visitScene: true, visitNotes: true }).get();
  const owner = data[0];
  if (!owner) return { error: 'VISIT_EXPIRED' };
  if (!leave) {
    const scene = publicIsland(owner.visitScene);
    if (!scene) return { error: 'VISIT_EXPIRED' };
    const prior = owner.visitNotes?.find(n => n.visitor === visitor);
    if (event.details && prior) return { scene, photo: publicNote(prior) };
    return { scene };
  }
  if (owner._id === id) return { error: 'VISIT_SELF' };
  await login(id);
  // 事务中重新检查原卡，防止查到岛主后发生换卡、撤回或并发留言。两份合影一起提交。
  const response = await db.runTransaction(async transaction => {
    const profiles = transaction.collection('users');
    const hostRef = profiles.doc(owner._id), guestRef = profiles.doc(id);
    const { data: island } = await hostRef.get();
    if (island?.visitHash !== visitHash || !(island.visitExpires > Date.now())) return { error: 'VISIT_EXPIRED' };
    const scene = publicIsland(island.visitScene);
    if (!scene) return { error: 'VISIT_EXPIRED' };
    const notes = island.visitNotes ?? [];
    const prior = notes.find(n => n.visitor === visitor);
    if (!prior && island.visitVersion >= VISIT_LIMIT) return { error: 'VISIT_FULL' };
    const { data: profile } = await guestRef.get();
    const sent = profile.visitSent ?? [];
    const note = prior ? publicNote(prior) : { host: scene.dolls[0], guest, sticker, at: Date.now() };
    // 分开限制收发箱容量，避免送出合影挤掉当前卡的留言去重记录。
    if (!prior) await hostRef.update({ data: {
      visitNotes: [{ ...note, visitor }, ...notes].slice(0, VISIT_LIMIT),
      visitVersion: island.visitVersion + 1,
    } });
    if (!sent.some(n => n.visitor === visitor)) await guestRef.update({ data: {
      visitSent: [{ ...note, visitor }, ...sent].slice(0, VISIT_LIMIT),
    } });
    return event.details ? { note, repeated: !!prior } : { note };
  });
  return response.result ?? response;
}

async function myVisits(id, details) {
  const { data } = await users().where({ _id: id }).limit(1)
    .field({ visitNotes: true, visitExpires: true, visitSent: true }).get();
  const owner = data[0];
  const notes = (owner?.visitNotes ?? []).map(publicNote);
  if (details) {
    for (const entry of owner?.visitSent ?? []) notes.push({ ...publicNote(entry), sent: true });
    notes.sort((a, b) => b.at - a.at);
  }
  return {
    expires: owner?.visitExpires > Date.now() ? owner.visitExpires : 0,
    notes: notes.slice(0, VISIT_LIMIT),
  };
}

function randomName(previous) {
  const [prefixes, subjects] = PROFILE_NAME_PARTS;
  const names = prefixes.flatMap(prefix => subjects.map(subject => prefix + subject)).filter(name => name !== previous);
  return names[randomInt(names.length)];
}

function publicProfile({ _id, nickname, avatar, avatarId, starterAvatarId, nameSource }) {
  avatarId ??= DOLL_IDS[parseInt(_id.slice(0, 8), 16) % DOLL_IDS.length];
  return { nickname, avatar, avatarId, starterAvatarId: starterAvatarId ?? avatarId, nameSource };
}

async function findProfile(id) {
  const { data } = await users().where({ _id: id }).limit(1).get();
  return data[0];
}

async function login(id) {
  const existing = await findProfile(id);
  if (existing) return publicProfile(existing);
  const now = db.serverDate();
  const nickname = randomName();
  const starterAvatarId = DOLL_IDS[randomInt(DOLL_IDS.length)];
  const data = { _id: id, nickname, avatar: null, avatarId: starterAvatarId, starterAvatarId,
    nameSource: 'random', createdAt: now, updatedAt: now };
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
  if ('avatarId' in event) {
    const { avatarId } = event;
    if (!DOLL_IDS.includes(avatarId)) return { error: 'INVALID_AVATAR' };
    const account = await find(id, { snapshot: true });
    let best;
    try { best = JSON.parse(account?.snapshot?.values?.tt_garden ?? 'null')?.best; } catch { /* 旧存档没有可用图鉴 */ }
    const current = await login(id);
    if (avatarId !== current.starterAvatarId && avatarId !== current.avatarId && account) {
      const unlocked = best && typeof best === 'object' && !Array.isArray(best)
        && Number.isInteger(best[avatarId]) && best[avatarId] >= 3;
      if (!unlocked) return { error: 'AVATAR_LOCKED' };
    }
    await users().where({ _id: id }).update({ data: {
      avatarId, starterAvatarId: current.starterAvatarId, avatar: null, updatedAt: db.serverDate(),
    } });
    return { profile: publicProfile(await findProfile(id)) };
  }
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
  await users().where({ _id: id }).update({ data: {
    nickname, nameSource, ...(nameSource === 'wechat' ? { avatar } : {}), updatedAt: db.serverDate(),
  } });
  return { profile: publicProfile(await findProfile(id)) };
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
      .field({ _id: true, nickname: true, avatarId: true }).get();
    for (const profile of names) if (profile.nickname) profiles.set(profile._id, publicProfile(profile));
  } catch { /* 旧版云环境未建立用户集合时仍可读榜单 */ }
  let rank = 1;
  const rows = data.map((entry, i) => {
    if (i > 0 && entry.score !== data[i - 1].score) rank = i + 1;
    const isSelf = entry._id === id;
    const profile = profiles.get(entry._id);
    return { name: profile?.nickname ?? (isSelf ? '我' : `玩家 ${entry._id.slice(0, 6).toUpperCase()}`),
      score: entry.score, rank, isSelf, ...(profile ? { avatarId: profile.avatarId } : {}) };
  });
  if (!account?.score) return { rows, self: null };
  const selfRow = rows.find(row => row.isSelf && row.score === account.score);
  const selfRank = selfRow?.rank ?? ((await accounts.where({ score: commands.gt(account.score) }).count()).total + 1);
  return { rows, self: { score: account.score, rank: selfRank, ...(profiles.has(id) ? { name: profiles.get(id).nickname } : {}) } };
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) throw new Error('Missing WeChat identity');
  const id = createHash('sha256').update(OPENID).digest('hex').slice(0, 32);
  switch (event.action) {
    case 'createVisit':
      return createVisit(id, event.scene);
    case 'readVisit':
      return visitIsland(id, event, false);
    case 'leaveVisit':
      return visitIsland(id, event, true);
    case 'myVisits':
      return myVisits(id, event.details);
    case 'closeVisit':
      await users().where({ _id: id }).update({ data: {
        visitHash: '', visitExpires: 0, visitScene: commands.set(null), visitVersion: 0,
      } });
      return { closed: true };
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
