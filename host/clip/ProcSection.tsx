// 剪辑区右栏「程序化实例」段：连续属性面板（改数值自动落 propTracks 关键帧）
// + 动作包装分区（从当前播放头烘焙成关键帧）+ 兼容旧 inspect spec 字段。
import { useEffect, useState } from 'react';
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import type { Material, PropertySpec } from '../../contract/types.ts';
import { evaluateInstanceProps } from '../../runtime/core-eval.ts';
import { CoreEditError } from '../app/core-errors.ts';
import { patchCoreSpec } from '../app/core-edit.ts';
import { writeCorePropKey } from '../app/core-prop-edit.ts';
import { inspectCodeMaterial } from './clip-material.ts';
import { NumField } from './NumField.tsx';
import { ProcActionsBlock } from './ProcActions.tsx';
import { ProcFields } from './ProcFields.tsx';
import { roundT } from './clip-ops.ts';
import type { ClipToastKind } from './ClipToast.tsx';

export interface ProcSectionProps {
  readonly clip: ClipCore;
  readonly instance: ClipInstance;
  readonly protoKind: string;
  readonly material: Material | null;
  readonly materialError: string | null;
  readonly localT: number;
  readonly inside: boolean;
  readonly fps: number;
  readonly onPreview: (next: ClipCore) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onNotify?: (message: string, kind?: ClipToastKind) => void;
  readonly onCancel: () => void;
  readonly onBaseline: () => void;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function PropRow({ clip, instance, propId, spec, value, localT, disabled, propDefaults, onPreview, onCommit, onFail }: {
  readonly clip: ClipCore;
  readonly instance: ClipInstance;
  readonly propId: string;
  readonly spec: PropertySpec;
  readonly value: number;
  readonly localT: number;
  readonly disabled: boolean;
  readonly propDefaults: Readonly<Record<string, number>>;
  readonly onPreview: (next: ClipCore) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onFail: (message: string) => void;
}) {
  const locked = disabled || !spec.writable;
  const preview = (next: number): void => {
    try {
      onPreview(writeCorePropKey(clip, instance.id, localT, propId, next, propDefaults));
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
    }
  };
  const commit = (next: number): boolean => {
    try {
      onCommit(
        writeCorePropKey(clip, instance.id, localT, propId, next, propDefaults),
        `在 ${localT}s 自动落帧 ${propId}=${next}`,
      );
      return true;
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
      onFail(error.message);
      return false;
    }
  };
  const keyCount = instance.propTracks?.[propId]?.length ?? 0;
  return (
    <div data-testid={`ci-prop-row-${propId}`}>
      <div className="ci-proc-row">
        <span className="ci-proc-label">{spec.label}</span>
        <div className="ci-proc-control">
          <NumField
            testId={`ci-prop-${propId}`}
            value={value}
            step={spec.step ?? 1}
            min={spec.min}
            max={spec.max}
            disabled={locked}
            onPreview={preview}
            onCommit={commit}
          />
          <span className="ci-unit">{spec.unit ?? ''}</span>
          <span className="ci-proc-meta" data-testid={`ci-prop-keys-${propId}`}>{keyCount > 0 ? `${keyCount} 帧` : '静态'}</span>
        </div>
      </div>
    </div>
  );
}

function ProcPropsBlock({ clip, instance, propEntries, values, localT, inside, propDefaults, onPreview, onCommit, onFail }: {
  readonly clip: ClipCore;
  readonly instance: ClipInstance;
  readonly propEntries: readonly (readonly [string, PropertySpec])[];
  readonly values: Readonly<Record<string, number>>;
  readonly localT: number;
  readonly inside: boolean;
  readonly propDefaults: Readonly<Record<string, number>>;
  readonly onPreview: (next: ClipCore) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onFail: (message: string) => void;
}) {
  if (propEntries.length === 0) return null;
  return (
    <div data-testid="ci-proc-props">
      <div className="skbound-head">属性<span className="skbound-count">· 自动落帧</span></div>
      {propEntries.map(([id, spec]) => (
        <PropRow
          key={id}
          clip={clip}
          instance={instance}
          propId={id}
          spec={spec}
          value={values[id] ?? spec.default}
          localT={localT}
          disabled={!inside}
          propDefaults={propDefaults}
          onPreview={onPreview}
          onCommit={onCommit}
          onFail={onFail}
        />
      ))}
    </div>
  );
}

export function ProcSection(props: ProcSectionProps) {
  const { clip, instance, protoKind, material, materialError, localT, inside, fps, onPreview, onCommit } = props;
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => setNotice(null), [instance.id, protoKind]);
  const fail = (message: string): void => setNotice(message);
  const actionFail = (message: string): void => {
    if (props.onNotify !== undefined) props.onNotify(message, 'warn');
    else setNotice(message);
  };
  const legacyGroups = material === null ? [] : inspectCodeMaterial(material, instance);
  const propEntries = material === null ? [] : Object.entries(material.properties).filter(([, spec]) => spec.exposed);
  const propDefaults = Object.fromEntries(propEntries.map(([id, spec]) => [id, spec.default]));
  const actions = material?.actions ?? [];
  const values = evaluateInstanceProps(instance, roundT(localT));
  const preview = (next: ClipCore): void => { setNotice(null); onPreview(next); };
  const commit = (next: ClipCore, note: string): void => { setNotice(null); onCommit(next, note); };
  return (
    <section className="ci-sec" data-testid="ci-proc">
      <div className="ci-sec-title">程序化实例<span className="ci-sec-sub">{protoKind}</span></div>
      {material === null ? (
        <p className="ci-note ci-warn" role={materialError === null ? undefined : 'alert'}>
          {materialError === null ? '程序化素材加载中…' : `程序化素材加载失败：${materialError}`}
        </p>
      ) : (
        <>
          {!inside ? <p className="ci-note">播放头不在这个实例的存在区间内：属性与动作先灰掉。</p> : null}
          {notice !== null ? <p className="ci-note ci-warn" role="alert" data-testid="ci-proc-error">{notice}</p> : null}
          <ProcPropsBlock clip={clip} instance={instance} propEntries={propEntries} values={values} localT={localT}
            inside={inside} propDefaults={propDefaults} onPreview={preview} onCommit={commit} onFail={fail} />
          <ProcActionsBlock clip={clip} instance={instance} actions={actions} localT={localT}
            inside={inside} fps={fps} propDefaults={propDefaults} onCommit={commit} onFail={actionFail} />
          {legacyGroups.length === 0 ? null : (
            <div data-testid="ci-proc-legacy">
              <div className="skbound-head">素材参数</div>
              <ProcFields
                groups={legacyGroups}
                spec={instance.spec}
                onPreview={(key, value) => onPreview(writeSpecPatch(clip, instance, key, value))}
                onCommit={(key, value) => {
                  try {
                    const next = writeSpecPatch(clip, instance, key, value);
                    setNotice(null);
                    onCommit(next, `改 ${instance.id} 参数 ${key}=${String(value)}`);
                    return true;
                  } catch (error) {
                    if (!(error instanceof CoreEditError)) throw error;
                    setNotice(error.message);
                    return false;
                  }
                }}
                onCancel={props.onCancel}
                onBaseline={props.onBaseline}
              />
            </div>
          )}
          {propEntries.length === 0 && actions.length === 0 && legacyGroups.length === 0 ? (
            <p className="ci-note">这个程序化素材没有声明属性 / 动作 / 参数。</p>
          ) : null}
        </>
      )}
    </section>
  );
}

/** 旧 spec 字段仍走 patchCoreSpec（直接改 instance.spec）。 */
function writeSpecPatch(clip: ClipCore, instance: ClipInstance, key: string, value: unknown): ClipCore {
  return patchCoreSpec(clip, instance.id, { [key]: value });
}