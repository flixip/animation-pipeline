// 剪辑区左栏「固有素材」与「其他素材」两份列表：从 ClipShell 搬出，保持原有样式与 data-testid。
import type { Prototype } from '../../contract/schema/prototype.ts';
import { emptyMaterialReason } from './clip-ops.ts';

export interface ClipBuiltinMaterialsProps {
  readonly axis: 'main' | 'clip';
  readonly hasClips: boolean;
  readonly hasClip: boolean;
  readonly onAddText: () => void;
  readonly onAddCard: () => void;
  readonly onAddAudio: () => void;
}

export function ClipBuiltinMaterials(props: ClipBuiltinMaterialsProps) {
  const { axis, hasClips, hasClip, onAddText, onAddCard, onAddAudio } = props;
  return (
    <>
      <div className="clip-left-head">
        <span>固有素材</span>
        <span className="clip-left-count">3</span>
      </div>
      <ul className="clip-proto-list clip-builtin-list" data-testid="builtin-materials">
        <li>
          <button
            type="button"
            data-testid="add-textbox"
            title="加入一个文字框（剪辑区固有素材，不依赖原型；宽度限制换行，高度自动包住文字不裁剪）"
            disabled={!hasClip}
            onClick={onAddText}
          >
            <span className="clip-builtin-icon">T</span>
            <span className="clip-inst-name">文字框</span>
            <span className="clip-proto-engine">固有</span>
            <span className="clip-proto-add">＋</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            data-testid="add-card"
            title="加入一个卡片（剪辑区固有素材：宽高独立自由拉伸、圆角、填充、描边、平移旋转）"
            disabled={!hasClip}
            onClick={onAddCard}
          >
            <span className="clip-builtin-icon clip-card-icon" aria-hidden="true" />
            <span className="clip-inst-name">卡片</span>
            <span className="clip-proto-engine">固有</span>
            <span className="clip-proto-add">＋</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            data-testid="add-audio"
            title={
              axis === 'main'
                ? '在主轨加一个 2s 空音频占位（一般 BGM）；随后在右栏实例属性里导入音频路径'
                : '在子轨加一个 2s 空音频占位（片段内配音）；随后在右栏实例属性里导入音频路径'
            }
            disabled={axis === 'main' ? !hasClips : !hasClip}
            onClick={onAddAudio}
          >
            <span className="clip-builtin-icon clip-audio-icon" aria-hidden="true">
              ♪
            </span>
            <span className="clip-inst-name">音频</span>
            <span className="clip-proto-engine">固有</span>
            <span className="clip-proto-add">＋</span>
          </button>
        </li>
      </ul>
    </>
  );
}

export interface ClipOtherMaterialsProps {
  readonly prototypes: readonly Prototype[];
  readonly materialErrors: ReadonlyMap<string, string>;
  readonly hasClip: boolean;
  readonly onAddInstance: (proto: Prototype) => void;
}

export function ClipOtherMaterials({ prototypes, materialErrors, hasClip, onAddInstance }: ClipOtherMaterialsProps) {
  return (
    <>
      <div className="clip-left-head">
        <span>其他素材</span>
        <span className="clip-left-count">{prototypes.length}</span>
      </div>
      {prototypes.length === 0 ? (
        <p className="clip-left-empty">工程里还没有其他原型素材：可以去绘画台做一份，或直接用上面的固有素材。</p>
      ) : (
        <ul className="clip-proto-list" data-testid="other-materials">
          {prototypes.map((proto) => {
            const empty = emptyMaterialReason(proto);
            const procIssue = proto.engine === 'code' ? materialErrors.get(proto.kind) : undefined;
            return (
              <li key={proto.kind}>
                <button
                  type="button"
                  className={empty === null ? undefined : 'clip-proto-empty'}
                  data-testid={`material-${proto.kind}`}
                  data-empty={empty === null ? '0' : '1'}
                  data-code-error={procIssue === undefined ? '0' : '1'}
                  title={
                    procIssue !== undefined
                      ? `程序化素材加载失败：${procIssue}`
                      : empty === null
                        ? `加一个 ${proto.kind} 实例（存在块从播放头开始 2s，居中落在画幅里）`
                        : `空素材：素材「${proto.kind}」${empty}，加入会被拦截；请先去绘画台给它补上图形。`
                  }
                  disabled={!hasClip}
                  onClick={() => onAddInstance(proto)}
                >
                  <span className={`clip-dot clip-dot-${proto.engine}`} />
                  <span className="clip-inst-name">{proto.kind}</span>
                  {empty === null ? null : (
                    <span className="clip-proto-warn" data-testid="material-empty-tag">
                      空
                    </span>
                  )}
                  {procIssue === undefined ? null : (
                    <span className="clip-proto-warn" data-testid="material-error-tag" title={procIssue}>
                      错
                    </span>
                  )}
                  <span className="clip-proto-engine">{proto.engine}</span>
                  <span className="clip-proto-add">＋</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}