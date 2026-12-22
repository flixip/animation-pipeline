// 剪辑区全局帧选择状态：单击单帧、Ctrl 点选两帧（供锁帧），以及选中帧随删帧 / 换实例自动收敛。
import { useCallback, useEffect, useState } from 'react';
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import { coreKeyTimes } from '../../contract/core-motion.ts';
import { round4 } from './clip-ops.ts';

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;

export interface ClipFrameSelectionState {
  readonly selectedKey: number | null;
  readonly selectedKeys: readonly number[];
  readonly setSelectedKey: (key: number | null) => void;
  readonly selectKeys: (keys: readonly number[]) => void;
  readonly toggleSelectedKey: (key: number) => void;
}

export function useClipFrameSelection(selected: ClipInstance | null): ClipFrameSelectionState {
  const [selectedKeys, setSelectedKeys] = useState<readonly number[]>([]);
  const selectedKey = selectedKeys.length > 0 ? selectedKeys[selectedKeys.length - 1]! : null;
  const setSelectedKey = useCallback((key: number | null): void => {
    setSelectedKeys(key === null ? [] : [round4(key)]);
  }, []);
  const selectKeys = useCallback((keys: readonly number[]): void => {
    setSelectedKeys(keys.map((key) => round4(key)));
  }, []);
  const toggleSelectedKey = useCallback((key: number): void => {
    const next = round4(key);
    setSelectedKeys((prev) => {
      const hit = prev.findIndex((item) => near(item, next));
      if (hit >= 0) return prev.filter((_, index) => index !== hit);
      if (prev.length >= 2) return [prev[prev.length - 1]!, next];
      return [...prev, next];
    });
  }, []);
  useEffect(() => {
    if (selectedKeys.length === 0) return;
    const times = selected === null ? [] : coreKeyTimes(selected);
    const valid = selectedKeys.filter((key) => times.some((time) => near(time, key)));
    if (valid.length !== selectedKeys.length) setSelectedKeys(valid);
  }, [selected, selectedKeys]);
  return { selectedKey, selectedKeys, setSelectedKey, selectKeys, toggleSelectedKey };
}