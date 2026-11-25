// 9G 文字轨：选中字幕/文字片段的样式工具条（剪映"文本"工具栏近似）。
// 直接改 Timeline.subtitles[cue].style；预览 CSS 与导出 ASS 共用同一份参数。
import { useCallback } from 'react';
import type { SubtitleCue, SubtitleStyle } from '@/types/timeline';
import { SUBTITLE_FONTS } from '@/lib/editor/subtitle-style';

interface Props {
  cue: SubtitleCue;
  onPatch: (patch: SubtitleStyle) => void;
  onDelete: () => void;
}

const COLOR_PRESET_HEXES = ['#FFFFFF', '#FFD700', '#FF4D4F', '#40A9FF', '#73D13D', '#000000'];

function toggleBoxStyle(v: 'none' | 'box' | undefined): 'none' | 'box' {
  return v === 'box' ? 'none' : 'box';
}

export function SubtitleStyleBar({ cue, onPatch, onDelete }: Props) {
  const st = cue.style ?? {};
  const patch = useCallback((p: SubtitleStyle) => onPatch(p), [onPatch]);

  return (
    <div className="subtitle-style-bar" onPointerDown={(e) => e.stopPropagation()}>
      <select
        className="subtitle-style-bar__select"
        title="字体"
        value={st.fontId ?? 'yahei'}
        onChange={(e) => patch({ fontId: e.target.value })}
      >
        {SUBTITLE_FONTS.map((f) => (
          <option key={f.id} value={f.id}>{f.label}</option>
        ))}
      </select>
      <input
        className="subtitle-style-bar__num"
        title="字号（1080p 像素）"
        type="number"
        min={12}
        max={200}
        value={st.fontSizePx ?? 58}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v >= 12 && v <= 200) patch({ fontSizePx: Math.round(v) });
        }}
      />
      <span className="subtitle-style-bar__label">颜色</span>
      {COLOR_PRESET_HEXES.map((hex) => (
        <button
          key={hex}
          type="button"
          className={`subtitle-style-bar__swatch${(st.colorHex ?? '#FFFFFF') === hex ? ' subtitle-style-bar__swatch--on' : ''}`}
          style={{ background: hex }}
          title={`文字颜色 ${hex}`}
          onClick={() => patch({ colorHex: hex })}
        />
      ))}
      <input
        className="subtitle-style-bar__color"
        type="color"
        title="自定义文字颜色"
        value={st.colorHex ?? '#FFFFFF'}
        onChange={(e) => patch({ colorHex: e.target.value })}
      />
      <span className="subtitle-style-bar__label">描边</span>
      <input
        className="subtitle-style-bar__color"
        type="color"
        title="描边颜色"
        value={st.outlineHex ?? '#000000'}
        onChange={(e) => patch({ outlineHex: e.target.value })}
      />
      <input
        className="subtitle-style-bar__num"
        title="描边宽度（0=无）"
        type="number"
        min={0}
        max={12}
        value={st.outlinePx ?? 3}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v >= 0 && v <= 12) patch({ outlinePx: Math.round(v) });
        }}
      />
      <button
        type="button"
        className={`subtitle-style-bar__btn${st.bold ? ' subtitle-style-bar__btn--on' : ''}`}
        title="加粗"
        style={{ fontWeight: 700 }}
        onClick={() => patch({ bold: !st.bold })}
      >B</button>
      <button
        type="button"
        className={`subtitle-style-bar__btn${st.italic ? ' subtitle-style-bar__btn--on' : ''}`}
        title="斜体"
        style={{ fontStyle: 'italic' }}
        onClick={() => patch({ italic: !st.italic })}
      >I</button>
      <span className="subtitle-style-bar__label">对齐</span>
      {(['left', 'center', 'right'] as const).map((a) => (
        <button
          key={a}
          type="button"
          className={`subtitle-style-bar__btn${(st.hAlign ?? 'center') === a ? ' subtitle-style-bar__btn--on' : ''}`}
          title={`水平${a === 'left' ? '居左' : a === 'right' ? '居右' : '居中'}`}
          onClick={() => patch({ hAlign: a })}
        >{a === 'left' ? '⯇' : a === 'right' ? '⯈' : '≡'}</button>
      ))}
      <span className="subtitle-style-bar__label">位置</span>
      {(['top', 'middle', 'bottom'] as const).map((v) => (
        <button
          key={v}
          type="button"
          className={`subtitle-style-bar__btn${(st.vPos ?? 'bottom') === v ? ' subtitle-style-bar__btn--on' : ''}`}
          title={v === 'top' ? '顶部' : v === 'middle' ? '中部' : '底部'}
          onClick={() => patch({ vPos: v })}
        >{v === 'top' ? '↑' : v === 'middle' ? '·' : '↓'}</button>
      ))}
      <button
        type="button"
        className={`subtitle-style-bar__btn${st.bgStyle === 'box' ? ' subtitle-style-bar__btn--on' : ''}`}
        title="底盒背景（开/关）"
        onClick={() => patch({ bgStyle: toggleBoxStyle(st.bgStyle) })}
      >底</button>
      <span className="subtitle-style-bar__label">淡入/出</span>
      {([['fadeInSec', '淡入秒'], ['fadeOutSec', '淡出秒']] as const).map(([key, label]) => (
        <input
          key={key}
          className="subtitle-style-bar__num"
          title={label}
          type="number"
          min={0}
          max={3}
          step={0.1}
          value={(st[key] ?? 0).toFixed(1)}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 0 && v <= 3) patch({ [key]: v } as SubtitleStyle);
          }}
        />
      ))}
      <span className="subtitle-style-bar__label">唱词色</span>
      <input
        className="subtitle-style-bar__color"
        type="color"
        title="卡拉OK已读色"
        value={st.karaokeColorHex ?? '#FFD700'}
        onChange={(e) => patch({ karaokeColorHex: e.target.value })}
      />
      <button type="button" className="subtitle-style-bar__btn subtitle-style-bar__btn--danger" title="删除这条文字" onClick={onDelete}>删</button>
    </div>
  );
}
