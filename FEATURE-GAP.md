# 功能差距清单：DoubleFilm vs 剪映 vs 开源剪辑器

对照来源：剪映专业版实际功能体系、OpenReel Video（功能体系天花板参照）、OpenCut-classic（交互手感参照）、pycapcut（剪映数据模型证据）。
更新：2026-11-25（9L 后）。✅=已对齐 🟡=有但属近似 ❌=缺失

## 时间线 / 剪辑手感
- ✅ 多轨（视频/音频）、分割、删除、涟漪删除(Shift+Del)、修剪、吸附、拖拽浮起、边缘自动横滚、播放头自动跟随、以播放头为锚缩放
- ✅ 撤销/重做、空格播放、标记（marker）
- ✅ 磁性轨道（9E：工具栏磁铁开关持久化；删除/拖离后空隙自动收紧闭合，联动片段跟移）
- 🟡 音量线直接在片段上拖出包络（我们有音量线+关键帧，但拖线直接成型待核）

## 转场
- ✅ 剪映真模型：属性化零移动、总时长不变、上限=较短片段一半、骑缝预览窗+冻结帧、31 款代表转场+分类筛选
- ❌ 剪映全量 1100+ 款效果库（31 款是代表骨架）
- ✅ 导出转场真渲染（9F：xfade-plan.ts 31 款→ffmpeg xfade 映射；交界检测/链组/冻结补长 tpad/offset 递推时长守恒；连续多转场链式 xfade；组音频预拼 concat；实测 6.000s 守恒+混合帧/擦除帧视觉验证。fadeToBlack/fadeFromBlack 单边淡变仍走片段自身 fade）
- ✅ 预览转场 canvas 逐帧真合成（9H：transition-compositor.ts，骑缝转场窗口内隐藏 DOM 双层，canvas drawImage A/B 当前帧 + opacity/filter/transform/clip-path 复刻 transitionFrameVisual 数学；圆形半径按 CSS circle() 语义；contain 留边透明；混合模式/渐变蒙版回退 DOM；多转场同帧回退 DOM。2D canvas 合成，非严格 GPU shader）
- 🟡 其余画面特效（调色/蒙版/动画）预览仍为 CSS 近似

## 关键帧 / 动画
- ✅ 关键帧：不透明度、音量、位置X/Y、缩放、旋转 + 菱形按钮 + 列表 + 删除
- ✅ 入场 16 / 出场 12 动画
- ✅ 缓动曲线（easing.ts 20+ 曲线中文标签，剪映语义挂"到达段"，检查器关键帧列表下拉选择，插值/DB/导出全链路）
- ✅ 蒙版/调色属性关键帧（9L：亮度/对比度/饱和度/色温/蒙版羽化加 ◆；关键帧加在播放头位置（剪映手感，全属性统一）；预览 interpolateProperty 逐帧插值；导出 eq 表达式 eval=frame 逐帧真渲染（ffmpeg signalstats 实测 YAVG 随时间递增），色温 colorbalance 不支持表达式取片段中点插值常量；调色 tab 关键帧列表可见可删；蒙版羽化关键帧导出取中点近似））
- ✅ 蒙版导出真渲染（9R：mask-export.ts 把 6 种遮罩翻译成 ffmpeg geq 表达式——circle/heart/star 用 hypot/极坐标、linear/mirror/rectangle 用坡道 clip；羽化=遮罩线性带宽、反选=gte/1-坡；放在几何滤镜之前（CSS 语义 mask 作用元素盒）；叠加轨 format=gbrap 连 alpha 一起乘→画中画真透明，主轨外区乘成黑=预览黑底观感；maskFeather 关键帧导出取中点。geq 当前平面采样函数是 p() 不是 a()，ffmpeg 实测）)

## 画面效果
- ✅ 亮度/对比度/饱和度/色温、混合模式、蒙版（形状+羽化+反转）、色度抠像
- 🟡 智能抠像（预览近似，未接 rembg 逐帧分割）
- ✅ 锐化、模糊（9C：调色页滑杆，预览 blur/contrast 近似，导出 gblur/unsharp 真实）
- ✅ 高光/阴影/褪色（9K：调色页滑杆，导出 curves master 点串按序单调化防交叉，ffmpeg 实测通过；预览 brightness/contrast 折算近似）
- ✅ 裁剪 Crop（9C：四边滑杆 0-45%，预览 inset、导出 crop+scale 裁后放大）；✅ 3D 透视变换（9N：旋转X/Y ±45°，预览 CSS perspective(900px)、导出 ffmpeg perspective=sense=destination 同模型针孔投影真渲染，画面四角投到目的四边形）
- ✅ 视频防抖（9O：vidstab 双遍导出真渲染，UI 关闭/推荐/最稳 三档，预览不模拟）
- ✅ 智能补帧（9P：导出 minterpolate 光流插帧，UI 标准/丝滑 两档，仅慢放时生效，预览不模拟）

## 音频
- ✅ 音量(%)、淡入淡出、音调、变速常规/曲线(保音调)、人声分离开关、10 款音效、波形显示
- 🟡 人声分离是 BiquadFilter 近似（剪映是模型级）
- ✅ 声像 Panning（Clip.pan -1~1，预览 StereoPannerNode，导出 ffmpeg pan 实测 L-12dB/R原音量；单声道素材先 aformat 转立体声）
- ✅ 自动闪避 Ducking（轨道头「闪」=音乐轨自动压低 /「话」=对话目标轨，预览引擎平滑压低；9Q 导出侧已补：音乐轨片段挂 `volume='if(lt(t,…)…0.3…)':eval=frame` 梯形包络（30% 电平/250ms 斜坡与预览一致），单条音乐被多段对话切割自动合并窗口（<500ms 间隙），对话轨静音/无对话不生效，ffmpeg 实测压低 10.5dB≈理论 10.46dB）
- ✅ 音频效果链：EQ 低/中/高(dB)、压缩、混响、降噪、人声分离（9B：检查器「音频效果」段；预览 WebAudio Biquad/DynamicsCompressor/feedback-delay 链，导出 ffmpeg bass/equalizer/treble/acompressor/aecho 多抽头实测；audio-fx.ts 预览导出同源）
- 🟡 降噪：近似（highpass 去低频 rumble；OpenReel 三段式/AI 降噪待接模型）
- ✅ 智能踩点（9E：beat-detect.ts 波形包络 onset-flux+自相关节拍间隔，自动踩点I 近似；选中音频右键生成节拍标记）
- ✅ 音量关键帧导出（9I：volumeExprFromKeys → ffmpeg volume='expr':eval=frame 逐帧包络，实测斜坡 RMS 正确衰减至静音）

## 字幕 / 文字
- ✅ 智能字幕（整段转写生成 SRT 样式字幕）、字幕轨操作、导出烧字幕
- ✅ 文字轨增强（9G：字幕条独立样式——字体5款/字号/颜色/描边宽色/粗细斜体/字距/对齐/顶中底位置/底盒/淡入出/透明度/唱词色；「文本」按钮播放头新建文字，样式工具条选中即改；预览 cqh 等比缩放，导出 ASS 每样式一行+\fad；修 db 读回丢 words/karaoke 致重开丢卡拉OK的 bug）。✅ 文字关键帧位移、渐变字色（9M：样式条 ◆ 在播放头加位移点（t 相对 cue 起点 + 画布像素 XY），预览逐帧插值平移，导出 ASS \\move 逐帧真渲染（实测 t1/t2 为相对行起点的毫秒——厘秒/小数会被 libass 按 ms 截断致瞬移）；渐变字色预览 background-clip:text、导出近似纯色 Primary）
- ✅ 卡拉OK逐字高亮（智能字幕带词级时间戳；单条/整轨「唱」开关；预览逐字点亮；导出 ASS \k 黄字点亮，ffmpeg 抽帧验证）
- ✅ 文本入场动画（9S：样式条「动画」下拉 10 款——打字机/弹出/弹跳/上浮/下落/左滑入/右滑入/旋转/放大/缩小；预览按播放头确定性计算入场，导出 ASS 真渲染：打字机=逐字 \k+透明 Secondary（libass 内联 \2c 的 alpha 无效，须 style 级 SecondaryColour 透明）、位移类=\move、变换类=\t；motion 关键帧与卡拉OK优先于动画）
- ✅ 字幕出场动画（9U：8 款——渐出/左滑出/右滑出/上飘出/下坠出/放大出/缩小出/旋转出；cue 结束前 0.4s easeIn 播出口；预览按剩余时间确定性计算，与入场可共存叠加；导出 ASS 行尾 \move/\t/\fad 真渲染，与 fadeOutSec 同设时出场动画优先，libass \fad 第二参为行内绝对毫秒）
- ✅ 花字库（9T：代表集 10 款一键整套样式——经典白/金标题/红爆/蓝科技/荧光绿/黄底盒/半透盒/紫渐变/日落渐变/水墨；外观字段整套替换并显式清除旧值，保留动画/位移/对齐/字体；导出 ASS 真渲染（描边/底盒/字色），渐变字导出取主色近似；全量花字库归入剪映效果库长期项）
- ✅ 文本朗读（9X：本地 Edge TTS 直连，零 API key；字幕样式条「读」按钮，配音自动落音轨）

## 图形 / 素材
- ✅ 形状工具（9J：素材池「元素」面板——矩形/圆角矩形/圆/三角/箭头/星形/横线，Canvas 生成 1080p 透明 PNG 进素材池）
- 🟡 贴纸/emoji 库（9J：12 款 emoji 贴纸；SVG 导入待做）
- ✅ 背景生成器（9J：纯色 6 预设 + 渐变 6 预设 1080p PNG；mesh 待做）
- ✅ 多视频轨/画中画导出合成（multi-track-plan/multi-track-export 纯函数 + exports.ts 合成路径）：主轨按时间 concat（空隙黑底）、叠加轨 overlay 时间窗定位（缩放/位移/透明度/旋转，pad 透明填充）、视频轨片段静音去重（联动音频）、音频轨+音效 lavfi amix、主轨交界 xfade 保留；旧路径三个真 bug 一并修复：联动音频片段被当视觉片段双份入画、音频轨 BGM 导出丢失、多片段 startTime 间隙被丢弃
- ✅ 导出侧 ducking 自动闪避（9Q 已合成，见「音频」节）

## 调色
- ✅ 一级：亮度/对比度/饱和度/色温（+导出 eq/colorbalance 实测）
- ✅ 色轮（Lift/Gamma/Gain）（9I：调色页三色轮 2D 拖点，JSON 存库；导出 colorlevels+curves 真渲染，预览 CSS 近似）
- 🟡 RGB 曲线（9E：检查器 SVG 曲线编辑器 0-4 控制点，导出 ffmpeg curves 实测；预览为亮度/对比度近似）。HSL 精细调整仍缺
- ✅ 一键调色预设（9E：8 款滤镜按钮，替换式，可叠加手动滑杆）。✅ LUT 文件导入（9I：.cube/.dat/.3dl 对话框导入，导出 lut3d 真渲染）

## 导出
- ✅ ffmpeg 滤镜链（实测：变速/移调/抠像/混合/音效 adelay+amix）、H.264/AAC
- ✅ 转场导出真渲染（9F：ffmpeg xfade 链 + tpad 冻结补长，时长守恒实测）
- ✅ NVENC 硬件编码（9I：导出面板编码器下拉 自动/硬件/软件，auto 失败自动回退 x264；实测 p5+vbr+cq 输出 h264）

## AI（剪映强项，依赖模型）
- ✅ 已挂：智能字幕转写、AI 音乐、填补空隙、延长、蒙版
- 🟡 智能补帧（9P 导出 minterpolate 已做）；❌ 智能局部处理、数字人
- ✅ 智能一键成片（9W：素材池右键「一键成片」——多选素材按池内顺序自动排成新时间线：视频/图片串主轨首尾相接（图片 3s）、独立音频铺 A 轨、交界自动 0.5s 溶解（剪映半长钳制，不移动片段）；时长未知自动探测补齐；剪映一键成片本地近似，无需云，智能选段落归数字人/局部处理长期项）
- ✅ 智能去气口（9V：工具栏剪刀按钮，ffmpeg silencedetect -40dB/0.2s 检测长静音，切开→删除→澜漪闭合，切点保护 0.12s 防切字；字幕/词级时间戳同步平移；选中片段=只处理选中，未选=全部，同素材只检测一次；剪映「智能剪口播」本地近似，无需云）

---
**下一批建议（收益/成本比排序）**：
1. ~~高频转场 shader 化~~ ✅(9H canvas 真合成；GPU/WebGL 升级可继续)
2. ~~关键帧缓动曲线~~ ✅(9A)
3. ~~自动闪避 Ducking~~ ✅(9A)
4. ~~声像 Panning~~ ✅(9A)；~~音量线拖包络~~ ✅
5. ~~裁剪 Crop~~（9C 已完成）
6. ~~文字轨~~ ✅(9G 富样式文字片段)；导出文字轨 ASS 待核
7. 预览特效整体 GPU shader 化 / WebGL（9H 已转场先行）
8. 剪映全量转场库（1100+）、防抖、补帧
