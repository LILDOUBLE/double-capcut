/**
 * 9C 画面裁剪/模糊/锐化：DB 行往返 + 更新链路。
 */
import { describe, it, expect } from 'vitest';
import { clipToRow, clipFromRow } from '@/lib/db-converters';
import type { Clip } from '@/types/timeline';

function makeClip(overrides?: Partial<Clip>): Clip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    trackId: 'v1',
    name: 'C1',
    startTime: 0,
    duration: 10,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    opacity: 1,
    volume: 1,
    keyframes: [],
    ...overrides,
  };
}

describe('9C 裁剪/模糊/锐化 DB 往返', () => {
  it('缺省为 0/undefined', () => {
    const row = clipToRow(makeClip());
    expect(row.crop_top ?? 0).toBe(0);
    expect(row.blur ?? 0).toBe(0);
    const back = clipFromRow(row);
    expect(back.cropTop).toBeUndefined();
    expect(back.blur).toBeUndefined();
    expect(back.sharpen).toBeUndefined();
  });

  it('裁剪四边/模糊/锐化保存后读回一致', () => {
    const clip = makeClip({ cropTop: 0.1, cropBottom: 0.2, cropLeft: 0.05, cropRight: 0.15, blur: 4.5, sharpen: 0.6 });
    const back = clipFromRow(clipToRow(clip));
    expect(back.cropTop).toBe(0.1);
    expect(back.cropBottom).toBe(0.2);
    expect(back.cropLeft).toBe(0.05);
    expect(back.cropRight).toBe(0.15);
    expect(back.blur).toBe(4.5);
    expect(back.sharpen).toBe(0.6);
  });

  it('row 键名与 DB 列名一致（snake_case）', () => {
    const row = clipToRow(makeClip({ cropTop: 0.3, blur: 2, sharpen: 1 })) as unknown as Record<string, unknown>;
    expect(row['crop_top']).toBe(0.3);
    expect(row['blur']).toBe(2);
    expect(row['sharpen']).toBe(1);
    expect(row['cropBottom']).toBeUndefined();
  });
});
