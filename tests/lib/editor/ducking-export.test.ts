import { describe, expect, it } from 'vitest';
import {
  buildMultiTrackGraph,
  type ExportClipPayload,
} from '@/lib/editor/multi-track-export';
import { duckWindowsForClip, duckEnvelopeExpr } from '@/lib/editor/ducking-export';

describe('9Q duckWindowsForClip', () => {
  it('全局区间换算到片段局部并与片段窗口求交', () => {
    // 片段 [2,6)，对话 [3,4) → 局部 [1,2)
    expect(duckWindowsForClip([[3, 4]], 2, 4)).toEqual([{ a: 1, b: 2 }]);
  });
  it('完全不相交的区间被丢弃；跨界求交', () => {
    const w = duckWindowsForClip([[0, 1], [5, 10]], 2, 4);
    expect(w).toEqual([{ a: 3, b: 4 }]);
  });
  it('间距 < 500ms 的窗口合并（相邻斜坡不重叠）', () => {
    const w = duckWindowsForClip([[2, 3], [3.2, 4]], 0, 10);
    expect(w).toEqual([{ a: 2, b: 4 }]);
    const w2 = duckWindowsForClip([[2, 3], [5, 6]], 0, 10);
    expect(w2).toEqual([{ a: 2, b: 3 }, { a: 5, b: 6 }]);
  });
});

describe('9Q duckEnvelopeExpr', () => {
  it('无窗口返回 null', () => {
    expect(duckEnvelopeExpr([])).toBeNull();
  });
  it('表达式含 0.3 压低电平、2.8 斜率（(1-0.3)/0.25）、eval-frame 友好语法', () => {
    const e = duckEnvelopeExpr([{ a: 1, b: 4 }])!;
    expect(e).toContain('0.3');
    expect(e).toContain('2.8');
    expect(e).toContain('lt(t,1)');
    expect(e).toContain('lt(t,4.25)');
    // ffmpeg 表达式不允许逗号裸露在 if() 三参之外：括号配平
    let depth = 0;
    for (const ch of e) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
  });
  it('多窗口嵌套：后一窗口出现在前一升斜坡之后的 else 分支', () => {
    const e = duckEnvelopeExpr([{ a: 1, b: 2 }, { a: 5, b: 6 }])!;
    expect(e.indexOf('lt(t,5)')).toBeGreaterThan(e.indexOf('lt(t,2.25)'));
  });
});

function baseClip(over: Partial<ExportClipPayload>): ExportClipPayload {
  return {
    id: 'c',
    inputPath: 'in.mp4',
    startTime: 0,
    duration: 8,
    trimStart: 0,
    speed: 1,
    volume: 1,
    type: 'audio',
    keyframes: [],
    ...over,
  } as ExportClipPayload;
}

describe('9Q buildMultiTrackGraph ducking 集成', () => {
  const video = baseClip({ id: 'v', type: 'video', startTime: 0, duration: 8, inputPath: 'v.mp4' });
  const bgm = baseClip({ id: 'b', type: 'audio', startTime: 0, duration: 8, inputPath: 'bgm.mp3', trackDucking: true });
  const voice = baseClip({ id: 'a', type: 'audio', startTime: 2, duration: 3, inputPath: 'voice.mp3', trackIsDuckTarget: true });

  it('开启 ducking 的音频轨片段获得 volume 梯形包络表达式', () => {
    const g = buildMultiTrackGraph([video], [bgm, voice], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    const bgmPart = g.filterParts.find((p) => p.includes("volume='if(lt(t,2)") && p.includes('[aA0]'));
    expect(bgmPart).toBeDefined();
    expect(bgmPart).toContain("volume='if(lt(t,2)");
    expect(bgmPart).toContain('eval=frame');
  });
  it('未开启 ducking 的片段不加包络表达式', () => {
    const g = buildMultiTrackGraph([video], [baseClip({ id: 'b2', type: 'audio', inputPath: 'b2.mp3' }), voice], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    expect(g.filterParts.some((p) => p.includes("volume='if(lt(t,2)"))).toBe(false);
  });
  it('对话轨静音时不产生压低窗口', () => {
    const g = buildMultiTrackGraph([video], [bgm, baseClip({ id: 'a2', type: 'audio', startTime: 2, duration: 3, inputPath: 'v2.mp3', trackIsDuckTarget: true, trackMuted: true })], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    expect(g.filterParts.some((p) => p.includes("volume='if(lt(t,2)"))).toBe(false);
  });
});
