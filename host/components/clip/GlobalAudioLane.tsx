// 主轴时间轨下方的独立主轨音频行：显示 project.mainAudio（全局秒），支持选中 / 拖动平移 / 两端非破坏裁切。
// 拖拽过程只改本地 draft，松手一次提交（与视觉块拖拽相同，避免逐帧写盘与撤销碎片）。
import { useMemo, useRef } from 'react';
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { Project } from '../../../contract/schema/project.ts';
import { beatTimesOf } from '../../../runtime/beat.ts';
import type { AudioGeometry } from '../../clip/audio-base.ts';
import type { AudioDragMode } from '../../clip/audio-lane-drag.ts';
import { patchMainAudio } from '../../clip/audio-edit.ts';
import { geometryPatch, mainAudioOf } from '../../clip/audio-read.ts';
import { useAudioLaneDrag } from '../../clip/useAudioLaneDrag.ts';
import { AudioBlockView } from './AudioBlockView.tsx';

export const MAIN_AUDIO_ROW_H = 40;

export interface GlobalAudioLaneProps {
  readonly project: Project;
  readonly pps: number;
  readonly selectedAudioId: string | null;
  readonly onSelectAudio: (id: string | null) => void;
  readonly onCommitProject: (next: Project, note: string) => Promise<string>;
  readonly onError: (message: string | null) => void;
}

export function GlobalAudioLane({
  project,
  pps,
  selectedAudioId,
  onSelectAudio,
  onCommitProject,
  onError,
}: GlobalAudioLaneProps) {
  const blocks = mainAudioOf(project);
  const beats = useMemo(() => beatTimesOf(project.beats), [project.beats]);
  const projectRef = useRef(project);
  projectRef.current = project;
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
  const commit = (block: CoreAudioBlock, mode: AudioDragMode, geometry: AudioGeometry): void => {
    try {
      const next = patchMainAudio(projectRef.current, block.id, geometryPatch(geometry));
      void onCommitProject(next, mode === 'move' ? '移动主轨音频' : '裁切主轨音频').catch((error: unknown) =>
        onError(messageOf(error)),
      );
    } catch (error) {
      onError(messageOf(error));
    }
  };
  const { dragView, beginDrag } = useAudioLaneDrag(pps, onSelectAudio, commit, onError, beats);
  return (
    <div
      className="clip-gtl-audio-row"
      data-testid="clip-gtl-audio-row"
      style={{ height: MAIN_AUDIO_ROW_H }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onSelectAudio(null);
      }}
    >
      {blocks.length === 0 ? (
        <span
          className="clip-tl-help clip-gtl-audio-help"
          data-testid="clip-gtl-audio-help"
          title="主轨音频（BGM）：先点左下固有素材「音频 +」在主轨加 2s 空占位，再在右栏属性坞导入音频。"
          aria-label="主轨音频操作说明"
        >
          ?
        </span>
      ) : null}
      {blocks.map((block) => {
        const geometry = dragView?.id === block.id ? dragView.geometry : { at: block.at, dur: block.dur, srcOffset: block.srcOffset ?? 0 };
        return (
          <AudioBlockView
            key={block.id}
            block={block}
            scope="main"
            left={geometry.at * pps}
            width={Math.max(geometry.dur * pps, 6)}
            selected={selectedAudioId === block.id}
            dragging={dragView?.id === block.id}
            onBodyDown={(event) => beginDrag(event, block, 'move')}
            onLeftDown={(event) => beginDrag(event, block, 'left')}
            onRightDown={(event) => beginDrag(event, block, 'right')}
          />
        );
      })}
    </div>
  );
}