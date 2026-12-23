// 动作参数控件：按 ActionParamSpec 渲染 choice / number / text；绘画区试播与剪辑区加动作共用。
import type { ActionParamValue, ActionParams, ActionWrap } from '../../../contract/types.ts';

export function ActionParamFields({
  action,
  values,
  onChange,
  disabled,
  testIdPrefix,
}: {
  readonly action: ActionWrap;
  readonly values: ActionParams;
  readonly onChange: (id: string, value: ActionParamValue) => void;
  readonly disabled?: boolean;
  readonly testIdPrefix: string;
}) {
  const specs = action.params ?? [];
  if (specs.length === 0) return null;
  return (
    <div className="action-param-row" data-testid={`${testIdPrefix}-${action.id}`}>
      {specs.map((spec) => {
        const value = values[spec.id] ?? spec.default;
        const testId = `${testIdPrefix}-${action.id}-${spec.id}`;
        const change = (next: ActionParamValue): void => onChange(spec.id, next);
        return (
          <label key={spec.id} className="action-param-field">
            <span>{spec.label}</span>
            {spec.type === 'choice' ? (
              <select
                data-testid={testId}
                value={String(value)}
                disabled={disabled}
                onChange={(event) => change(event.target.value)}
              >
                {(spec.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            ) : null}
            {spec.type === 'number' ? (
              <input
                type="number"
                data-testid={testId}
                value={typeof value === 'number' ? value : Number(spec.default)}
                min={spec.min}
                max={spec.max}
                step={spec.step ?? 1}
                disabled={disabled}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (Number.isFinite(next)) change(next);
                }}
              />
            ) : null}
            {spec.type === 'text' ? (
              <input
                type="text"
                data-testid={testId}
                value={String(value)}
                disabled={disabled}
                onChange={(event) => change(event.target.value)}
              />
            ) : null}
          </label>
        );
      })}
    </div>
  );
}