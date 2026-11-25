// ---------------------------------------------------------------------------
// Subtitle (字幕) operations — cues live on Timeline.subtitles, one entry per
// line, generated from whisper transcription segments.
// ---------------------------------------------------------------------------

import type { SubtitleCue, SubtitleStyle, Timeline } from '../../types/timeline';

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionWord {
  word: string;
  start: number;
  end: number;
}

function newCueId(): string {
  return 'sub-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** 把一条长字幕按最大时长/字数切成多条（剪映"智能分句"的极简版） */
function splitLongCue(cue: SubtitleCue, maxChars: number, maxDur: number): SubtitleCue[] {
  const text = cue.text.trim();
  if ((text.length <= maxChars && cue.endTime - cue.startTime <= maxDur) || text.length === 0) {
    return [cue];
  }
  // 优先按中文标点断句，其次按字数硬切
  const parts: string[] = [];
  let buf = '';
  for (const ch of text) {
    buf += ch;
    if ('，。！？；、,.!?;'.includes(ch) && buf.trim().length >= Math.floor(maxChars / 3)) {
      parts.push(buf.trim());
      buf = '';
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  while (parts.some((p) => p.length > maxChars)) {
    const i = parts.findIndex((p) => p.length > maxChars);
    const p = parts[i];
    parts.splice(i, 1, p.slice(0, maxChars), p.slice(maxChars));
  }
  const dur = cue.endTime - cue.startTime;
  const total = parts.reduce((s, p) => s + p.length, 0) || 1;
  let t = cue.startTime;
  // 词级时间戳按字符占比切分到各分句；保证每分句 ≥1 词（卡拉OK数据随字幕保留）
  const cueWords = cue.words ?? [];
  const bounds: number[] = [];
  {
    const nWords = cueWords.length;
    const nParts = parts.length;
    let cum = 0;
    for (let k = 0; k < nParts; k += 1) {
      if (k === nParts - 1) { bounds.push(nWords); break; }
      cum += parts[k].length;
      const ideal = Math.round((cum / total) * nWords);
      const lo = k === 0 ? 1 : bounds[k - 1] + 1; // 当前分句至少1词
      const hi = nWords - (nParts - 1 - k); // 给后面每个分句至少留1词
      bounds.push(Math.max(lo, Math.min(hi, ideal)));
    }
  }
  return parts.map((p, idx) => {
    const segDur = idx === parts.length - 1 ? cue.endTime - t : (dur * p.length) / total;
    const c: SubtitleCue = {
      id: newCueId(),
      text: p,
      startTime: Math.round(t * 100) / 100,
      endTime: Math.round((t + Math.max(0.2, segDur)) * 100) / 100,
      clipId: cue.clipId,
      trackId: cue.trackId,
      words: cueWords.length > 0
        ? cueWords.slice(idx === 0 ? 0 : bounds[idx - 1], bounds[idx])
        : undefined,
    };
    t += segDur;
    return c;
  });
}

/**
 * 从转录分段生成字幕并合并进时间线。
 * 去重规则：与已有字幕区间重叠(>50%)且来自同一片段的旧字幕被替换。
 * 返回 { timeline, added }。
 */
export function importTranscriptionSubtitles(
  timeline: Timeline,
  segments: Array<TranscriptionSegment & { words?: TranscriptionWord[] }>,
  offset = 0,
  source?: { clipId?: string; trackId?: string },
  opts?: { maxChars?: number; maxDuration?: number },
): { timeline: Timeline; added: number } {
  const maxChars = opts?.maxChars ?? 18;
  const maxDur = opts?.maxDuration ?? 6;
  const clean = segments
    .filter((s) => s.text && s.text.trim())
    .map((s) => ({
      start: Math.max(0, s.start + offset),
      end: Math.max(0.2, s.end + offset),
      text: s.text.trim(),
      words: s.words,
    }))
    .sort((a, b) => a.start - b.start);
  if (clean.length === 0) return { timeline, added: 0 };

  // 先按重叠区间移除同片段来源的旧字幕（重新生成=覆盖）
  const incoming = clean.flatMap((s) =>
    splitLongCue(
      { id: newCueId(), text: s.text, startTime: s.start, endTime: s.end, clipId: source?.clipId, trackId: source?.trackId, words: s.words?.map((w) => ({ word: w.word, start: w.start + offset, end: w.end + offset })) },
      maxChars,
      maxDur,
    ),
  );
  const incRanges = incoming.map((c) => [c.startTime, c.endTime] as const);
  const covered = (existing: SubtitleCue): boolean => {
    // 同一片段来源 + 时间重叠过半 → 视为被新字幕覆盖
    if (source?.clipId && existing.clipId && existing.clipId !== source.clipId) return false;
    const eDur = Math.max(0.001, existing.endTime - existing.startTime);
    for (const [s, e] of incRanges) {
      const ov = Math.min(existing.endTime, e) - Math.max(existing.startTime, s);
      if (ov > eDur * 0.5) return true;
    }
    return false;
  };

  const old = timeline.subtitles ?? [];
  const kept = old.filter((c) => !covered(c));
  const merged = [...kept, ...incoming].sort((a, b) => a.startTime - b.startTime);
  return { timeline: { ...timeline, subtitles: merged }, added: incoming.length };
}

/** 播放头当前时刻的可见字幕（可能多条叠加） */
export function activeSubtitles(timeline: Timeline, time: number): SubtitleCue[] {
  const subs = timeline.subtitles;
  if (!subs || subs.length === 0) return [];
  return subs.filter((c) => c.startTime <= time && c.endTime > time);
}

/** 编辑字幕文本 */
export function updateSubtitleText(timeline: Timeline, cueId: string, text: string): Timeline {
  const subs = timeline.subtitles ?? [];
  return { ...timeline, subtitles: subs.map((c) => (c.id === cueId ? { ...c, text } : c)) };
}

/** 移动字幕（时间+可选换轨留痕） */
export function moveSubtitle(timeline: Timeline, cueId: string, newStart: number, newEnd?: number): Timeline {
  const subs = timeline.subtitles ?? [];
  return {
    ...timeline,
    subtitles: subs.map((c) => {
      if (c.id !== cueId) return c;
      const dur = newEnd != null && newEnd > newStart ? newEnd - newStart : c.endTime - c.startTime;
      const st = Math.max(0, newStart);
      return { ...c, startTime: st, endTime: st + dur };
    }),
  };
}

/** 删除字幕 */
export function deleteSubtitle(timeline: Timeline, cueId: string): Timeline {
  const subs = timeline.subtitles ?? [];
  return { ...timeline, subtitles: subs.filter((c) => c.id !== cueId) };
}

/** 导出 SRT（"复制字幕"与将来外挂字幕用） */
export function subtitlesToSrt(timeline: Timeline): string {
  const subs = [...(timeline.subtitles ?? [])].sort((a, b) => a.startTime - b.startTime);
  const fmt = (t: number): string => {
    const ms = Math.round((t % 1) * 1000);
    const s = Math.floor(t) % 60;
    const m = Math.floor(t / 60) % 60;
    const h = Math.floor(t / 3600);
    const pad = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
  };
  return subs.map((c, i) => `${i + 1}\n${fmt(c.startTime)} --> ${fmt(c.endTime)}\n${c.text}\n`).join('\n');
}

/** 切换某条字幕的卡拉OK模式 */
export function setSubtitleKaraoke(timeline: Timeline, cueId: string, karaoke: boolean): Timeline {
  const subs = (timeline.subtitles ?? []).map((c) => (c.id === cueId ? { ...c, karaoke } : c));
  return { ...timeline, subtitles: subs };
}

/** 9G：更新单条文字样式（patch 合并；字段 undefined 不覆盖） */
export function updateSubtitleStyle(timeline: Timeline, cueId: string, patch: SubtitleStyle): Timeline {
  const subs = (timeline.subtitles ?? []).map((c) => (c.id === cueId ? { ...c, style: { ...c.style, ...patch } } : c));
  return { ...timeline, subtitles: subs };
}

/** 9G：手动添加文字片段（剪映"新建文本"）；返回新 cue id */
export function addManualSubtitle(timeline: Timeline, text: string, startTime: number, duration = 3): { timeline: Timeline; cueId: string } {
  const id = `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const cue: SubtitleCue = { id, text, startTime: Math.max(0, startTime), endTime: Math.max(0, startTime) + duration };
  return { timeline: { ...timeline, subtitles: [...(timeline.subtitles ?? []), cue] }, cueId: id };
}

/** 播放头时刻某条字幕中已读到的词数（卡拉OK逐字高亮） */
export function karaokeWordProgress(cue: SubtitleCue, time: number): number {
  const words = cue.words ?? [];
  let n = 0;
  for (const w of words) {
    if (time >= w.end) n += 1;
    else break;
  }
  return n;
}


/** 卡拉OK渲染分段：把字幕文本按词切分并标记播放头已读到的词（预览逐字点亮） */
export function karaokeSegments(cue: SubtitleCue, time: number): Array<{ text: string; active: boolean }> {
  const words = cue.words ?? [];
  if (words.length === 0) return [{ text: cue.text, active: false }];
  const done = karaokeWordProgress(cue, time);
  const out: Array<{ text: string; active: boolean }> = [];
  // whisper 词 token 有时自带前导空格（英文）；缺失时补空格避免粘连，中文逐字直接相邻
  const needsSpace = (prev: string, next: string): boolean => {
    if (!prev || !next) return false;
    const a = prev[prev.length - 1];
    const b = next[0];
    return /[A-Za-z0-9]/.test(a) && /[A-Za-z0-9]/.test(b);
  };
  words.forEach((w, i) => {
    const prevText = out.length > 0 ? out[out.length - 1].text : '';
    out.push({ text: (needsSpace(prevText, w.word) ? ' ' : '') + w.word, active: i < done });
  });
  return out;
}
