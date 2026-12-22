// 片段时长口径：有效内容结束 = 最后一个存在块 at+dur；可缩短下限兜住音频/镜头帧/出口渐出；拖拽换算夹下限并标记 clamped。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import { clipEffectiveEnd, clipMetaOf, clipMinDuration, sameClipMeta, trimClipDuration } from '../../host/clip/clip-meta.ts';

const clipOf = (over: Record<string, unknown> = {}) =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 296.6,
    exit: { kind: 'cut' },
    instances: [
      { id: 'text', proto: 'card', existence: { at: 0, dur: 2 }, placement: { x: 960, y: 540, rot: 0, scale: 1 } },
      { id: 'card', proto: 'card', existence: { at: 1.684, dur: 2 }, placement: { x: 960, y: 540, rot: 0, scale: 1 } },
    ],
    ...over,
  });

describe('clip-meta · 有效时长与可缩短下限', () => {
  it('有效时长 = 最后一个存在块的 at + dur；空片段为 0', () => {
    expect(clipEffectiveEnd(clipOf())).toBe(3.684);
    expect(clipEffectiveEnd(clipOf({ instances: [] }))).toBe(0);
  });

  it('最短可缩短时长至少包住所有存在块；空片段回落到 MIN_DUR', () => {
    expect(clipMinDuration(clipOf())).toBe(3.684);
    expect(clipMinDuration(clipOf({ instances: [] }))).toBe(0.1);
  });

  it('子轨音频 / 镜头关键帧 / 出口渐出比存在块更长时，下限取其中最大者', () => {
    const withAudio = clipOf({ audio: [{ id: 'a', src: '', at: 4, dur: 1.5 }] });
    expect(clipMinDuration(withAudio)).toBe(5.5);
    const withCam = clipOf({ camera: { cx: 0, cy: 0, zoom: 1, keys: [{ t: 4.25, cx: 0, cy: 0, zoom: 1 }] } });
    expect(clipMinDuration(withCam)).toBe(4.25);
    const withFade = clipOf({ exit: { kind: 'fade', dur: 5 } });
    expect(clipMinDuration(withFade)).toBe(5);
  });

  it('clipMetaOf 记录 duration / contentEnd / minDur，sameClipMeta 能识别有效时长变化', () => {
    const meta = clipMetaOf(clipOf());
    expect(meta).toMatchObject({ duration: 296.6, contentEnd: 3.684, minDur: 3.684 });
    expect(sameClipMeta(meta, clipMetaOf(clipOf()))).toBe(true);
    const moved = clipOf({ instances: [{ id: 'card', proto: 'card', existence: { at: 5, dur: 2 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } }] });
    expect(sameClipMeta(meta, clipMetaOf(moved))).toBe(false);
  });

  it('trimClipDuration：缩短夹到下限并标 clamped，拖到下限整不提示，拉长不设上限', () => {
    expect(trimClipDuration(296.6, -293.0, 3.684)).toEqual({ duration: 3.684, clamped: true });
    expect(trimClipDuration(296.6, -292.0, 3.684)).toEqual({ duration: 4.6, clamped: false });
    expect(trimClipDuration(296.6, -296.6, 3.684)).toEqual({ duration: 3.684, clamped: true });
    expect(trimClipDuration(296.6, 10.12345, 3.684)).toEqual({ duration: 306.723, clamped: false });
  });
});