/** 团子抓抓乐 ·「水面跳跳糖」：node tools/render-music.mjs（Node 24 / Edge / FFmpeg） */
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { AUDIO_TIERS, evaluateAudio, measureAudio, normalizeAudioFile, resolveFfmpeg } from './normalize-audio.mjs';

const { openPage } = createRequire(import.meta.url)('../../claw-machine-demo/test/cdp.js');
const { rate, kbps, channels, maxTruePeak, targetLufs } = AUDIO_TIERS.bgm;
const beat = 60 / 120;
const tracks = ['pond', 'melody', 'rhythm'];

// 此函数整体送入 Edge；时间以拍为单位，音高用 MIDI，包络时长用秒。
async function render(track, rate, beat, seed) {
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const hz = n => 440 * 2 ** ((n - 69) / 12);
  const frames = 16 * 4 * beat * rate;
  const ctx = new OfflineAudioContext(1, frames + 2 * rate, rate);
  const bus = ctx.createGain();
  // Chromium 多路汇入时浮点累加顺序不固定；固定二叉树，让每个节点至多相加两个值。
  function mix(nodes, target) {
    if (nodes.length <= 2) {
      for (const node of nodes) node.connect(target);
      return;
    }
    const half = nodes.length >> 1;
    for (const group of [nodes.slice(0, half), nodes.slice(half)]) {
      const sum = ctx.createGain();
      mix(group, sum);
      sum.connect(target);
    }
  }
  const voices = [], returns = [bus];
  // 无反馈的暗色早反射；旋律另有一个附点八分回声，落在问答间隙。
  const room = ctx.createBiquadFilter();
  room.frequency.value = track === 'rhythm' ? 3500 : 1150;
  bus.connect(room);
  for (const [seconds, amount] of [[.034, .12], [.059, .08], [.097, .065], [.153, .04], [.375, track === 'melody' ? .12 : 0]]) {
    if (!amount) continue;
    const delay = ctx.createDelay(), send = ctx.createGain();
    delay.delayTime.value = seconds;
    send.gain.value = amount;
    room.connect(delay).connect(send);
    returns.push(send);
  }

  function envelope(source, at, length, attack, volume, decay, dest) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(volume, at + attack);
    g.gain.exponentialRampToValueAtTime(volume * decay, at + length * .8);
    g.gain.linearRampToValueAtTime(0, at + length);
    source.connect(g);
    if (dest) g.connect(dest);
    voices.push(dest ?? g);
    source.start(at);
    source.stop(at + length);
  }
  function tone(at, freq, length, attack, volume, decay, bend = 1) {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(freq * bend, at);
    if (bend !== 1) osc.frequency.exponentialRampToValueAtTime(freq, at + .04);
    envelope(osc, at, length, attack, volume, decay);
  }
  const noise = ctx.createBuffer(1, rate, rate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < rate; i++) samples[i] = random() * 2 - 1;
  function brush(at, center, length, volume) {
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    src.buffer = noise;
    src.playbackRate.value = .91 + .18 * random();
    filter.type = 'bandpass';
    filter.frequency.value = center;
    filter.Q.value = 1.2;
    envelope(src, at, length, .004, volume, .014, filter);
  }
  // 根音 / 紧密排列的中音和弦。第三句转向 IV–iii–ii–V，再回到主题。
  const C = [36, 55, 60, 64, 69], Am = [45, 57, 60, 64, 67];
  const F = [41, 53, 57, 60, 64], G = [43, 55, 59, 62, 69];
  const Em = [40, 55, 59, 64, 67], Dm = [38, 53, 57, 62, 65];
  const chords = [C, Am, F, G, C, Am, F, G, F, Em, Dm, G, C, Am, F, G];
  // A A' B A''。E–G–A / G–E 短钩，句末收短给操作音；B 句延长、上行再落回低区。
  // 每组为 [起拍, 音高, 占拍]，只用 C D E G A。
  const hook = [[0,64,.48],[.5,67,.46],[1,69,.89],[2.5,67,.45],[3,64,.66]];
  const answer = [[.5,60,.44],[1,64,.84],[2,69,.53],[2.5,67,.4],[3,64,.65]];
  const rise = [[0,64,.43],[.5,67,.44],[1,69,.82],[2,72,1.25]];
  const tune = [
    hook, answer, rise, [[0,69,.46],[.5,67,.9],[2,62,1.12]],
    hook, [[.5,60,.44],[1,64,.84],[2,69,.42],[2.5,72,1.1]],
    [[0,69,.8],[1.5,67,.48],[2,64,.42],[2.5,60,.84]], [[0,62,1],[1.5,67,.48],[2,62,.68],[3.5,64,.42]],
    [[0,69,1.35],[1.5,72,.46],[2,74,.83],[3,72,.64]], [[.5,67,1.28],[2,64,.86],[3,67,.66]],
    [[0,69,1.28],[1.5,72,.43],[2,69,.48],[2.5,64,.4],[3,62,.7]], [[0,67,1.54],[2.5,62,.43],[3,67,.72]],
    hook, answer, rise, [[0,74,.47],[.5,72,.44],[1,69,.8],[2,67,.69],[3,62,.53]],
  ];
  for (let bar = 0; bar < chords.length; bar++) {
    const [root, ...voicing] = chords[bar];
    // 八分反拍略后移，三轨共享同一摇摆网格。
    const time = pos => (4 * bar + pos + (pos % 1 === .5 ? .048 : 0)) * beat;
    if (track === 'pond') {
      for (const n of voicing) {
        tone(time(0), hz(n), 2.23, .18, .033, .52);
        tone(time(0), hz(n) * .996, 2.12, .29, .016, .48);
      }
      // 圆头贝斯：二次谐波让小喇叭也能听出根音，弱拍跳到五度/八度。
      for (const [pos, n, len, level] of [[0, root, .74, .17], [2, root + (bar % 2 ? 7 : 12), .47, .119], [3.5, root, .19, .082]]) {
        for (const [partial, weight] of [[1,1],[2,.56],[3,.18]]) {
          tone(time(pos), hz(n) * partial, len, .012, level * weight, .19, 1.015);
        }
      }
      const pattern = bar % 2 ? [2, 0, 1, 3, 2] : [0, 2, 1, 3, 2];
      for (const [i, pos] of [.5, 1, 1.5, 2.5, 3].entries()) {
        const f = hz(voicing[pattern[i]]), at = time(pos) + random() * .008;
        const level = (.9 + random() * .1) * (i % 2 ? .11 : .086);
        tone(at, f, .44, .005, level, .025);
        tone(at, f * 2, .22, .005, level * .31, .018);
        tone(at, f * 4.02, .087, .003, level * .094, .008);
      }
    } else if (track === 'melody') {
      for (const [pos, n, span] of tune[bar]) {
        const at = time(pos), f = hz(n), len = span * beat + .072;
        const level = (.94 + random() * .06) * (pos % 1 ? .137 : .165);
        // 口哨的轻微上滑与叠音，钟琴泛音只在槌头闪一下，不持续占用 1–3 kHz。
        tone(at, f, len, .025, level, .52, .978);
        tone(at, f * 1.004, len, .042, level * .19, .36);
        tone(at, f * 2, .23, .008, level * .16, .035);
        tone(at, f * 3.01, .115, .004, level * .072, .012);
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const at = time(i), off = time(i + .5);
        const kick = ctx.createOscillator();
        kick.frequency.setValueAtTime(148, at);
        kick.frequency.exponentialRampToValueAtTime(61, at + .055);
        kick.frequency.exponentialRampToValueAtTime(52, at + .28);
        envelope(kick, at, .31, .007, i % 2 ? .17 : .245, .025);
        tone(at, 124, .15, .007, .078, .024, 1.37);
        if (i % 2) {
          for (const ms of [0, 11, 23]) brush(at + .008 + ms / 1000, 1060 + ms * 80, ms === 23 ? .135 : .04, .265);
          tone(at + .01, 405, .105, .004, .084, .02, 1.07);
        }
        brush(at + .007, 5700, .061, .073);
        brush(off, 6600, .11, .136 + .026 * random());
        // 反拍闷音拨弦与沙锤成对，狂热拉起节奏轨时出现八分推进感。
        const f = hz(root + (i === 3 ? 19 : 12));
        tone(off, f, .174, .006, .114, .048);
        tone(off, 2 * f, .102, .004, .051, .037);
        if (bar % 4 === 3 && i >= 2) brush(time(i + .75), 4800, .064, .095);
      }
    }
  }
  // 保留完整小节，把超出 32s 的包络和空间尾音逐样本折回，而不是淡出重启。
  mix(voices, bus);
  mix(returns, ctx.destination);
  const pcm = (await ctx.startRendering()).getChannelData(0);
  for (let i = frames; i < pcm.length; i++) pcm[i - frames] += pcm[i];
  const bytes = new Uint8Array(pcm.buffer, 0, frames * 4);
  const parts = [];
  for (let i = 0; i < bytes.length; i += 16384) parts.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(parts.join(''));
}

function encode(name, input) {
  const dest = fileURLToPath(new URL(`../assets/game-art/audio/bgm/${name}.mp3`, import.meta.url));
  const write = db => execFileSync(resolveFfmpeg(), ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(rate),
    '-ac', String(channels), '-i', 'pipe:0', '-af', `volume=${db}dB`, '-c:a', 'libmp3lame', '-b:a', kbps,
    '-map_metadata', '-1', dest], { input });
  // 先测 MP3，再把 bgm 档建议增益施加到原 PCM，避免二次有损编码和前瞻限幅器引入延迟。
  write(0);
  const { gainDb } = evaluateAudio(measureAudio(dest), 'bgm');
  write(gainDb);
  const { after, changed } = normalizeAudioFile(dest, 'bgm');
  if (changed || after.truePeakDbtp == null || after.truePeakDbtp > maxTruePeak || Math.abs(after.integratedLufs - targetLufs) > .5) {
    throw new Error(`${name} 请调整合成电平：${JSON.stringify(after)}`);
  }
  console.log(`${name}: ${input.length / 4} samples, ${after.integratedLufs} LUFS, ${after.truePeakDbtp} dBTP`);
}

const page = await openPage('about:blank', { port: 9341 });
try {
  for (const name of tracks) {
    const data = await page.evaluate(`(${render.toString()})('${name}', ${rate}, ${beat}, 51027)`);
    encode(name, Buffer.from(data, 'base64'));
  }
} finally {
  page.close();
}
