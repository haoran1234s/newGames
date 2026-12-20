// 整个函数在 Edge 执行。真实 Sfx 母带与录音母带独立压缩，末端才相加。
export async function render(log, files, uri, critical, tracks) {
  const { Sfx, VOICE_DUCK_GAIN } = await import(uri);
  const rate = 48000, length = Math.round(log.duration * rate);
  // 对局从已解锁的播放页进入。先让压缩器在静音输入下稳定，避免把
  // Chromium 启动时（尚无任何声音）的表头初始值算成对局过载。
  const pre = 3, skip = pre * rate;
  const ctx = new OfflineAudioContext(14, length + skip, rate);
  const buffers = {};
  await Promise.all(Object.entries(files).map(async ([key, data]) => {
    buffers[key] = await ctx.decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
  }));
  let synthComp, seed = log.seed;
  const original = window.AudioContext, random = Math.random;
  const create = ctx.createDynamicsCompressor.bind(ctx);
  ctx.createDynamicsCompressor = () => (synthComp = create());
  window.AudioContext = function () { return ctx; };
  const sfx = new Sfx({ getItem: () => null });
  window.AudioContext = original;
  synthComp.disconnect();
  const master = sfx.master, nominal = master.gain.value;
  const makeGain = (value = 1) => new GainNode(ctx, { gain: value, channelCountMode: 'explicit', channelCount: 2 });
  const synthKey = makeGain(), synthOther = makeGain(), keyMeter = makeGain(nominal);
  synthKey.connect(keyMeter);
  synthKey.connect(master);
  synthOther.connect(master);
  // OfflineAudioContext 排程时 currentTime 始终为 0，统一给两种乐器的 when 加绝对偏移。
  // 每个输出节点独立，防止某个振荡器的 onended 断开共享观测总线。
  const destFor = sfx.destFor.bind(sfx);
  sfx.destFor = pan => {
    const dest = destFor(pan);
    if (dest !== sfx.master) return dest;
    const local = makeGain();
    local.connect(dest);
    return local;
  };
  let offset;
  for (const key of ['tone', 'noise']) {
    const instrument = sfx[key].bind(sfx);
    sfx[key] = o => instrument({ ...o, when: offset + (o.when ?? 0) });
  }
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  try {
    for (const e of log.events) if (e.played && !e.clip) {
      sfx.master = critical.includes(e.name) ? synthKey : synthOther;
      offset = pre + e.t;
      sfx.synthLevel = e.level;
      sfx.synthesize(e.name, e.arg, e.pan);
    }
  } finally { Math.random = random; sfx.master = master; }

  const clipMaster = makeGain(log.clipMaster.gain), clipComp = create();
  for (const [k, v] of Object.entries(log.clipMaster.compressor)) clipComp[k].value = v;
  clipMaster.connect(clipComp);
  const bgm = makeGain(), hits = makeGain(), voice = makeGain();
  for (const bus of [bgm, hits, voice]) bus.connect(clipMaster);
  for (const [index, name] of tracks.entries()) {
    const source = ctx.createBufferSource(), gain = makeGain(0);
    source.buffer = buffers['bgm/' + name];
    source.loop = true;
    source.connect(gain).connect(bgm);
    let prev = 0;
    for (const f of log.frames) {
      const level = f.levels[index];
      if (level !== prev) gain.gain.setTargetAtTime(level, pre + f.t, .006);
      prev = level;
    }
    source.start(pre + log.musicStart);
    const stop = log.frames.find(f => f.state === 'end' && f.levels.every(x => x === 0));
    if (stop) source.stop(pre + stop.t);
  }
  function sample(rec, dest, pan = 0) {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffers[rec.key];
    gain.gain.value = rec.volume;
    if (rec.cut != null) {
      gain.gain.setValueAtTime(rec.volume, pre + rec.cut);
      gain.gain.linearRampToValueAtTime(.0001, pre + rec.cut + .012);
    }
    source.connect(gain);
    const bucket = Math.round(Math.max(-.65, Math.min(.65, pan)) * 20) / 20;
    if (bucket) gain.connect(new StereoPannerNode(ctx, { pan: bucket })).connect(dest);
    else gain.connect(dest);
    source.start(pre + rec.t);
    if (rec.cut != null) source.stop(pre + rec.end);
  }
  for (const e of log.events) if (e.clip) sample(e.clip, hits, e.pan);
  for (const rec of log.voices) sample(rec, voice);
  // 构建分段斜线，按下一次触发截断上一次回推；人声替换不重复降增益。
  for (const [param, base] of [[master.gain, nominal], [keyMeter.gain, nominal], [hits.gain, 1]]) {
    let end = 0;
    for (const rec of log.voices) {
      if (rec.t > end) {
        param.cancelAndHoldAtTime(pre + rec.t);
        param.linearRampToValueAtTime(base * VOICE_DUCK_GAIN, pre + rec.t + .02);
      }
      end = rec.cut ?? rec.end;
      param.cancelAndHoldAtTime(pre + end);
      param.linearRampToValueAtTime(base, pre + end + .12);
    }
  }
  // 附加观测通道不回送母带。分离合成、录音的压缩前后、伴奏、重音、关键合成。
  const merger = ctx.createChannelMerger(14);
  [synthComp, clipComp, master, clipMaster, bgm, hits, keyMeter].forEach((bus, i) => {
    const split = ctx.createChannelSplitter(2);
    bus.connect(split);
    for (let c = 0; c < 2; c++) split.connect(merger, c, 2 * i + c);
  });
  merger.connect(ctx.destination);
  const reductions = [], startup = [];
  for (const bus of [master, clipMaster]) {
    const pilot = new ConstantSourceNode(ctx, { offset: 1e-7 });
    pilot.connect(bus);
    pilot.start(0);
    pilot.stop(pre);
  }
  // 直接读取浏览器表头，不把 Chromium 自动补偿增益算作负压缩。
  for (let i = 1; i * .01 < pre + log.duration - .003; i++) {
    ctx.suspend(i * .01).then(() => {
      (i <= pre * 100 ? startup : reductions).push([-synthComp.reduction, -clipComp.reduction]);
      ctx.resume();
    });
  }
  const audio = await ctx.startRendering();
  const channels = Array.from({ length: 14 }, (_, i) => audio.getChannelData(i).subarray(skip));
  const stereo = new Float32Array(length * 2);
  const energy = (bus, start, end) => {
    const l = channels[bus * 2], r = channels[bus * 2 + 1];
    let sum = 0;
    for (let i = start; i < end; i++) sum += l[i] ** 2 + r[i] ** 2;
    return sum;
  };
  // Chromium 压缩器 6 ms look-ahead。按 1 ms 块测实际线性增益，投影回各分轨。
  const delay = Math.floor(rate * .006), block = rate / 1000;
  const power = [];
  for (let i = 0; i < length - delay; i += block) {
    const end = Math.min(i + block, length - delay);
    const synth = energy(0, i + delay, end + delay), clips = energy(1, i + delay, end + delay);
    const clipRatio = clips / Math.max(1e-14, energy(3, i, end)) * log.clipMaster.gain ** 2;
    const key = energy(6, i, end), rest = energy(2, i, end);
    const hit = energy(5, i, end) * clipRatio, music = energy(4, i, end) * clipRatio;
    // 关键合成使用独立干声，乘相同的人声 duck 和母带增益。
    power.push([synth + hit, music, key * synth / Math.max(1e-14, rest), hit]);
  }
  for (let i = 0; i < length; i++) {
    stereo[2 * i] = channels[0][i] + channels[2][i];
    stereo[2 * i + 1] = channels[1][i] + channels[3][i];
  }
  const margin = ([fx, music]) => music < 1e-10 ? null : 10 * Math.log10(Math.max(1e-14, fx) / music);
  const sum = (start, end, column) => {
    let fx = 0, music = 0;
    for (let i = start; i < Math.min(power.length, end); i++) { fx += power[i][column]; music += power[i][1]; }
    return [fx, music];
  };
  const margins = [];
  for (let i = 0; i < power.length; i += 50) {
    const pair = sum(i, i + 50, 0);
    margins.push(pair[0] > 2 * rate * .05 * 1e-6 ? margin(pair) : null);
  }
  const keys = log.events.filter(e => e.played && critical.includes(e.name)).map(e => {
    const start = Math.round(e.t * 1000);
    const end = Math.round((e.clip?.end ?? e.t + Math.max(...e.notes.map(n => (n.when ?? 0) + n.dur))) * 1000);
    const pair = sum(start, end, e.clip ? 3 : 2);
    if (!(pair[0] > .001)) throw Error(`Silent ${e.name} at ${e.t}`);
    return { name: e.name, t: e.t, margin: margin(pair) };
  });
  // 分块取回，避免长局一次性超过 CDP 消息限制。
  const bytes = new Uint8Array(stereo.buffer);
  window.takePCM = offset => {
    const chunks = [];
    for (let i = offset; i < Math.min(offset + 1048576, bytes.length); i += 16384) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
    }
    return btoa(chunks.join(''));
  };
  return { rate, bytes: bytes.length, startup, reductions, margins, keys };
}