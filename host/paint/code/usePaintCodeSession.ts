// 绘画区程序化实例的会话值：属性现值 + 边界状态（当前动作参数），随素材加载 / 切换重置。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionParams, Material } from '../../../contract/types.ts';
import { resolvePropertyDefaults } from '../../../runtime/action-wrap.ts';

export function usePaintCodeSession(material: Material | null, root: string | null) {
  const [props, setProps] = useState<Readonly<Record<string, number>>>({});
  const propsRef = useRef(props);
  propsRef.current = props;
  const [boundary, setBoundary] = useState<ActionParams>({});
  const boundaryRef = useRef(boundary);
  boundaryRef.current = boundary;
  const setBoundaryState = useCallback((next: ActionParams): void => {
    boundaryRef.current = next;
    setBoundary(next);
  }, []);
  const applyProps = useCallback((next: Readonly<Record<string, number>>): void => {
    propsRef.current = next;
    setProps(next);
  }, []);
  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    if (material === null) {
      loadedKey.current = null;
      setProps({});
      setBoundaryState({});
      return;
    }
    const key = `${root ?? ''}|${material.kind}`;
    if (loadedKey.current === key) {
      // 同一素材只因 customActions 等元数据重载：保留当前预览值，别把拖过的属性打回默认。
      setProps((prev) => resolvePropertyDefaults(material.properties, prev));
      return;
    }
    loadedKey.current = key;
    setProps(resolvePropertyDefaults(material.properties));
    setBoundaryState({});
  }, [material, root, setBoundaryState]);

  return { props, propsRef, boundary, boundaryRef, applyProps, setBoundaryState };
}