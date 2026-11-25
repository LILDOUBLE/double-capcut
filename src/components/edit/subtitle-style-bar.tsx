// 9G 文字轨：选中字幕/文字片段的样式工具条（剪映"文本"工具栏近似）。
// 直接改 Timeline.subtitles[cue].style；预览 CSS 与导出 ASS 共用同一份参数。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SubtitleCue, SubtitleStyle } from '@/types/timeline';
import { SUBTITLE_FONTS } from '@/lib/editor/subtitle-style';
import { TEXT_ANIM_PRESETS, TEXT_ANIM_OUT_PRESETS } from '@/lib/editor/subtitle-anim';
import { HUAZI_PRESETS, applyHuaziPreset } from '@/lib/editor/subtitle-huazi';

/** 9X 文本朗读参数（Edge TTS） */
export interface SpeakOptions {
  voice: string;
  /** 语速 '+0%' 等 */
  rate: string;
}

interface Props {
  cue: SubtitleCue;
  /** 9M：播放头绝对时间（位移动画 ◆ 加点位置） */
  playhead?: number;
  onPatch: (patch: SubtitleStyle) => void;
  onDelete: () => void;
  /** 9X：文本朗读（Edge TTS 合成配音并落音轨） */
  onSpeak?: (cue: SubtitleCue, opts: SpeakOptions) => void;
  /** 9X：朗读进行中标记（按钮禁用/提示） */
  speakBusy?: boolean;
}

const COLOR_PRESET_HEXES = ['#FFFFFF', '#FFD700', '#FF4D4F', '#40A9FF', '#73D13D', '#000000'];

function toggleBoxStyle(v: 'none' | 'box' | undefined): 'none' | 'box' {
  return v === 'box' ? 'none' : 'box';
}

export function SubtitleStyleBar({ cue, playhead, onPatch, onDelete, onSpeak, speakBusy }: Props) {
  const st = cue.style ?? {};
  const patch = useCallback((p: SubtitleStyle) => onPatch(p), [onPatch]);
  // 9X：文本朗读（Edge TTS）弹层
  const [speakOpen, setSpeakOpen] = useState(false);
  const [ttsVoices, setTtsVoices] = useState<Array<{ ShortName: string; FriendlyName: string }>>([]);
  const [ttsVoice, setTtsVoice] = useState('zh-CN-XiaoxiaoNeural');
  const [ttsRate, setTtsRate] = useState(0);
  const speakRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!speakOpen || ttsVoices.length > 0) return;
    void window.electronAPI?.media
      ?.ttsVoices?.()
      .then((r) => setTtsVoices(r.voices))
      .catch(() => setTtsVoices([]));
  }, [speakOpen, ttsVoices.length]);
  useEffect(() => {
    if (!speakOpen) return;
    const onDown = (e: PointerEvent): void => {
      if (speakRef.current && !speakRef.current.contains(e.target as Node)) setSpeakOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [speakOpen]);
  // 9M：位移动画关键帧（t 相对 cue 起点）
  const motion = [...(st.motion ?? [])].sort((a, b) => a.t - b.t);
  const [mx, setMx] = useState(0);
  const [my, setMy] = useState(-60);
  const cueTime = Math.min(Math.max(0, (playhead ?? cue.startTime) - cue.startTime), Math.max(0, cue.endTime - cue.startTime));
  const addMotionPoint = (): void => {
    if (motion.some((k) => Math.abs(k.t - cueTime) < 0.05)) return;
    patch({ motion: [...motion, { t: Number(cueTime.toFixed(3)), x: mx, y: my }] });
  };
  const removeMotionPoint = (idx: number): void => {
    const next = motion.filter((_, i) => i !== idx);
    patch({ motion: next.length > 0 ? next : undefined });
  };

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
      <span className="subtitle-style-bar__label">花字</span>
      <select
        className="subtitle-style-bar__select"
        title="花字样式（一键整套字色/描边/底盒/渐变；保留已选动画与位移关键帧；导出 ASS 真渲染，渐变字导出取主色近似）"
        value={st.huaziId ?? ''}
        onChange={(e) => patch(applyHuaziPreset(st, e.target.value))}
      >
        <option value="">—</option>
        {HUAZI_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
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
      <span className="subtitle-style-bar__label">渐变字</span>
      <input
        className="subtitle-style-bar__color"
        type="color"
        title="渐变字色（自上而下第二色；与描边互斥）"
        value={st.gradientColorHex ?? '#40A9FF'}
        onChange={(e) => patch({ gradientColorHex: e.target.value })}
      />
      <button
        type="button"
        className={`subtitle-style-bar__btn${st.gradientColorHex ? ' subtitle-style-bar__btn--on' : ''}`}
        title="渐变字开/关"
        onClick={() => patch({ gradientColorHex: st.gradientColorHex ? undefined : '#40A9FF' })}
      >渐</button>
      <span className="subtitle-style-bar__label">入场</span>
      <select
        className="subtitle-style-bar__select"
        title="入场动画（预览实时；导出 ASS 真渲染；打字机/卡拉OK同开时卡拉OK优先）"
        value={st.animPreset ?? ''}
        onChange={(e) => patch({ animPreset: e.target.value || undefined })}
      >
        <option value="">无</option>
        {TEXT_ANIM_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </select>
      <span className="subtitle-style-bar__label">出场</span>
      <select
        className="subtitle-style-bar__select"
        title="出场动画（cue 结束前 0.4s 播出口；预览实时；导出 ASS 真渲染；与「淡出秒数」同设时出场动画优先）"
        value={st.animPresetOut ?? ''}
        onChange={(e) => patch({ animPresetOut: e.target.value || undefined })}
      >
        <option value="">无</option>
        {TEXT_ANIM_OUT_PRESETS.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </select>
      <span className="subtitle-style-bar__label">位移</span>
      <input
        className="subtitle-style-bar__num"
        title="偏移 X（1080p 画布像素，正=右）"
        type="number"
        min={-1920}
        max={1920}
        value={mx}
        onChange={(e) => setMx(Number(e.target.value) || 0)}
      />
      <input
        className="subtitle-style-bar__num"
        title="偏移 Y（1080p 画布像素，正=下）"
        type="number"
        min={-1080}
        max={1080}
        value={my}
        onChange={(e) => setMy(Number(e.target.value) || 0)}
      />
      <button
        type="button"
        className="subtitle-style-bar__btn"
        title={`在播放头 t=${cueTime.toFixed(2)}s 添加位移关键帧 (${mx}, ${my})`}
        onClick={addMotionPoint}
      >◆</button>
      {motion.length > 0 && (
        <span className="subtitle-style-bar__label">
          {motion.map((k, i) => (
            <button
              key={`${k.t}-${i}`}
              type="button"
              className="subtitle-style-bar__btn"
              title={`删除 t=${k.t.toFixed(2)}s (${k.x}, ${k.y})`}
              onClick={() => removeMotionPoint(i)}
            >{`${k.t.toFixed(1)}s(${k.x},${k.y})×`}</button>
          ))}
        </span>
      )}
      {onSpeak && (
        <span ref={speakRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className={`subtitle-style-bar__btn${speakOpen ? ' subtitle-style-bar__btn--on' : ''}`}
            title="文本朗读：用 Edge 语音把这条字幕念出来，配音自动落音轨"
            disabled={speakBusy}
            onClick={() => setSpeakOpen((v) => !v)}
          >{speakBusy ? '念…' : '读'}</button>
          {speakOpen && (
            <div
              style={{
                position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, zIndex: 60,
                display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px',
                background: '#2a2a2e', border: '1px solid #444', borderRadius: 8,
                boxShadow: '0 6px 18px rgba(0,0,0,.45)', whiteSpace: 'nowrap',
              }}
            >
              <select
                className="subtitle-style-bar__select"
                title="朗读声音（微软 Edge TTS，中文）"
                value={ttsVoice}
                onChange={(e) => setTtsVoice(e.target.value)}
              >
                {ttsVoices.length === 0 && <option value="zh-CN-XiaoxiaoNeural">小晓（默认）</option>}
                {ttsVoices.map((v) => (
                  <option key={v.ShortName} value={v.ShortName}>{v.FriendlyName.replace('Microsoft ', '').replace(' Online (Natural)', '')}</option>
                ))}
              </select>
              <span className="subtitle-style-bar__label">语速</span>
              <input
                className="subtitle-style-bar__num"
                type="number" min={-50} max={100} step={5}
                title="语速偏移 %（-50~+100）"
                value={ttsRate}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) setTtsRate(Math.max(-50, Math.min(100, v)));
                }}
              />
              <button
                type="button"
                className="subtitle-style-bar__btn subtitle-style-bar__btn--on"
                title="开始朗读并把配音放到字幕起点对应的音轨"
                disabled={speakBusy}
                onClick={() => {
                  setSpeakOpen(false);
                  onSpeak(cue, { voice: ttsVoice, rate: `${ttsRate >= 0 ? '+' : ''}${ttsRate}%` });
                }}
              >朗读</button>
            </div>
          )}
        </span>
      )}
      <button type="button" className="subtitle-style-bar__btn subtitle-style-bar__btn--danger" title="删除这条文字" onClick={onDelete}>删</button>
    </div>
  );
}
