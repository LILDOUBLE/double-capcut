// 9J 元素面板：形状 / 贴纸 / 背景 → 生成 1080p PNG 进素材池（剪映「元素/背景」近似）。
import { useCallback, useState } from 'react';
import type { Asset } from '@/types/project';
import { generateId } from '@/lib/utils/ids';
import {
  drawShapeToCanvas,
  drawStickerToCanvas,
  drawSolidBgToCanvas,
  drawGradientBgToCanvas,
  SHAPE_LABELS,
  STICKER_GLYPHS,
  BG_SOLID_PRESETS,
  BG_GRADIENT_PRESETS,
  CANVAS_W,
  CANVAS_H,
  type ShapeKind,
} from '@/lib/editor/elements';

interface ElementsPopupProps {
  onAddAsset: (asset: Asset) => void;
  onClose: () => void;
}

type Section = 'shape' | 'sticker' | 'bg';

export function ElementsPopup({ onAddAsset, onClose }: ElementsPopupProps) {
  const [section, setSection] = useState<Section>('shape');
  const [busy, setBusy] = useState(false);

  const addCanvasAsset = useCallback(async (canvas: HTMLCanvasElement, name: string) => {
    setBusy(true);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      let fileRef: string | undefined;
      try {
        const written = await window.electronAPI?.media?.writeTempImage?.({ dataUrl });
        fileRef = written?.outputPath || undefined;
      } catch {
        fileRef = undefined;
      }
      onAddAsset({
        id: generateId(),
        name,
        type: 'image',
        url: fileRef ?? dataUrl,
        thumbnailUrl: dataUrl,
        width: CANVAS_W,
        height: CANVAS_H,
        createdAt: new Date().toISOString(),
        ...(fileRef ? { fileRef } : {}),
        metadata: { elementSource: name },
      });
    } finally {
      setBusy(false);
    }
  }, [onAddAsset]);

  const addShape = useCallback((kind: ShapeKind, label: string) => {
    const c = document.createElement('canvas');
    drawShapeToCanvas(c, kind);
    void addCanvasAsset(c, `形状 · ${label}`);
  }, [addCanvasAsset]);

  const addSticker = useCallback((glyph: string) => {
    const c = document.createElement('canvas');
    drawStickerToCanvas(c, glyph);
    void addCanvasAsset(c, `贴纸 ${glyph}`);
  }, [addCanvasAsset]);

  return (
    <div className="elements-popup" onMouseDown={(e) => e.stopPropagation()}>
      <div className="elements-popup__head">
        {([['shape', '形状'], ['sticker', '贴纸'], ['bg', '背景']] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`elements-popup__tab${section === key ? ' elements-popup__tab--active' : ''}`}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
        <button type="button" className="elements-popup__close" onClick={onClose} title="关闭">×</button>
      </div>
      <div className={`elements-popup__body${busy ? ' elements-popup__body--busy' : ''}`}>
        {section === 'shape' && (
          <div className="elements-popup__grid">
            {SHAPE_LABELS.map(({ kind, label }) => (
              <button key={kind} type="button" className="elements-popup__item" onClick={() => addShape(kind, label)}>
                <ShapeThumb kind={kind} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
        {section === 'sticker' && (
          <div className="elements-popup__grid">
            {STICKER_GLYPHS.map((g) => (
              <button key={g} type="button" className="elements-popup__item" onClick={() => addSticker(g)}>
                <span className="elements-popup__glyph">{g}</span>
              </button>
            ))}
          </div>
        )}
        {section === 'bg' && (
          <>
            <div className="elements-popup__sublabel">纯色</div>
            <div className="elements-popup__swatches">
              {BG_SOLID_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="elements-popup__swatch"
                  style={{ background: p.color }}
                  title={p.label}
                  onClick={() => {
                    const c = document.createElement('canvas');
                    drawSolidBgToCanvas(c, p.color);
                    void addCanvasAsset(c, `背景 · ${p.label}`);
                  }}
                />
              ))}
            </div>
            <div className="elements-popup__sublabel">渐变</div>
            <div className="elements-popup__swatches">
              {BG_GRADIENT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="elements-popup__swatch"
                  style={{ background: `linear-gradient(${180 - p.angleDeg}deg, ${p.from}, ${p.to})` }}
                  title={p.label}
                  onClick={() => {
                    const c = document.createElement('canvas');
                    drawGradientBgToCanvas(c, { from: p.from, to: p.to, angleDeg: p.angleDeg });
                    void addCanvasAsset(c, `背景 · ${p.label}`);
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 面板内的小形状预览（DOM 内直接画一个 64x40 canvas）。 */
function ShapeThumb({ kind }: { kind: ShapeKind }) {
  const ref = (el: HTMLCanvasElement | null) => {
    if (!el) return;
    // 用一个缩略尺寸绘制：临时设小尺寸再画
    const tmp = document.createElement('canvas');
    drawShapeToCanvas(tmp, kind, { size: 0.8 });
    const ctx = el.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.drawImage(tmp, 0, 0, el.width, el.height);
    }
  };
  return <canvas ref={ref} width={64} height={36} className="elements-popup__thumb" />;
}
