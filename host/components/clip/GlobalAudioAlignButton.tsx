// 主轨「音频对拍」按钮：把 project.mainAudio 各块起点对齐到最近拍点（0.5s 内）。
import type { Project } from '../../../contract/schema/project.ts';
import { beatTimesOf } from '../../../runtime/beat.ts';
import { alignMainAudioToBeats } from '../../clip/audio-beat.ts';
import { mainAudioOf } from '../../clip/audio-read.ts';

export interface GlobalAudioAlignButtonProps {
  readonly project: Project;
  readonly onCommitProject: (next: Project, note: string) => Promise<string>;
  readonly onError: (message: string | null) => void;
}

export function GlobalAudioAlignButton({ project, onCommitProject, onError }: GlobalAudioAlignButtonProps) {
  const beats = beatTimesOf(project.beats);
  const hasAudio = mainAudioOf(project).length > 0;
  const align = (): void => {
    try {
      const result = alignMainAudioToBeats(project, beats);
      if (!result.changed) {
        onError('主轨音频起点已在最近拍点上');
        return;
      }
      onError(null);
      void onCommitProject(result.project, `主轨音频对齐拍点（${result.moved} 块）`).catch((error: unknown) => {
        onError(error instanceof Error ? error.message : String(error));
      });
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <button
      type="button"
      className="clip-gtl-add clip-gtl-audio-align"
      data-testid="clip-gtl-audio-align-beat"
      disabled={!hasAudio || beats.length === 0}
      title="把主轨所有音频起点对齐到最近拍点（0.5s 内）；拖动音频起点 6px 内自动吸附拍点"
      onClick={align}
    >
      音频对拍
    </button>
  );
}