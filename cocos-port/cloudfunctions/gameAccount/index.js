'use strict';

const { createHash } = require('node:crypto');
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const commands = db.command;
const accounts = db.collection('game_accounts');

const MAX_SCORE = 1_000_000_000;
const TOP_LIMIT = 20;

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
  let rank = 1;
  const rows = data.map((entry, i) => {
    if (i > 0 && entry.score !== data[i - 1].score) rank = i + 1;
    const isSelf = entry._id === id;
    return { name: isSelf ? '我' : `玩家 ${entry._id.slice(0, 6).toUpperCase()}`, score: entry.score, rank, isSelf };
  });
  if (!account?.score) return { rows, self: null };
  const selfRow = rows.find(row => row.isSelf && row.score === account.score);
  const selfRank = selfRow?.rank ?? ((await accounts.where({ score: commands.gt(account.score) }).count()).total + 1);
  return { rows, self: { score: account.score, rank: selfRank } };
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) throw new Error('Missing WeChat identity');
  const id = createHash('sha256').update(OPENID).digest('hex').slice(0, 32);
  switch (event.action) {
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
