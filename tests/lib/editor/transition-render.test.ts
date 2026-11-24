import { describe, it, expect } from 'vitest';
import { TRANSITION_LIBRARY, transitionFrameVisual, maskVisual } from '@/lib/editor/transition-render';

describe('剪映全效果库渲染健壮性（第七批）', () => {
  it('所有转场类型在 p=0/0.25/0.5/1 均不抛错且数值有限', () => {
    for (const { type } of TRANSITION_LIBRARY) {
      for (const p of [0, 0.25, 0.5, 1]) {
        const f = transitionFrameVisual(type, p);
        expect(Number.isFinite(f.aOpacity)).toBe(true);
        expect(Number.isFinite(f.bOpacity)).toBe(true);
        if (f.flash) expect(Number.isFinite(f.flash.opacity)).toBe(true);
      }
    }
  });
  it('蒙版 CSS 近似返回合法样式', () => {
    expect(maskVisual(undefined).clipPath).toBeUndefined();
    expect(maskVisual('circle', 20).maskImage).toContain('radial-gradient');
    expect(maskVisual('circle', 20, true).maskImage).toContain('radial-gradient');
    expect(maskVisual('rectangle', 10).clipPath).toBe('inset(10% 10% 10% 10%)');
    expect(maskVisual('rectangle', 10, true).maskComposite).toBe('intersect');
    expect(maskVisual('heart').clipPath).toContain('polygon');
    expect(maskVisual('star').clipPath).toContain('polygon');
  });
});
