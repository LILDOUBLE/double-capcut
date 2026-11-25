import { describe, expect, it } from 'vitest';
import {
  TEXT_ANIM_PRESETS, isAnimPreset, typewriterDuration, cueAnimState, cueAnimCharCount, cueAnimCss,
  cueAssAnim, cueAssAnimMove,
  TEXT_ANIM_OUT_PRESETS, isAnimOutPreset, cueAnimStateOut, cueAnimCssCombined, cueAssAnimOut,
} from '@/lib/editor/subtitle-anim';
import { buildAssDocument } from '@/lib/editor/subtitle-style';

describe('9S 文字动画预设', () => {
  it('预设清单与合法性', () => {
    expect(TEXT_ANIM_PRESETS.length).toBe(10);
    expect(isAnimPreset('pop')).toBe(true);
    expect(isAnimPreset('nonsense')).toBe(false);
    expect(isAnimPreset(undefined)).toBe(false);
  });
  it('cueAnimState：无动画 null；入场结束=中性状态', () => {
    expect(cueAnimState(undefined, 0.1)).toBeNull();
    expect(cueAnimState({ animPreset: 'nope' }, 0.1)).toBeNull();
    for (const id of ['pop', 'bounce', 'rise', 'fall', 'slideLeft', 'slideRight', 'spin', 'zoomIn', 'shrinkIn']) {
      const end = cueAnimState({ animPreset: id }, 0.4)!;
      expect(end.txPx ?? 0).toBeCloseTo(0, 3);
      expect(end.tyPx ?? 0).toBeCloseTo(0, 3);
      expect(end.rotateDeg ?? 0).toBeCloseTo(0, 3);
      if (end.scale !== undefined) expect(end.scale).toBeCloseTo(1, 2);
      expect(end.opacity ?? 1).toBe(1);
    }
  });
  it('cueAnimState：入场起点=隐藏/偏移；打字机不走 transform', () => {
    const s = cueAnimState({ animPreset: 'rise' }, 0)!;
    expect(s.opacity).toBe(0);
    expect(s.tyPx).toBeCloseTo(60, 3);
    const pop0 = cueAnimState({ animPreset: 'pop' }, 0)!;
    expect(pop0.scale).toBeCloseTo(0.3, 3);
    expect(cueAnimState({ animPreset: 'typewriter' }, 0.1)).toBeNull();
  });
  it('打字机：时长=min(cue时长, max(0.5, 字数*0.08))；字符数随时间递增', () => {
    expect(typewriterDuration(10, 5)).toBeCloseTo(0.8, 3);
    expect(typewriterDuration(2, 5)).toBe(0.5);
    expect(typewriterDuration(100, 1)).toBe(1);
    const st = { animPreset: 'typewriter' };
    const text = '你好世界';
    expect(cueAnimCharCount(st, 0, 4, 5)).toBe(0);
    expect(cueAnimCharCount(st, 0.5, 4, 5)).toBe(4); // 0.5s >= 时长0.5... 4字*0.08=0.32→max0.5
    const mid = cueAnimCharCount(st, 0.2, 4, 5);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThanOrEqual(4);
    expect(cueAnimCharCount({ animPreset: 'pop' }, 0, 4, 5)).toBe(4);
  });
  it('cueAnimCss：transform 用 cqh 等比单位、pop 有 scale', () => {
    const css = cueAnimCss({ animPreset: 'rise' }, 0);
    expect(css.transform).toContain('translate(');
    expect(css.transform).toContain('cqh');
    expect(css.opacity).toBe(0);
    const pop = cueAnimCss({ animPreset: 'pop' }, 0);
    expect(pop.transform).toContain('scale(0.300)');
  });
});

describe('9S ASS 导出动画', () => {
  const base = { start: 1, end: 4 };
  it('打字机 → 逐字 \\k + Secondary 全透明', () => {
    const r = cueAssAnim({ animPreset: 'typewriter' }, '你好世界', 1, 4, false)!;
    expect(r.body).toContain('\\2c&HFF000000');
    expect((r.body!.match(/\\k/g) ?? []).length).toBe(4);
  });
  it('pop/spin/zoom → \\t 变换标签', () => {
    expect(cueAssAnim({ animPreset: 'pop' }, 'x', 1, 4, false)!.tag).toContain('\\fscx30');
    expect(cueAssAnim({ animPreset: 'spin' }, 'x', 1, 4, false)!.tag).toContain('\\frz-180\\t(0,400,\\frz0)');
    expect(cueAssAnim({ animPreset: 'zoomIn' }, 'x', 1, 4, false)!.tag).toContain('\\fscx160');
  });
  it('位移类 → \\move 标签（锚点+偏移）', () => {
    const mv = cueAssAnimMove({ animPreset: 'slideLeft' }, 960, 946)!;
    expect(mv).toContain('\\move(660,946,960,946,0,400)');
    expect(cueAssAnimMove({ animPreset: 'bounce' }, 960, 946)!).toContain('1086');
    expect(cueAssAnimMove({ animPreset: 'pop' }, 960, 946)).toBeNull();
  });
  it('卡拉OK cue 不叠加动画；buildAssDocument 行内含动画标签', () => {
    expect(cueAssAnim({ animPreset: 'typewriter' }, 'x', 1, 4, true)).toBeNull();
    const ass = buildAssDocument([
      { id: 'a', text: '打字机测试', start: 1, end: 4, style: { animPreset: 'typewriter' } },
      { id: 'b', text: '上浮', start: 5, end: 8, style: { animPreset: 'rise' } },
      { id: 'c', text: '无动画', start: 9, end: 12 },
    ]);
    const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(lines[0]).toContain('\\k');
    expect(lines[0]).toContain('\\2c&HFF000000');
    expect(lines[1]).toContain('\\move(960,1006,960,946,0,400)');
    expect(lines[2]).not.toContain('\\move');
    expect(lines[2]).not.toContain('\\k');
  });
});

describe('9U 出场动画', () => {
  it('预设清单与判定', () => {
    expect(TEXT_ANIM_OUT_PRESETS.length).toBe(8);
    expect(new Set(TEXT_ANIM_OUT_PRESETS.map((p) => p.id)).size).toBe(8);
    expect(isAnimOutPreset('slideOutLeft')).toBe(true);
    expect(isAnimOutPreset('rise')).toBe(false); // 入场 id 不是出场 id
  });
  it('cueAnimStateOut：未进入出场段 null；段末=完全离场', () => {
    expect(cueAnimStateOut(undefined, 0.2)).toBeNull();
    expect(cueAnimStateOut({ animPresetOut: 'rise' }, 0.2)).toBeNull(); // 非法 id
    expect(cueAnimStateOut({ animPresetOut: 'fadeOut' }, 0.5)).toBeNull(); // 还没到 0.4s 窗口
    const end = cueAnimStateOut({ animPresetOut: 'slideOutLeft' }, 0)!;
    expect(end.opacity).toBeCloseTo(0, 3);
    expect(end.txPx).toBeCloseTo(-300, 3);
    const start = cueAnimStateOut({ animPresetOut: 'zoomOut' }, 0.4 - 0.001)!;
    expect(start.opacity).toBeGreaterThan(0.99);
    expect(start.scale!).toBeLessThan(1.01);
  });
  it('cueAnimCssCombined：入场出场可共存，中段=中性', () => {
    const st = { animPreset: 'rise', animPresetOut: 'slideOutLeft' };
    const mid = cueAnimCssCombined(st, 2, 5); // cue 中段
    expect(mid.transform).toBeUndefined();
    expect(mid.opacity).toBeUndefined();
    const out = cueAnimCssCombined(st, 4.9, 5); // 出场段
    expect(out.transform).toContain('translate(');
    expect(out.opacity!).toBeLessThan(0.6);
    const both = cueAnimCssCombined(st, 0, 0.3); // 极短 cue：入场出场同时
    expect(both.opacity).toBeLessThan(0.5);
  });
  it('cueAssAnimOut：位移=结尾 \\move + \\fad；变换=\\t；渐出=\\fad', () => {
    const sl = cueAssAnimOut({ animPresetOut: 'slideOutLeft' }, 1, 4, 960, 946)!;
    expect(sl).toContain('\\move(960,946,660,946,2600,3000)'); // t2=行内绝对毫秒
    expect(sl).toContain('\\fad(0,400)');
    expect(cueAssAnimOut({ animPresetOut: 'zoomOut' }, 1, 4, 960, 946)!).toContain('\\t(2600,3000,\\fscx160\\fscy160)');
    expect(cueAssAnimOut({ animPresetOut: 'fadeOut' }, 1, 4, 960, 946)!).toBe('{\\fad(0,400)}');
    expect(cueAssAnimOut({ animPresetOut: 'rise' }, 1, 4, 960, 946)).toBeNull(); // 非法出场 id
  });
  it('buildAssDocument：出场标签在行内最后；卡拉OK cue 不叠加', () => {
    const ass = buildAssDocument([
      { id: 'a', text: '渐出测试', start: 1, end: 4, style: { animPreset: 'rise', animPresetOut: 'fadeOut' } },
      { id: 'b', text: '滑出', start: 5, end: 8, style: { animPresetOut: 'slideOutRight' } },
      { id: 'c', text: '卡拉OK', start: 9, end: 12, karaoke: true, words: [{ start: 9, end: 10, word: '卡' }, { start: 10, end: 11, word: '拉' }, { start: 11, end: 12, word: 'OK' }], style: { animPresetOut: 'fadeOut' } },
    ]);
    const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
    expect(lines[0]).toContain('\\move(960,1006,960,946,0,400)'); // 入场
    expect(lines[0]).toContain('\\fad(0,400)'); // 出场在最后
    expect(lines[0].indexOf('\\fad(0,400)')).toBeGreaterThan(lines[0].indexOf('\\move(960,1006'));
    expect(lines[1]).toContain('\\move(960,946,1260,946,2600,3000)');
    expect(lines[2]).not.toContain('\\fad(0,400)'); // 卡拉OK优先
  });
});
