// CLIPLAB 程序化实例操作面的共享类型（从 clip-lab.ts 抽出，避免主接口文件超尺寸硬线）。
import type { CoreActionBlock } from '../../../contract/schema/clip-action-block.ts';
import type { ActionParams, ActionParamSpec } from '../../../contract/types.ts';

export interface ClipLabProcProperty {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
  readonly default: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly continuous: boolean;
  readonly exposed: boolean;
  readonly writable: boolean;
  readonly value: number;
  readonly keyCount: number;
  readonly keys: readonly { readonly t: number; readonly v: number }[];
}

export interface ClipLabProcAction {
  readonly id: string;
  readonly label: string;
  readonly dur: number;
  readonly lockDur: boolean;
  readonly source: 'intrinsic' | 'custom';
  readonly params?: readonly ActionParamSpec[];
  readonly writes: readonly string[];
}

export interface ClipLabProcSnapshot {
  readonly ok: true;
  readonly instanceId: string;
  readonly proto: string;
  readonly kind: string;
  readonly inside: boolean;
  readonly localT: number;
  readonly values: Readonly<Record<string, number>>;
  readonly state: ActionParams;
  readonly propertyOrder: readonly string[];
  readonly properties: Readonly<Record<string, ClipLabProcProperty>>;
  readonly actions: readonly ClipLabProcAction[];
  readonly actionBlocks: readonly CoreActionBlock[];
}

export interface ClipLabProcActionOptions {
  /** clip 内绝对秒；缺省 = 当前播放头。 */
  readonly at?: number;
  /** 覆盖动作默认时长（秒）；超出存在区间且未锁会自动缩到剩余时长。 */
  readonly dur?: number;
  readonly params?: ActionParams;
  /** true = 本次加锁起止关键帧（与 UI「锁定关键帧」同一条链）。 */
  readonly lock?: boolean;
}