import { describe, expect, it } from 'vitest';
import {
  importTranscriptionSubtitles,
  karaokeSegments,
  setSubtitleKaraoke,
  subtitlesToSrt,
} from '@/lib/editor/subtitle-operations';
import type { Timeline } from '@/types/timeline';

function emptyTimeline(): Timeline {
  return {
    id: 'tl-1',
    name: 'T',
    fps: 30,
    tracks: [],
    markers: [],
    subtitles: [],
  } as unknown as Timeline;
}

const segments = [
  {
    start: 1,
    end: 4,
    text: '今天天气不错',
    words: [
      { word: '今天', start: 1.0, end: 1.8 },
      { word: '天气', start: 1.8, end: 2.6 },
      { word: '不错', start: 2.6, end: 4.0 },
    ],
  },
];

describe('卡拉OK字幕数据链路（9D）', () => {
  it('智能字幕导入保留词级时间戳并加 offset', () => {
    const { timeline, added } = importTranscriptionSubtitles(emptyTimeline(), segments, 10);
    expect(added).toBe(1);
    const cue = (timeline.subtitles ?? [])[0];
    expect(cue.words).toHaveLength(3);
    expect(cue.words?.[0]).toEqual({ word: '今天', start: 11, end: 11.8 });
    expect(cue.karaoke).toBeUndefined();
  });

  it('setSubtitleKaraoke 开关单条字幕', () => {
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), segments);
    const cue = (timeline.subtitles ?? [])[0];
    const on = setSubtitleKaraoke(timeline, cue.id, true);
    expect((on.subtitles ?? [])[0].karaoke).toBe(true);
    const off = setSubtitleKaraoke(on, cue.id, false);
    expect((off.subtitles ?? [])[0].karaoke).toBe(false);
  });

  it('karaokeSegments 按播放头逐字点亮', () => {
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), segments);
    const cue = (timeline.subtitles ?? [])[0];
    const segs = karaokeSegments(cue, 2.0);
    expect(segs.map((s) => s.active)).toEqual([true, false, false]);
    const segs2 = karaokeSegments(cue, 3.9);
    expect(segs2.map((s) => s.active)).toEqual([true, true, false]);
    const segs3 = karaokeSegments(cue, 4.5);
    expect(segs3.every((s) => s.active)).toBe(true);
  });

  it('英文词自动补空格，中文不补', () => {
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), [
      { start: 0, end: 2, text: 'hello world', words: [
        { word: 'hello', start: 0, end: 1 },
        { word: 'world', start: 1, end: 2 },
      ] },
    ]);
    const cue = (timeline.subtitles ?? [])[0];
    expect(karaokeSegments(cue, 0.5).map((s) => s.text)).toEqual(['hello', ' world']);
  });

  it('无词级时间戳时 karaokeSegments 回退整句', () => {
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), [{ start: 0, end: 2, text: '普通字幕' }]);
    const cue = (timeline.subtitles ?? [])[0];
    expect(karaokeSegments(cue, 1)).toEqual([{ text: '普通字幕', active: false }]);
  });

  it('长句拆分后词随分句分配', () => {
    const words = Array.from({ length: 10 }, (_, i) => ({ word: `字${i}`, start: i * 0.5, end: i * 0.5 + 0.5 }));
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), [
      { start: 0, end: 5, text: words.map((w) => w.word).join(''), words },
    ], 0, undefined, { maxChars: 6 });
    const cues = timeline.subtitles ?? [];
    expect(cues.length).toBeGreaterThan(1);
    const allWords = cues.flatMap((c) => c.words ?? []);
    expect(allWords.length).toBeGreaterThan(0);
    // 每分句至少有词，词不重不漏
    expect(cues.every((c) => (c.words?.length ?? 0) > 0)).toBe(true);
    expect(allWords).toHaveLength(10);
    expect(allWords.map((w) => w.word).join('')).toBe(words.map((w) => w.word).join(''));
  });

  it('SRT 导出忽略卡拉OK字段（纯文本兼容）', () => {
    const { timeline } = importTranscriptionSubtitles(emptyTimeline(), segments);
    const cue = (timeline.subtitles ?? [])[0];
    const on = setSubtitleKaraoke(timeline, cue.id, true);
    const srt = subtitlesToSrt(on);
    expect(srt).toContain('今天天气不错');
    expect(srt).not.toContain('karaoke');
  });
});
