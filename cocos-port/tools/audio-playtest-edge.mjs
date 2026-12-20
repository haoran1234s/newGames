// 在 Edge 中用微信路径的缓存录音、播速和同参数压缩器离线回放。
export async function render(log, files, critical) {
  const rate = 48000, length = Math.round(log.duration * rate);
  // 对局从已解锁的播放页进入。先让压缩器在静音输入下稳定，避免把
  // Chromium 启动时（尚无任何声音）的表头初始值算成对局过载。
  const pre = 3, skip = pre * rate;
  const ctx = new OfflineAudioContext(2, length + skip, rate);
  const buffers = {};
  await Promise.all(Object.entries(files).map(async ([key, data]) => {
    buffers[key] = await ctx.decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
  }));
  const master = new GainNode(ctx, { gain: log.clipMaster.gain });
  const comp = new DynamicsCompressorNode(ctx, log.clipMaster.compressor);
  master.connect(comp).connect(ctx.destination);
  function sample(rec, dest, pan = 0) {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffers[rec.key];
    gain.gain.value = rec.volume;
    source.playbackRate.value = rec.rate;
    source.connect(gain);
    const bucket = Math.round(Math.max(-.65, Math.min(.65, pan)) * 20) / 20;
    if (bucket) gain.connect(new StereoPannerNode(ctx, { pan: bucket })).connect(dest);
    else gain.connect(dest);
    source.start(pre + rec.t);
    if (rec.cut != null) source.stop(pre + rec.end);
  }
  for (const e of log.events) if (e.clip) sample(e.clip, master, e.pan);
  for (const rec of log.voices) sample(rec, master);
  const reductions = [], startup = [];
  const pilot = new ConstantSourceNode(ctx, { offset: 1e-7 });
  pilot.connect(master);
  pilot.start(0);
  pilot.stop(pre);
  // 直接读取浏览器表头，不把 Chromium 自动补偿增益算作负压缩。
  for (let i = 1; i * .01 < pre + log.duration - .003; i++) {
    ctx.suspend(i * .01).then(() => {
      (i <= pre * 100 ? startup : reductions).push(-comp.reduction);
      ctx.resume();
    });
  }
  const audio = await ctx.startRendering();
  const stereo = new Float32Array(length * 2);
  for (let ch = 0; ch < 2; ch++) {
    const samples = audio.getChannelData(ch).subarray(skip);
    for (let i = 0; i < length; i++) stereo[2 * i + ch] = samples[i];
  }
  const keys = log.events.filter(e => e.played && critical.includes(e.name)).map(e => {
    const recorded = buffers[e.clip.key].getChannelData(0);
    if (!e.clip.volume || !recorded.some(sample => Math.abs(sample) > .001)) throw Error(`Silent ${e.name} at ${e.t}`);
    return { name: e.name, t: e.t, duration: e.clip.end - e.t };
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
  return { rate, bytes: bytes.length, startup, reductions, keys };
}
