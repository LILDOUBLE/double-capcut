// 9I：音量关键帧 → ffmpeg volume 表达式
import { describe, expect, it } from 'vitest';
import { volumeKeyframes, volumeExprFromKeys, type VolumeKey } from '@/lib/editor/audio-keys';
import type { Keyframe } from '@/types/timeline';


// 对生成的 ffmpeg 表达式做真实语义求值：迷你递归下降解析器（支持 if/lt/+-*/() 数字与 t）
function evalFfmpeg(expr: string, t: number): number {
  let i = 0;
  const skip = () => { while (i < expr.length && expr[i] === ' ') i++; };
  const parseExpr = (): number => {
    let v = parseTerm();
    for (;;) {
      skip();
      if (expr[i] === '+') { i++; v += parseTerm(); }
      else if (expr[i] === '-') { i++; v -= parseTerm(); }
      else return v;
    }
  };
  const parseTerm = (): number => {
    let v = parseAtom();
    for (;;) {
      skip();
      if (expr[i] === '*') { i++; v *= parseAtom(); }
      else if (expr[i] === '/') { i++; v /= parseAtom(); }
      else return v;
    }
  };
  const parseAtom = (): number => {
    skip();
    if (expr.startsWith('if(', i)) {
      i += 3; const c = parseExpr(); skip();
      if (expr[i] === ',') i++; const a = parseExpr(); skip();
      if (expr[i] === ',') i++; const b = parseExpr(); skip();
      if (expr[i] === ')') i++;
      return c !== 0 ? a : b;
    }
    if (expr.startsWith('lt(', i)) {
      i += 3; const a = parseExpr(); skip();
      if (expr[i] === ',') i++; const b = parseExpr(); skip();
      if (expr[i] === ')') i++;
      return a < b ? 1 : 0;
    }
    if (expr[i] === '(') { i++; const v = parseExpr(); skip(); if (expr[i] === ')') i++; return v; }
    if (expr[i] === 't') { i++; return t; }
    const m = /^\d+(?:\.\d+)?/.exec(expr.slice(i));
    if (!m) throw new Error('bad expr at ' + i);
    i += m[0].length;
    return Number(m[0]);
  };
  return parseExpr();
}
const kf = (time: number, property: string, value: number): Keyframe => ({ time, property: property as Keyframe['property'], value });

describe('volumeKeyframes', () => {
  it('只取 volume 轨并按时间升序', () => {
    const keys = volumeKeyframes([kf(2, 'opacity', 0.5), kf(3, 'volume', 0.2), kf(0.5, 'volume', 1)]);
    expect(keys).toEqual([{ time: 0.5, value: 1 }, { time: 3, value: 0.2 }]);
  });
  it('同刻去重取后写、非法值过滤、越界钳制', () => {
    const keys = volumeKeyframes([kf(1, 'volume', 0.5), kf(1, 'volume', 0.8), kf(2, 'volume', 9), kf(NaN, 'volume', 1)]);
    expect(keys).toEqual([{ time: 1, value: 0.8 }, { time: 2, value: 4 }]);
  });
  it('空/未定义 → 空数组', () => {
    expect(volumeKeyframes(undefined)).toEqual([]);
    expect(volumeKeyframes([kf(1, 'scale', 2)])).toEqual([]);
  });
});

describe('volumeExprFromKeys', () => {
  it('0 帧 → null（常量音量路径）', () => {
    expect(volumeExprFromKeys([], 1)).toBeNull();
  });
  it('1 帧 → 常数=值×基线', () => {
    expect(volumeExprFromKeys([{ time: 1, value: 0.5 }], 2)).toBe('1.0000');
  });
  it('2 帧 → 分段线性 + 前后保持', () => {
    const keys: VolumeKey[] = [{ time: 0, value: 1 }, { time: 2, value: 0 }];
    const expr = volumeExprFromKeys(keys, 1)!;
    // t=0 → 1；t=1 → 0.5；t=3 → 0
    const evaluate = (t: number) => evalFfmpeg(expr, t);
    expect(evaluate(0)).toBeCloseTo(1, 3);
    expect(evaluate(1)).toBeCloseTo(0.5, 3);
    expect(evaluate(3)).toBeCloseTo(0, 3);
  });
  it('3 帧分段：中间斜坡、末帧后保持末帧值', () => {
    const keys: VolumeKey[] = [{ time: 1, value: 0 }, { time: 2, value: 1 }, { time: 4, value: 0.5 }];
    const expr = volumeExprFromKeys(keys, 1)!;
    const evaluate = (t: number) => evalFfmpeg(expr, t);
    expect(evaluate(0)).toBeCloseTo(0, 3); // 首帧前=首帧值
    expect(evaluate(1.5)).toBeCloseTo(0.5, 3);
    expect(evaluate(2)).toBeCloseTo(1, 3);
    expect(evaluate(3)).toBeCloseTo(0.75, 3);
    expect(evaluate(10)).toBeCloseTo(0.5, 3); // 末帧后保持
  });
  it('基线音量乘入表达式', () => {
    const expr = volumeExprFromKeys([{ time: 0, value: 1 }, { time: 1, value: 1 }], 0.5)!;
    const evaluate = (t: number) => evalFfmpeg(expr, t);
    expect(evaluate(0.5)).toBeCloseTo(0.5, 3);
  });
});
