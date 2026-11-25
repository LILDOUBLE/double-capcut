/**
 * 9X 文本朗读（Edge TTS / 微软 readaloud 端点）：主进程合成 mp3，零 API key。
 * 长文本按句切段串行合成后拼接（MP3 流可直连拼接）；声音列表 24h 缓存。
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MsEdgeTTS } from 'msedge-tts';

const AUDIO_FORMAT = 'audio-24khz-48kbitrate-mono-mp3' as const;
const MP3_SILENCE_GAP = Buffer.from('//uQxAAAAAANIAAAAAExBTUUz4AAAAAA=', 'base64'); // 约 60ms 段间停顿

export interface EdgeTtsVoice {
  ShortName: string;
  Locale: string;
  FriendlyName: string;
}

export interface EdgeTtsProsody {
  /** 语速，如 '+0%' / '-20%' / '+30%' */
  rate?: string;
  /** 音高，如 '+0Hz' / '-10Hz' */
  pitch?: string;
}

const VOICES_URL =
  'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const voicesCache = new Map<string, { voices: EdgeTtsVoice[]; at: number }>();
const VOICES_TTL_MS = 24 * 60 * 60 * 1000;

/** 拉取声音列表（localePrefix 如 'zh' / 'en'），24h 缓存。 */
export async function listEdgeTtsVoices(localePrefix = 'zh'): Promise<EdgeTtsVoice[]> {
  const key = localePrefix.toLowerCase();
  const hit = voicesCache.get(key);
  if (hit && Date.now() - hit.at < VOICES_TTL_MS) return hit.voices;
  const res = await fetch(VOICES_URL);
  if (!res.ok) throw new Error(`获取声音列表失败 HTTP ${res.status}`);
  const all = (await res.json()) as EdgeTtsVoice[];
  const voices = all
    .filter((v) => v.ShortName.toLowerCase().startsWith(key))
    .map((v) => ({ ShortName: v.ShortName, Locale: v.Locale, FriendlyName: v.FriendlyName }));
  voicesCache.set(key, { voices, at: Date.now() });
  return voices;
}

/** 长文本按句边界切段（每段 ≤ maxLen 字符），避免单次合成过长超时。 */
export function splitTtsSegments(text: string, maxLen = 120): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const segs: string[] = [];
  let rest = clean;
  while (rest.length > maxLen) {
    const slice = rest.slice(0, maxLen);
    let cut = -1;
    for (const p of ['。', '！', '？', '；', '，', '.', ';', ',', '!', '?', ' ']) {
      const i = slice.lastIndexOf(p);
      if (i > cut) cut = i;
    }
    const len = cut >= Math.floor(maxLen * 0.3) ? cut + 1 : maxLen;
    segs.push(rest.slice(0, len).trim());
    rest = rest.slice(len).trim();
  }
  if (rest) segs.push(rest);
  return segs.filter(Boolean);
}

const synthQueue: Array<() => Promise<void>> = [];
let queueRunning = false;

/** 全局串行队列：同一时刻只跑一个合成，避免并发触发端点限流。 */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    synthQueue.push(async () => {
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      }
    });
    if (!queueRunning) {
      queueRunning = true;
      void (async () => {
        while (synthQueue.length > 0) {
          const next = synthQueue.shift()!;
          await next().catch(() => {});
        }
        queueRunning = false;
      })();
    }
  });
}

/** 合成一段文本为 mp3 Buffer（单段；含一次失败重试）。 */
async function synthesizeSegmentOnce(text: string, voice: string, prosody?: EdgeTtsProsody): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, AUDIO_FORMAT);
    const opts: Record<string, string> = {};
    if (prosody?.rate) opts.rate = prosody.rate;
    if (prosody?.pitch) opts.pitch = prosody.pitch;
    const { audioStream } = tts.toStream(text, Object.keys(opts).length ? opts : undefined);
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      audioStream.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
      audioStream.on('end', resolve);
      audioStream.on('error', reject);
    });
    const buf = Buffer.concat(chunks);
    if (buf.length < 512) throw new Error('语音合成返回空音频');
    return buf;
  } finally {
    try {
      tts.close();
    } catch {
      /* ignore */
    }
  }
}

/**
 * 合成整段文本（自动分句 + 段间停顿拼接）并写入 destDir，返回 { filePath, fileSize }。
 */
export async function synthesizeEdgeTtsToFile(
  text: string,
  opts: EdgeTtsProsody & { voice?: string; destDir: string },
): Promise<{ filePath: string; fileSize: number }> {
  const segs = splitTtsSegments(text);
  if (segs.length === 0) throw new Error('朗读文本为空');
  const voice = opts.voice || 'zh-CN-XiaoxiaoNeural';
  const buf = await enqueue(async () => {
    const parts: Buffer[] = [];
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        parts.length = 0;
        for (let i = 0; i < segs.length; i++) {
          if (i > 0) parts.push(MP3_SILENCE_GAP);
          parts.push(await synthesizeSegmentOnce(segs[i], voice, opts));
        }
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
    if (lastErr) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    return Buffer.concat(parts);
  });
  await fs.mkdir(opts.destDir, { recursive: true });
  const filePath = path.join(opts.destDir, `tts-${randomUUID().slice(0, 8)}.mp3`);
  await fs.writeFile(filePath, buf);
  return { filePath, fileSize: buf.length };
}
