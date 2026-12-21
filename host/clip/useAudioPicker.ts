// 音频文件选择器的状态与异步动作：读工程音频树、探测时长后确认、上传本地音频并导入。
import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, RefObject } from 'react';
import type { WriterTarget } from '../store/dispatch.ts';
import { fetchAudioTree, uploadAudioAsset, type AudioTreeNode } from './audio-client.ts';
import { audioAssetUrl, probeAudioDuration } from './audio-meta.ts';

export interface AudioPickerArgs {
  readonly open: boolean;
  readonly target: WriterTarget | null;
  readonly currentSrc: string;
  readonly onPick: (src: string, sourceDur: number) => void;
  readonly onClose: () => void;
}

export interface AudioPickerModel {
  readonly tree: AudioTreeNode[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly selected: string;
  readonly setSelected: (path: string) => void;
  readonly collapsed: ReadonlySet<string>;
  readonly toggleDir: (path: string) => void;
  readonly busy: boolean;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly confirmPath: (path: string) => Promise<void>;
  readonly onFileChange: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
type SetText = (value: string | null) => void;
type SetFlag = (value: boolean) => void;

async function loadTreeInto(
  target: WriterTarget,
  setTree: (nodes: AudioTreeNode[]) => void,
  setLoading: SetFlag,
  setError: SetText,
): Promise<void> {
  setLoading(true);
  try {
    setTree(await fetchAudioTree(target));
    setError(null);
  } catch (problem) {
    setTree([]);
    setError(errorText(problem));
  } finally {
    setLoading(false);
  }
}

async function confirmAudioPath(
  target: WriterTarget | null,
  path: string,
  onPick: (src: string, sourceDur: number) => void,
  onClose: () => void,
  setBusy: SetFlag,
  setError: SetText,
): Promise<void> {
  const url = audioAssetUrl(target, path);
  if (url === null) return;
  setBusy(true);
  setError(null);
  try {
    const sourceDur = await probeAudioDuration(url);
    onPick(path, sourceDur);
    onClose();
  } catch (problem) {
    setError(errorText(problem));
  } finally {
    setBusy(false);
  }
}

async function uploadAndPick(
  target: WriterTarget,
  file: File,
  onPick: (src: string, sourceDur: number) => void,
  onClose: () => void,
  setBusy: SetFlag,
  setError: SetText,
): Promise<boolean> {
  setBusy(true);
  setError(null);
  try {
    const uploaded = await uploadAudioAsset(target, file);
    onPick(uploaded.path, uploaded.sourceDur);
    onClose();
    return false;
  } catch (problem) {
    setError(errorText(problem));
    return true;
  } finally {
    setBusy(false);
  }
}

export function useAudioPicker({ open, target, currentSrc, onPick, onClose }: AudioPickerArgs): AudioPickerModel {
  const [tree, setTree] = useState<AudioTreeNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const loadTree = (): Promise<void> => {
    if (target === null) {
      setTree([]);
      setError('还没连上 writer：无法读取工程音频文件');
      return Promise.resolve();
    }
    return loadTreeInto(target, setTree, setLoading, setError);
  };
  useEffect(() => {
    if (!open) return undefined;
    setSelected(currentSrc);
    setError(null);
    setCollapsed(new Set());
    setBusy(false);
    void loadTree();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target?.base, target?.root, currentSrc]);
  const confirmPath = async (path: string): Promise<void> => {
    if (busy || path === '') return;
    await confirmAudioPath(target, path, onPick, onClose, setBusy, setError);
  };
  const onFileChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined || target === null || busy) return;
    if (await uploadAndPick(target, file, onPick, onClose, setBusy, setError)) void loadTree();
  };
  const toggleDir = (path: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  return { tree, loading, error, selected, setSelected, collapsed, toggleDir, busy, inputRef, confirmPath, onFileChange };
}