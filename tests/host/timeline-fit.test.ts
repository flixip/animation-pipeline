// 时间轴适配规则：整段放得下就适配全段；块平均宽低于可读下限就停在那个缩放，
// 从 t=0 起排、右边溢出交给横向滚动（音频块不参与平均，避免长 BGM 把短块压没）。
import { describe, expect, it } from 'vitest';
import { FIT_MIN_BLOCK_PX, fitTimelinePps } from '../../host/clip/timeline-fit';

const base = { minPps: 0.5, maxPps: 400 };

describe('fitTimelinePps · 适配不硬塞小 block', () => {
  it('短片段整段放得下且块平均宽够：直接适配全段', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 10, blockDurs: [2, 3] });
    expect(pps).toBeCloseTo(90, 9);
    expect(2.5 * pps).toBeGreaterThanOrEqual(FIT_MIN_BLOCK_PX);
  });

  it('长片段 + 短块：停在平均块宽下限，右边自然溢出留给横向滚动', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 286, blockDurs: [2, 2] });
    expect(pps).toBeCloseTo(FIT_MIN_BLOCK_PX / 2, 9);
    expect(2 * pps).toBeCloseTo(FIT_MIN_BLOCK_PX, 9);
    expect(286 * pps).toBeGreaterThan(900);
  });

  it('长块本身够长（单块 286s）：允许整段缩进视口，不再被旧最小 pps 卡住', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 286, blockDurs: [286] });
    expect(pps).toBeCloseTo(900 / 286, 9);
    expect(286 * pps).toBeCloseTo(900, 9);
  });

  it('没有视觉块（纯音频）：按整段适配', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 286, blockDurs: [] });
    expect(pps).toBeCloseTo(900 / 286, 9);
  });

  it('长主轨音频撑长总时长时，仍按短片段平均宽下限保护', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 300, blockDurs: [2, 2, 2] });
    expect(pps).toBeCloseTo(36, 9);
    expect(pps * 300).toBeGreaterThan(900);
  });

  it('平均块宽下限超过放大上限时夹在 maxPps', () => {
    const pps = fitTimelinePps({ ...base, viewportW: 900, duration: 10, blockDurs: [0.05, 0.05] });
    expect(pps).toBe(400);
  });

  it('非法视口 / 时长回退 minPps', () => {
    expect(fitTimelinePps({ ...base, viewportW: 0, duration: 10, blockDurs: [2] })).toBe(0.5);
    expect(fitTimelinePps({ ...base, viewportW: 900, duration: 0, blockDurs: [2] })).toBe(0.5);
  });
});