import { describe, expect, it } from 'vitest';
import {
  TEXT_ANIM_PRESETS, isAnimPreset, typewriterDuration, cueAnimState, cueAnimCharCount, cueAnimCss,
  cueAssAnim, cueAssAnimMove,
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
