// 剪辑区选中目标与右栏面板路由的纯判断：不碰 React / DOM，顺序与旧 JSX 条件保持一致。
import type { ClipCore } from '../../contract/schema/clip-core.ts';

export type RightPanelKind = 'closed' | 'panel' | 'camera' | 'audio' | 'inspector';

export interface RightPanelInput {
  readonly rightOpen: boolean;
  readonly hasClip: boolean;
  readonly cameraSelected: boolean;
  readonly hasSelected: boolean;
  /** 当前选中的音频块存在（主轨 / 子轨均可，主轨在无片段加载时也要能显示属性坞）。 */
  readonly hasAudio?: boolean;
}

/**
 * 右栏显示哪一个面板（互斥优先级：关闭 > 镜头 > 音频 > 面板 > 实例属性）。
 * 音频选中优先于 hasClip，保证主轴选主轨音频时右栏仍是音频属性坞。
 */
export function rightPanelOf(input: RightPanelInput): RightPanelKind {
  const { rightOpen, hasClip, cameraSelected, hasSelected, hasAudio = false } = input;
  if (!rightOpen) return 'closed';
  if (hasAudio) return 'audio';
  if (!hasClip || (!cameraSelected && !hasSelected)) return 'panel';
  if (cameraSelected) return 'camera';
  return 'inspector';
}

export type DeleteTarget = 'beat' | 'camera-key' | 'pose-key' | 'instance' | 'none';

export interface DeleteTargetInput {
  readonly clip: ClipCore | null;
  readonly selectedBeatAt: number | null;
  readonly cameraSelected: boolean;
  readonly selectedCameraKey: number | null;
  readonly selectedId: string | null;
  readonly selectedKey: number | null;
  readonly instanceExists: boolean;
}

/**
 * Delete / Backspace 的唯一删除目标（优先级与旧 deleteSelection 完全一致）：
 * 拍点 > 镜头帧 > 姿态关键帧 > 实例；无片段 / 实例不存在时返回 none。
 */
export function deleteTargetOf(input: DeleteTargetInput): DeleteTarget {
  const { clip, selectedBeatAt, cameraSelected, selectedCameraKey, selectedId, selectedKey, instanceExists } = input;
  if (selectedBeatAt !== null) return 'beat';
  if (clip === null) return 'none';
  if (cameraSelected && selectedCameraKey !== null) return 'camera-key';
  if (selectedId === null) return 'none';
  if (!instanceExists) return 'none';
  if (selectedKey !== null) return 'pose-key';
  return 'instance';
}