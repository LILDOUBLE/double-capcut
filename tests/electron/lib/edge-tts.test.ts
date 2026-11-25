// @vitest-environment node
// 9X 文本朗读：切段纯函数单测（合成走 e2e，不发真实网络请求）
import { describe, expect, it } from 'vitest';
import { splitTtsSegments } from '../../../electron/lib/edge-tts';

describe('splitTtsSegments（9X 文本朗读切段）', () => {
  it('空文本返回空数组', () => {
    expect(splitTtsSegments('')).toEqual([]);
    expect(splitTtsSegments('   \n  ')).toEqual([]);
  });

  it('短文本单段返回并压缩空白', () => {
    expect(splitTtsSegments('你好，\n世界 ！')).toEqual(['你好， 世界 ！']);
  });

  it('长文本按中文句号切段，每段不超上限', () => {
    const seg = '这是一句足够长的中文测试文本用来触发切段逻辑。';
    const text = seg.repeat(6); // 19字*2*6=228 字
    const out = splitTtsSegments(text, 40);
    expect(out.length).toBeGreaterThan(1);
    for (const s of out) {
      expect(s.length).toBeLessThanOrEqual(40);
      expect(s.length).toBeGreaterThan(0);
    }
    // 内容守恒（去空白后）
    expect(out.join('').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
  });

  it('无标点长文本硬切不丢字', () => {
    const text = '字'.repeat(250);
    const out = splitTtsSegments(text, 120);
    expect(out.map((s) => s.length).reduce((a, b) => a + b, 0)).toBe(250);
    expect(out.every((s) => s.length <= 120)).toBe(true);
  });

  it('优先在句读处断开', () => {
    const text = '第一句话结束了。第二句话也结束了，第三句还有一点点内容在这里。';
    const out = splitTtsSegments(text, 20);
    // 第一段应恰好断在句读处（窗口内最近的标点），而不是硬切
    expect(/[。，]$/.test(out[0])).toBe(true);
    expect(out[0].length).toBeLessThanOrEqual(20);
  });
});
