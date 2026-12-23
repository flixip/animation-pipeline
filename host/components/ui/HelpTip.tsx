// 能力点旁的圆形问号 helper：说明收进 title 气泡，dock 主体不再常驻大段帮助文案。
import type { MouseEvent } from 'react';

export interface HelpTipProps {
  readonly text: string;
  readonly testId?: string;
}

export function HelpTip({ text, testId }: HelpTipProps) {
  const keepOpen = (event: MouseEvent<HTMLElement>): void => {
    // 放在 <summary> 里时，点问号只用于查看提示，不折叠所在分区。
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <i className="help-tip" role="img" aria-label={text} title={text} data-testid={testId} onClick={keepOpen}>
      ?
    </i>
  );
}