// 时间轴滚轮约定（主轴时间轨 / 片段内轴共用）：
//   - Ctrl / Cmd + 滚轮：以指针为锚缩放（交给调用方算 pps）；
//   - 竖向滚轮：有横向溢出时转横向滚动（鼠标滚轮也能滚长音频，不再只认 Shift）；
//   - Shift + 竖向滚轮：始终横向滚动；触控板横向 deltaX 交给浏览器原生处理。
export type TimelineWheelZoom = (factor: number, clientX: number) => void;

export function attachTimelineWheel(el: HTMLElement, onZoom: TimelineWheelZoom): () => void {
  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      onZoom(Math.exp(-event.deltaY * 0.0015), event.clientX);
      return;
    }
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
    const dy = event.deltaY * unit;
    const dx = event.deltaX * unit;
    if (Math.abs(dy) <= Math.abs(dx)) return;
    if (event.shiftKey || el.scrollWidth > el.clientWidth + 1) {
      event.preventDefault();
      el.scrollLeft += dy;
    }
  };
  el.addEventListener('wheel', onWheel, { passive: false });
  return () => el.removeEventListener('wheel', onWheel);
}