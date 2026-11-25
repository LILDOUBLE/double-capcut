// @vitest-environment node
/**
 * 9M 文字关键帧位移 + 渐变字色：插值 / ASS \move / 渐变 CSS 单测。
 */
import { describe, expect, it } from 'vitest';
import {
  assAnchor,
  buildAssDocument,
  cueAssMoveTag,
  cueMotionOffset,
  subtitleGradientCss,
  subtitlePosToCss,
} from '@/lib/editor/subtitle-style';
import type { SubtitleStyle } from '@/types/timeline';

describe('cueMotionOffset', () => {
  it('无关键帧返回原点', () => {
    expect(cueMotionOffset(undefined, 1)).toEqual({ x: 0, y: 0 });
    expect(cueMotionOffset([], 1)).toEqual({ x: 0, y: 0 });
  });

  it('端点钳制', () => {
    const motion = [{ t: 1, x: -100, y: 0 }, { t: 2, x: 100, y: 40 }];
    expect(cueMotionOffset(motion, 0)).toEqual({ x: -100, y: 0 });
    expect(cueMotionOffset(motion, 9)).toEqual({ x: 100, y: 40 });
  });

  it('中点线性插值（乱序输入也正确）', () => {
    const motion = [{ t: 2, x: 100, y: 40 }, { t: 1, x: -100, y: 0 }];
    expect(cueMotionOffset(motion, 1.5)).toEqual({ x: 0, y: 20 });
  });

  it('非法点被过滤', () => {
    const motion = [{ t: NaN, x: 1, y: 1 }, { t: 1, x: 5, y: 5 }];
    expect(cueMotionOffset(motion, 0)).toEqual({ x: 5, y: 5 });
  });
});

describe('subtitlePosToCss 位移动画', () => {
  it('无 motion 与旧行为一致（无 transform 追加）', () => {
    const css = subtitlePosToCss({ vPos: 'bottom' }, 1);
    expect(css.transform).toBeUndefined();
  });

  it('motion 追加 translate（cqh 等比）', () => {
    const st: SubtitleStyle = { vPos: 'bottom', motion: [{ t: 0, x: -54, y: 0 }, { t: 2, x: -54, y: 0 }] };
    const css = subtitlePosToCss(st, 1);
    expect(css.transform).toContain('translate(-5.000cqh');
  });

  it('middle 定位叠加 motion 保留原 translateY', () => {
    const st: SubtitleStyle = { vPos: 'middle', motion: [{ t: 0, x: 10, y: 10 }] };
    const css = subtitlePosToCss(st, 0);
    expect(css.transform).toBe('translateY(-50%) translate(0.926cqh, 0.926cqh)');
  });
});

describe('subtitleGradientCss', () => {
  it('无渐变返回空对象', () => {
    expect(subtitleGradientCss({ colorHex: '#FFF' })).toEqual({});
  });

  it('渐变生成 background-clip text', () => {
    const css = subtitleGradientCss({ colorHex: '#FFFFFF', gradientColorHex: '#40A9FF' });
    expect(css.backgroundImage).toBe('linear-gradient(180deg, #FFFFFF 0%, #40A9FF 100%)');
    expect(css.color).toBe('transparent');
  });
});

describe('assAnchor / cueAssMoveTag', () => {
  it('默认底部居中锚点', () => {
    expect(assAnchor(undefined)).toEqual({ x: 960, y: 946 });
  });

  it('top + left 锚点带偏移', () => {
    expect(assAnchor({ vPos: 'top', hAlign: 'left', marginV: 100, posOffsetX: 20 })).toEqual({ x: 80, y: 100 });
  });

  it('不足 2 点无 move 标签', () => {
    expect(cueAssMoveTag({ motion: [{ t: 0, x: 0, y: 0 }] }, 0, 3)).toBe('');
  });

  it('首末点生成 \\move（锚点+偏移，时间钳制到 cue）', () => {
    const st: SubtitleStyle = { motion: [{ t: 0, x: -200, y: 0 }, { t: 2, x: 200, y: -100 }] };
    const tag = cueAssMoveTag(st, 5, 8);
    expect(tag).toBe('{\\move(760,946,1160,846,0,2000)}');
  });

  it('buildAssDocument 嵌入 move 标签', () => {
    const ass = buildAssDocument([
      { start: 1, end: 4, text: '你好', style: { motion: [{ t: 0, x: -100, y: 0 }, { t: 1, x: 100, y: 0 }] } },
    ]);
    expect(ass).toContain('{\\move(860,946,1060,946,0,1000)}你好');
  });
});
