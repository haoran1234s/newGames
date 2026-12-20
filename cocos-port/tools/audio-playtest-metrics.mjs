import { readFileSync } from 'node:fs';
import { critical } from './audio-playtest-timeline.mjs';

// 从离线乐谱读取实际 voicing（包括附加音），不导入会启动浏览器的生成器。
const score = readFileSync(new URL('render-music.mjs', import.meta.url), 'utf8');
const chordNotes = Object.fromEntries([...score.matchAll(/\b([A-G]m?) = (\[[\d, ]+\])/g)]
  .map(([, key, notes]) => [key, JSON.parse(notes)]));
const chords = score.match(/const chords = \[([^\]]+)\]/)[1].split(/,\s*/);
const bar = 4 * 60 / Number(score.match(/const beat = 60 \/ (\d+)/)[1]);
if (chords.some(k => !chordNotes[k]) || !bar) throw Error('未知乐谱格式');

// 按真实指数衰减包络估计可闻区间，排除停振前趋近 0.0001 的静音尾。
// 每个事件可有多个声部、多个不连续区间，重叠仍只算一层。
function notesOf(event, full) {
  if (full) {
    const end = event.clip?.end ?? event.t + Math.max(...event.notes.map(n => (n.when ?? 0) + n.dur));
    return [{ event, t: event.t, end }];
  }
  const result = [];
  for (const n of event.notes) {
    const vol = (n.vol ?? .16) * (event.level ?? event.clip?.volume ?? 1);
    const floor = 10 ** (-50 / 20);
    if (vol <= floor) continue;
    const dur = Math.max(.02, n.dur), attack = Math.min(n.attack ?? .008, dur * (n.noise ? .9 : .4));
    const t = event.t + (n.when ?? 0);
    const end = Math.min(event.clip?.end ?? Infinity, t + attack + (dur - attack) * Math.log(vol / floor) / Math.log(vol / .0001));
    if (end <= t) continue;
    // 去掉快速滑音、噪声、同起音的较弱倍频；木琴以弯音终点为准。
    let hz = n.f1 ?? n.f0;
    if (n.noise || Math.abs(12 * Math.log2(hz / n.f0)) >= 1 || event.notes.some(other =>
      !other.noise && other.vol > n.vol && other.when === n.when && [2, 4].some(k => Math.abs(n.f0 / other.f0 - k) < .13))) hz = null;
    result.push({ t, end, hz, event });
  }
  return result;
}

export function analyze(log, full = false) {
  const lost = Object.fromEntries(critical.map(name => [name,
    log.events.filter(e => e.name === name && (!e.played || e.clip?.cut != null)).length]));
  const notes = log.events.filter(e => e.played).flatMap(e => notesOf(e, full)).sort((a, b) => a.t - b.t);
  const hist = {}, windows = [], peaks = [], collisions = [], dissonance = [];
  const byEvent = new Map(), clashes = new Set();
  let max = 0, active = [], cursor = 0;
  for (const n of notes) {
    if (!n.hz) continue;
    const event = n.event, frame = log.frames[Math.floor(n.t * 60)];
    if (n.t >= log.musicStart && frame?.levels[0] > .001) {
      const chord = chords[Math.floor((n.t - log.musicStart) / bar) % chords.length];
      const midi = Math.round(69 + 12 * Math.log2(n.hz / 440));
      const intervals = chordNotes[chord].map(x => (midi - x + 120) % 12);
      if (!intervals.includes(0) && intervals.some(i => [1, 6, 11].includes(i))) {
        dissonance.push({ t: n.t, name: event.name, hz: n.hz, chord });
      }
    }
    active = active.filter(other => other.end > n.t);
    for (const other of active) {
      if (event === other.event || Math.abs(12 * Math.log2(n.hz / other.hz)) >= 1) continue;
      const key = [event, other.event].map(e => log.events.indexOf(e)).sort().join(':');
      if (clashes.has(key)) continue;
      clashes.add(key);
      collisions.push({ t: n.t, names: [other.event.name, event.name], hz: [other.hz, n.hz] });
    }
    active.push(n);
  }
  for (let w = 0; w / 20 < log.duration; w++) {
    const expire = t => { for (const [event, end] of byEvent) if (end <= t) byEvent.delete(event); };
    expire(w / 20);
    let peak = { t: w / 20, names: [...byEvent.keys()].map(e => e.name) };
    while (cursor < notes.length && notes[cursor].t < (w + 1) / 20) {
      const { event, t, end } = notes[cursor++];
      expire(t);
      byEvent.set(event, Math.max(byEvent.get(event) ?? 0, end));
      if (byEvent.size > peak.names.length) peak = { t, names: [...byEvent.keys()].map(e => e.name) };
    }
    const count = peak.names.length;
    hist[count] = (hist[count] ?? 0) + 1;
    windows.push(count);
    if (count > max) { max = count; peaks.length = 0; }
    if (count === max) peaks.push(peak);
  }
  return { max, hist, peaks, windows, collisions, dissonance, lost };
}
