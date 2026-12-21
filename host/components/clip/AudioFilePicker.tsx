// 音频文件选择器：读取工程内音频文件树（GET /fs/tree），或上传本地音频到 media/audio 后直接导入。
// 选完会先探测源时长，再交给属性坞的 importXxxSource 落盘；探测失败只提示，不改数据。
import type { WriterTarget } from '../../store/dispatch.ts';
import { useAudioPicker } from '../../clip/useAudioPicker.ts';
import { AudioPickerFooter } from './AudioPickerFooter.tsx';
import { AudioPickerTree } from './AudioPickerTree.tsx';

export interface AudioFilePickerProps {
  readonly open: boolean;
  readonly target: WriterTarget | null;
  readonly currentSrc: string;
  readonly onPick: (src: string, sourceDur: number) => void;
  readonly onClose: () => void;
}

export function AudioFilePicker({ open, target, currentSrc, onPick, onClose }: AudioFilePickerProps) {
  const picker = useAudioPicker({ open, target, currentSrc, onPick, onClose });
  if (!open) return null;
  return (
    <div
      className="audio-picker-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="audio-picker" data-testid="audio-picker" role="dialog" aria-modal="true" aria-label="选择音频文件">
        <header className="audio-picker-head">
          <div className="audio-picker-title">
            <strong>导入音频</strong>
            <span className="audio-picker-sub">选择工程内音频文件，或上传本地音频到 media/audio</span>
          </div>
          <button type="button" className="audio-picker-close" data-testid="audio-picker-close" title="关闭" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="audio-picker-body">
          {picker.loading ? (
            <p className="audio-picker-state">正在读取工程音频…</p>
          ) : picker.tree.length === 0 ? (
            <p className="audio-picker-state">
              工程里还没有音频文件。点左下角「上传并导入音频…」选本地文件（支持 wav / mp3 / ogg / m4a / aac / flac / webm / opus）。
            </p>
          ) : (
            <div className="audio-picker-tree" data-testid="audio-picker-tree">
              <AudioPickerTree
                nodes={picker.tree}
                depth={0}
                collapsed={picker.collapsed}
                selected={picker.selected}
                onToggle={picker.toggleDir}
                onSelect={picker.setSelected}
                onConfirm={(path) => void picker.confirmPath(path)}
              />
            </div>
          )}
          {picker.error === null ? null : (
            <div className="audio-picker-error" role="alert" data-testid="audio-picker-error">
              {picker.error}
            </div>
          )}
          <div className="audio-picker-current" title={currentSrc}>
            当前：{currentSrc === '' ? '未导入（空占位）' : currentSrc}
          </div>
        </div>
        <AudioPickerFooter
          inputRef={picker.inputRef}
          busy={picker.busy}
          canUpload={target !== null}
          canConfirm={picker.selected !== '' && picker.selected !== currentSrc}
          onFileChange={(event) => void picker.onFileChange(event)}
          onClose={onClose}
          onConfirm={() => void picker.confirmPath(picker.selected)}
        />
      </section>
    </div>
  );
}