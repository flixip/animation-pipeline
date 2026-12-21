// 音频选择器底栏：上传本地音频按钮 + 取消 / 导入所选。
import type { ChangeEvent, RefObject } from 'react';

export interface AudioPickerFooterProps {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly busy: boolean;
  readonly canUpload: boolean;
  readonly canConfirm: boolean;
  readonly onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}

export function AudioPickerFooter({
  inputRef,
  busy,
  canUpload,
  canConfirm,
  onFileChange,
  onClose,
  onConfirm,
}: AudioPickerFooterProps) {
  return (
    <footer className="audio-picker-foot">
      <input
        ref={inputRef}
        className="audio-picker-file-input"
        type="file"
        accept=".wav,.mp3,.ogg,.m4a,.aac,.flac,.webm,.opus,audio/*"
        data-testid="audio-picker-upload-input"
        onChange={onFileChange}
      />
      <button
        type="button"
        className="audio-picker-btn"
        data-testid="audio-picker-upload"
        disabled={busy || !canUpload}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? '处理中…' : '上传并导入音频…'}
      </button>
      <span className="audio-picker-grow" />
      <button type="button" className="audio-picker-btn" onClick={onClose}>
        取消
      </button>
      <button
        type="button"
        className="audio-picker-btn audio-picker-primary"
        data-testid="audio-picker-confirm"
        disabled={busy || !canConfirm}
        onClick={onConfirm}
      >
        {busy ? '处理中…' : '导入所选'}
      </button>
    </footer>
  );
}