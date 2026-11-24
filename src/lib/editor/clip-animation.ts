/**
 * 剪映式入场/出场动画预设库。
 * 每个预设是一个纯函数：给定动画进度 p（入场 0→1、出场 1→0 都由调用方
 * 归一化成 p=0 起始态 / p=1 稳定态），返回视觉修饰。
 * 预览（playback-engine transform/filter）与导出（ffmpeg）共用同一库。
 */

export interface ClipAnimVisual {
  /** 附加缩放乘数（1 = 无） */
  scaleMul: number;
  /** 附加位移（占画面宽/高的比例，0–1） */
  dx: number;
  dy: number;
  /** 附加旋转（度） */
  rotation: number;
  /** 透明度乘数 */
  opacityMul: number;
  /** 附加模糊（px，0=无；剪映"模糊/动感"类动画） */
  blurPx: number;
}

export interface ClipAnimPreset {
  id: string;
  label: string;
  /** 效果类别（用于同类图标分组，可空） */
  kind: 'fade' | 'slide' | 'zoom' | 'spin' | 'combine';
  /** p=0 起始态 → p=1 稳定态 */
  visual: (p: number) => ClipAnimVisual;
}

const easeOut = (p: number): number => 1 - Math.pow(1 - p, 3);
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

function v(partial: Partial<ClipAnimVisual>): ClipAnimVisual {
  return { scaleMul: 1, dx: 0, dy: 0, rotation: 0, opacityMul: 1, blurPx: 0, ...partial };
}

/** 入场动画库（剪映常用子集） */
export const ANIM_IN_PRESETS: ClipAnimPreset[] = [
  {
    id: 'fade', label: '渐显', kind: 'fade',
    visual: (p) => v({ opacityMul: p }),
  },
  {
    id: 'zoomIn', label: '放大', kind: 'zoom',
    visual: (p) => { const e = easeOut(p); return v({ scaleMul: 0.2 + 0.8 * e, opacityMul: p }); },
  },
  {
    id: 'zoomOut', label: '缩小', kind: 'zoom',
    visual: (p) => { const e = easeOut(p); return v({ scaleMul: 2.5 - 1.5 * e, opacityMul: p }); },
  },
  {
    id: 'slideLeft', label: '左滑入', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dx: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'slideRight', label: '右滑入', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dx: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'slideUp', label: '上滑入', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'slideDown', label: '下滑入', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'spinIn', label: '旋转', kind: 'spin',
    visual: (p) => { const e = easeOut(p); return v({ rotation: -(1 - e) * 90, scaleMul: 0.5 + 0.5 * e, opacityMul: Math.min(1, p * 2) }); },
  },
  {
    id: 'bounceIn', label: '弹入', kind: 'combine',
    visual: (p) => {
      // 回弹曲线：末段过冲到 1.06 再回落
      const t = clamp01(p);
      const overshoot = t < 0.7 ? (t / 0.7) * 1.06 : 1.06 - ((t - 0.7) / 0.3) * 0.06;
      return v({ scaleMul: 0.3 + 0.7 * overshoot, opacityMul: Math.min(1, p * 3) });
    },
  },
  // —— 剪映真名扩充（pycapcut video_intro 子集，CSS 可实现） ——
  {
    id: 'slideInTop', label: '向上滑动', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'slideInBottom', label: '向下滑动', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3) }); },
  },
  {
    id: 'riseIn', label: '上升', kind: 'combine',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 0.35, opacityMul: p }); },
  },
  {
    id: 'blurIn', label: '模糊渐显', kind: 'fade',
    visual: (p) => v({ opacityMul: p, blurPx: (1 - p) * 16 }),
  },
  {
    id: 'wipeInLeft', label: '向左擦除', kind: 'combine',
    visual: (p) => { const e = easeOut(p); return v({ dx: -(1 - e) * 0.25, opacityMul: Math.min(1, p * 4) }); },
  },
  {
    id: 'spinFullIn', label: '螺旋飞入', kind: 'spin',
    visual: (p) => { const e = easeOut(p); return v({ rotation: -(1 - e) * 220, scaleMul: 0.2 + 0.8 * e, opacityMul: Math.min(1, p * 2.5) }); },
  },
  {
    id: 'shakeIn', label: '左右抖动', kind: 'combine',
    visual: (p) => v({ dx: Math.sin(p * Math.PI * 4) * (1 - p) * 0.08, opacityMul: Math.min(1, p * 4) }),
  },
];

/** 出场动画库（剪映常用子集） */
export const ANIM_OUT_PRESETS: ClipAnimPreset[] = [
  {
    id: 'fade', label: '渐隐', kind: 'fade',
    visual: (p) => v({ opacityMul: p }),
  },
  {
    id: 'zoomIn', label: '放大', kind: 'zoom',
    visual: (p) => { const e = easeOut(p); return v({ scaleMul: 1 + (1 - e) * 1.5, opacityMul: p }); },
  },
  {
    id: 'zoomOut', label: '缩小', kind: 'zoom',
    visual: (p) => { const e = easeOut(p); return v({ scaleMul: 1 - (1 - e) * 0.8, opacityMul: p }); },
  },
  {
    id: 'slideLeft', label: '左滑出', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dx: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'slideRight', label: '右滑出', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dx: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'slideUp', label: '上滑出', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'slideDown', label: '下滑出', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'spinOut', label: '旋转', kind: 'spin',
    visual: (p) => { const e = easeOut(p); return v({ rotation: (1 - e) * 90, scaleMul: 1 - (1 - e) * 0.5, opacityMul: Math.min(1, p * 2) }); },
  },
  // —— 剪映真名扩充（pycapcut video_outro 子集） ——
  {
    id: 'slideOutTop', label: '向上滑动', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: -(1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'slideOutBottom', label: '向下滑动', kind: 'slide',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 1.1, opacityMul: Math.min(1, p * 3 + 0.3) }); },
  },
  {
    id: 'blurOut', label: '模糊渐隐', kind: 'fade',
    visual: (p) => v({ opacityMul: p, blurPx: (1 - p) * 16 }),
  },
  {
    id: 'shrinkSpinOut', label: '旋转缩小', kind: 'spin',
    visual: (p) => { const e = easeOut(p); return v({ rotation: (1 - e) * 220, scaleMul: 0.2 + 0.8 * e, opacityMul: Math.min(1, p * 2.5) }); },
  },
  {
    id: 'sinking', label: '下沉消失', kind: 'combine',
    visual: (p) => { const e = easeOut(p); return v({ dy: (1 - e) * 0.4, scaleMul: 0.8 + 0.2 * e, opacityMul: p }); },
  },
];

export const DEFAULT_ANIM_DURATION = 0.5;

export function findAnimPreset(list: ClipAnimPreset[], id?: string): ClipAnimPreset | null {
  if (!id) return null;
  return list.find((p) => p.id === id) ?? null;
}

/**
 * 计算某时刻（片段可见窗口相对秒）的出入场动画视觉。
 * 入场作用于 [0, animDuration]，出场作用于 [dur - animDuration, dur]；
 * 无动画时返回单位元。
 */
export function clipAnimVisual(
  clip: { animIn?: string; animOut?: string; animDuration?: number },
  clipTime: number,
  visibleDuration: number,
): ClipAnimVisual {
  const unit = v({});
  const dur = Math.max(0.001, visibleDuration);
  const a = Math.max(0, Math.min(clip.animDuration ?? DEFAULT_ANIM_DURATION, dur / 2));
  if (a <= 0) return unit;
  let result = unit;
  if (clip.animIn) {
    const preset = findAnimPreset(ANIM_IN_PRESETS, clip.animIn);
    if (preset && clipTime < a) {
      const p = clamp01(clipTime / a);
      const iv = preset.visual(p);
      result = {
        scaleMul: result.scaleMul * iv.scaleMul,
        dx: result.dx + iv.dx,
        dy: result.dy + iv.dy,
        rotation: result.rotation + iv.rotation,
        opacityMul: result.opacityMul * iv.opacityMul,
        blurPx: Math.max(result.blurPx, iv.blurPx),
      };
    }
  }
  if (clip.animOut) {
    const preset = findAnimPreset(ANIM_OUT_PRESETS, clip.animOut);
    if (preset && clipTime > dur - a) {
      const p = clamp01((dur - clipTime) / a);
      const ov = preset.visual(p);
      result = {
        scaleMul: result.scaleMul * ov.scaleMul,
        dx: result.dx + ov.dx,
        dy: result.dy + ov.dy,
        rotation: result.rotation + ov.rotation,
        opacityMul: result.opacityMul * ov.opacityMul,
        blurPx: Math.max(result.blurPx, ov.blurPx),
      };
    }
  }
  return result;
}
