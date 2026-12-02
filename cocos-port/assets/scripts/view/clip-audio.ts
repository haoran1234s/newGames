/**
 * 音频文件播放器（Cocos 实现）：加载 resources/audio 下全部音效，用 AudioSource.playOneShot 播放
 *  - 微信 / 抖音小游戏没有浏览器 AudioContext，只能播放音频文件，这里由引擎适配到各平台的音频接口
 *  - 同时在播的音效数量有上限（小游戏同时存在的音频实例数受限），超出时丢弃新的这一声
 */
import { resources, AudioClip, AudioSource, Node } from 'cc';
import type { ClipPlayer } from './audio';

/** 同时在播的音效上限 */
const MAX_VOICES = 8;

export class CocosClipPlayer implements ClipPlayer {
  /** 文件名（不含扩展名）→ 音频资源 */
  private readonly clips = new Map<string, AudioClip>();
  /** 播放一次性音效的组件 */
  private readonly source: AudioSource;
  /** 正在播放的音效预计结束时间（秒） */
  private ends: number[] = [];

  /** @param host 挂载 AudioSource 的节点（需在场景中） */
  constructor(host: Node) {
    this.source = host.addComponent(AudioSource);
  }

  /** 加载 resources/audio 下的全部音频；失败只告警（音效会退回合成或静默），不影响游戏启动 */
  load(): Promise<void> {
    return new Promise(res => {
      resources.loadDir('audio', AudioClip, (err: Error | null, list: AudioClip[]) => {
        if (err) console.warn('音效文件加载失败，退回合成音效:', err.message);
        else list.forEach(clip => this.clips.set(clip.name, clip));
        res();
      });
    });
  }

  has(key: string): boolean {
    return this.clips.has(key);
  }

  play(key: string, volume: number): void {
    const clip = this.clips.get(key);
    if (!clip) return;
    const now = Date.now() / 1000;
    this.ends = this.ends.filter(t => t > now);
    if (this.ends.length >= MAX_VOICES) return;
    this.ends = [...this.ends, now + Math.max(0.1, clip.getDuration())];
    this.source.playOneShot(clip, volume);
  }
}
