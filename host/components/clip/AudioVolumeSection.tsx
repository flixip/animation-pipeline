// 音频属性坞「音量与静音」区：音量滑块拖动时实时预览，松手一次提交；静音为单次提交。
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { AudioPatch } from '../../clip/audio-base.ts';

export interface AudioVolumeSectionProps {
  readonly block: CoreAudioBlock;
  readonly volume: number;
  readonly startVolume: () => void;
  readonly changeVolume: (next: number) => void;
  readonly finishVolume: () => void;
  readonly commitPatch: (patch: AudioPatch, note: string) => boolean;
}

export function AudioVolumeSection({
  block,
  volume,
  startVolume,
  changeVolume,
  finishVolume,
  commitPatch,
}: AudioVolumeSectionProps) {
  return (
    <section className="ci-sec">
      <div className="ci-sec-title">
        音量与静音
        <span className="ci-sec-sub">{block.muted === true ? '已静音' : `${Math.round(volume * 100)}%`}</span>
      </div>
      <div className="audio-volume-row">
        <input
          type="range"
          className="audio-volume-range"
          data-testid="audio-volume"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          disabled={block.muted === true}
          aria-label="音量"
          title="拖动调整音量（松手提交一次）"
          onPointerDown={startVolume}
          onChange={(event) => changeVolume(Number(event.target.value))}
          onPointerUp={finishVolume}
          onPointerCancel={finishVolume}
          onBlur={finishVolume}
          onKeyUp={finishVolume}
        />
        <span className="audio-volume-val">{Math.round(volume * 100)}%</span>
      </div>
      <label className="ci-check">
        <input
          type="checkbox"
          data-testid="audio-muted"
          checked={block.muted === true}
          onChange={(event) => commitPatch({ muted: event.target.checked }, event.target.checked ? '静音音频' : '取消静音')}
        />
        静音
      </label>
    </section>
  );
}