// 音频路径 / 试听 URL / 时长探测：只处理浏览器侧的音频元信息，不碰编辑数据。
import type { WriterTarget } from '../store/dispatch.ts';

export const AUDIO_FILE_RE = /\.(wav|mp3|ogg|m4a|aac|flac|webm|opus)$/i;

/** 取路径最后一段做展示名；空占位显示「未导入」。 */
export function audioFileName(src: string): string {
  if (src === '') return '未导入';
  const parts = src.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || src;
}

/** 给 `<audio>` / 时长探测用的 writer 资产地址（带 root 查询串，因为媒体标签发不出请求头）。 */
export function audioAssetUrl(target: WriterTarget | null, src: string): string | null {
  if (target === null || src === '') return null;
  return `${target.base}/asset?path=${encodeURIComponent(src)}&root=${encodeURIComponent(target.root)}`;
}

/** 在浏览器里用临时 `<audio>` 读元数据得到源音频总时长（秒）。 */
export function probeAudioDuration(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    let settled = false;
    let timer = 0;
    const cleanup = (): void => {
      settled = true;
      window.clearTimeout(timer);
      audio.removeAttribute('src');
      audio.load();
    };
    const fail = (message: string): void => {
      if (settled) return;
      cleanup();
      reject(new Error(message));
    };
    timer = window.setTimeout(() => {
      fail('读取音频时长超时（8s）');
    }, 8000);
    const done = (): void => {
      if (settled) return;
      const duration = audio.duration;
      if (Number.isFinite(duration) && duration > 0) {
        cleanup();
        resolve(duration);
        return;
      }
      fail('无法读取音频时长：文件可能损坏或浏览器不支持该格式');
    };
    audio.addEventListener('loadedmetadata', done, { once: true });
    audio.addEventListener('error', () => fail('无法加载音频：文件可能损坏或格式不受支持'), { once: true });
    audio.src = url;
  });
}

export const formatSec = (sec: number): string => `${sec.toFixed(2)}s`;