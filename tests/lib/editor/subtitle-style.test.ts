// 9G 文字轨：样式模型 + ASS 生成 + 字幕操作 单元测试
import { describe, expect, it } from 'vitest';
import {
  buildAssDocument,
  hexToAssColor,
  hexToAssColorA,
  type AssCue,
} from '@/lib/editor/subtitle-style';
import { addManualSubtitle, updateSubtitleStyle, deleteSubtitle, moveSubtitle } from '@/lib/editor/subtitle-operations';
import type { Timeline } from '@/types/timeline';

const emptyTl = (): Timeline => ({
  id: 't1',
  name: 'T',
  tracks: [],
  clips: [],
  duration: 10,
  transitions: [],
  markers: [],
  subtitles: [],
});

describe('hexToAssColor', () => {
  it('RRGGBB → &H00BBGGRR', () => {
    expect(hexToAssColor('#FF0000')).toBe('&H000000FF');
    expect(hexToAssColor('#FFFFFF')).toBe('&H00FFFFFF');
    expect(hexToAssColor('#00D7FF')).toBe('&H00FFD700');
  });
  it('非法回退白色', () => {
    expect(hexToAssColor(undefined)).toBe('&H00FFFFFF');
    expect(hexToAssColor('red')).toBe('&H00FFFFFF');
  });
  it('opacity 1=不透明(&H00)、0=全透明(&HFF)', () => {
    expect(hexToAssColorA('#FFFFFF', 1)).toBe('&H00FFFFFF');
    expect(hexToAssColorA('#FFFFFF', 0)).toBe('&HFFFFFFFF');
    expect(hexToAssColorA('#FF0000', 0.5)).toBe('&H800000FF');
  });
});

describe('buildAssDocument', () => {
  it('默认样式 cue → Default 样式 + 正确时间', () => {
    const cues: AssCue[] = [{ start: 1.5, end: 3.25, text: '你好世界' }];
    const ass = buildAssDocument(cues);
    expect(ass).toContain('Dialogue: 0,0:00:01.50,0:00:03.25,Default,,0,0,0,,你好世界');
    expect(ass).toContain('Style: Default,Microsoft YaHei,58');
  });
  it('不同 style 生成不同样式行并引用；相同 style 去重', () => {
    const cues: AssCue[] = [
      { start: 0, end: 1, text: 'A', style: { fontSizePx: 80, colorHex: '#FF0000' } },
      { start: 1, end: 2, text: 'B', style: { fontSizePx: 80, colorHex: '#FF0000' } },
      { start: 2, end: 3, text: 'C', style: { fontSizePx: 40 } },
    ];
    const ass = buildAssDocument(cues);
    const styleLines = ass.split('\n').filter((l) => l.startsWith('Style: '));
    expect(styleLines.length).toBe(3); // Default + 2 种
    expect(ass).toContain(',S1,,');
    expect(ass).toContain(',S2,,');
    expect(ass).toMatch(/Style: S1,Microsoft YaHei,80,&H000000FF/);
  });
  it('对齐/位置映射 ASS Alignment 9 宫格', () => {
    const cues: AssCue[] = [
      { start: 0, end: 1, text: 'TL', style: { hAlign: 'left', vPos: 'top' } },
      { start: 1, end: 2, text: 'MR', style: { hAlign: 'right', vPos: 'middle' } },
    ];
    const ass = buildAssDocument(cues);
    // 左上=7、右中=6
    expect(ass).toMatch(/Style: S1,[^,]*,\d+,[^,]*,[^,]*,[^,]*,[^,]*,\d+,\d+,0,0,100,100,\d+,0,1,3,1,7,/);
    expect(ass).toMatch(/Style: S2,[^,]*,\d+,[^,]*,[^,]*,[^,]*,[^,]*,\d+,\d+,0,0,100,100,\d+,0,1,3,1,6,/);
  });
  it('底盒样式 → BorderStyle 3', () => {
    const ass = buildAssDocument([{ start: 0, end: 1, text: 'X', style: { bgStyle: 'box' } }]);
    expect(ass).toMatch(/Style: S1,[^,]*,\d+,[^,]*,[^,]*,[^,]*,[^,]*,\d+,\d+,0,0,100,100,\d+,0,3,/);
  });
  it('淡入淡出 → \\fad', () => {
    const ass = buildAssDocument([{ start: 0, end: 2, text: 'X', style: { fadeInSec: 0.5, fadeOutSec: 1 } }]);
    expect(ass).toContain('{\\fad(500,1000)}');
  });
  it('卡拉OK cue → \\1c/\\2c 覆盖 + \\k 词时间', () => {
    const ass = buildAssDocument([{
      start: 0, end: 2, text: 'AB', karaoke: true,
      words: [
        { word: 'A', start: 0, end: 1 },
        { word: 'B', start: 1, end: 2 },
      ],
      style: { colorHex: '#FFFFFF', karaokeColorHex: '#FF0000' },
    }]);
    expect(ass).toContain(`{\\1c&H000000FF}{\\2c&H00FFFFFF}{\\k100}A{\\k100}B`);
  });
});

describe('9G 字幕操作', () => {
  it('addManualSubtitle：播放头处加 3s 文字并选中', () => {
    const { timeline, cueId } = addManualSubtitle(emptyTl(), '字幕', 5);
    const cue = timeline.subtitles!.find((c) => c.id === cueId)!;
    expect(cue.startTime).toBe(5);
    expect(cue.endTime).toBe(8);
  });
  it('addManualSubtitle：负播放头钳到 0', () => {
    const { timeline } = addManualSubtitle(emptyTl(), '字幕', -3);
    expect(timeline.subtitles![0].startTime).toBe(0);
  });
  it('updateSubtitleStyle：patch 合并不丢旧字段', () => {
    let tl = addManualSubtitle(emptyTl(), 'x', 0).timeline;
    const id = tl.subtitles![0].id;
    tl = updateSubtitleStyle(tl, id, { fontSizePx: 72 });
    tl = updateSubtitleStyle(tl, id, { bold: true });
    expect(tl.subtitles![0].style).toEqual({ fontSizePx: 72, bold: true });
  });
  it('deleteSubtitle / moveSubtitle 与样式共存', () => {
    let tl = addManualSubtitle(emptyTl(), 'x', 2).timeline;
    const id = tl.subtitles![0].id;
    tl = updateSubtitleStyle(tl, id, { colorHex: '#FF0000' });
    tl = moveSubtitle(tl, id, 4);
    expect(tl.subtitles![0].style?.colorHex).toBe('#FF0000');
    tl = deleteSubtitle(tl, id);
    expect(tl.subtitles!.length).toBe(0);
  });
});
