// @vitest-environment happy-dom
// useAudioPlayback：挂载即预热、离开块只暂停、二过复用同一元素、卸载释放。
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAudioPlayback } from '../../host/clip/useAudioPlayback.ts';
import type { AudioPlaybackOptions } from '../../host/clip/useAudioPlayback.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import { FakeAudioElement } from '../support/fake-audio.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const target = { base: 'http://127.0.0.1:5180', root: 'E:/proj' };

const project: Project = {
  version: 1,
  id: 'p',
  title: 't',
  clips: [],
  output: { w: 400, h: 300 },
  framing: { aspect: 4 / 3, lock: true },
  prototypes: [],
  mainAudio: [{ id: 'bgm', src: 'media/bgm.mp3', at: 0, dur: 10 }],
};
const clip: ClipCore = {
  id: 'c1',
  duration: 4,
  exit: { kind: 'cut' },
  instances: [],
  audio: [{ id: 'v', src: 'media/v.wav', at: 1, dur: 2 }],
};

function Probe(props: AudioPlaybackOptions) {
  useAudioPlayback(props);
  return null;
}

const baseProps: AudioPlaybackOptions = {
  axis: 'main',
  clip,
  clipStart: 0,
  project,
  clips: [clip],
  t: 0,
  filmT: 0.2,
  playing: false,
  filmPlaying: false,
  target,
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  FakeAudioElement.instances = [];
  (globalThis as Record<string, unknown>).Audio = FakeAudioElement;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

async function render(props: AudioPlaybackOptions): Promise<void> {
  await act(async () => {
    root.render(<Probe {...props} />);
  });
}

describe('useAudioPlayback', () => {
  it('挂载即预热：播放头未到块时全部音频已 preload，未 play', async () => {
    await render(baseProps);
    expect(FakeAudioElement.instances).toHaveLength(2);
    for (const el of FakeAudioElement.instances) {
      expect(el.preload).toBe('auto');
      expect(el.loadCalls).toBe(1);
      expect(el.paused).toBe(true);
      expect(el.playCalls).toBe(0);
    }
  });

  it('第二次经过复用同一元素：离开块只暂停，不重新 load / 不重设 src', async () => {
    await render({ ...baseProps, filmT: 1.5, filmPlaying: true });
    const first = FakeAudioElement.instances;
    await render({ ...baseProps, filmT: 0.2, filmPlaying: false });
    await render({ ...baseProps, filmT: 1.5, filmPlaying: true });
    expect(FakeAudioElement.instances).toBe(first);
    for (const el of first) {
      expect(el.loadCalls).toBe(1);
      expect(el.srcRemoved).toBe(false);
    }
  });

  it('卸载时释放全部元素', async () => {
    await render(baseProps);
    await act(async () => {
      root.unmount();
    });
    for (const el of FakeAudioElement.instances) {
      expect(el.paused).toBe(true);
      expect(el.srcRemoved).toBe(true);
    }
  });
});
