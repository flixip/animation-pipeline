// 假 HTMLAudioElement：音频引擎单测注入工厂用，可手动控制 readyState / currentTime / seeking。
export class FakeAudioElement {
  /** 最近一批实例（测试 stub 全局 Audio 时用它取元素）。 */
  static instances: FakeAudioElement[] = [];

  preload = '';
  dataset: Record<string, string> = {};
  src = '';
  volume = 1;
  muted = false;
  playbackRate = 1;
  readyState = 0;
  seeking = false;
  currentTime = 0;
  paused = true;
  loadCalls = 0;
  pauseCalls = 0;
  playCalls = 0;
  srcRemoved = false;

  constructor() {
    FakeAudioElement.instances.push(this);
  }

  play(): Promise<void> {
    this.playCalls += 1;
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCalls += 1;
    this.paused = true;
  }

  load(): void {
    this.loadCalls += 1;
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.srcRemoved = true;
  }
}

/** 收集元素实例的工厂：返回 createAudio 与元素数组，便于用例操控假音频状态。 */
export function trackedAudioFactory(): {
  readonly createAudio: () => HTMLAudioElement;
  readonly elements: readonly FakeAudioElement[];
} {
  const elements: FakeAudioElement[] = [];
  const createAudio = (): HTMLAudioElement => {
    const el = new FakeAudioElement();
    elements.push(el);
    return el as unknown as HTMLAudioElement;
  };
  return { createAudio, elements };
}
