export const VIRTUAL_THRESHOLD = 350;

export interface VirtualWindowParams {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  estimatedRowHeight: number;
  isPinnedBottom: boolean;
  overscan?: number;
}

export interface VirtualWindowRange {
  startIdx: number;
  endIdx: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
}

/**
 * Computes a stable virtualized slice window for large scrollback buffers while
 * rendering all lines directly when below `VIRTUAL_THRESHOLD`.
 */
export function computeVirtualWindow(
  params: VirtualWindowParams
): VirtualWindowRange {
  const { totalCount, scrollTop, viewportHeight, estimatedRowHeight, isPinnedBottom } =
    params;

  if (totalCount <= 0) {
    return { startIdx: 0, endIdx: -1, topSpacerPx: 0, bottomSpacerPx: 0 };
  }

  if (totalCount <= VIRTUAL_THRESHOLD) {
    return {
      startIdx: 0,
      endIdx: totalCount - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    };
  }

  const overscan = params.overscan ?? 60;
  const rowH = Math.max(12, estimatedRowHeight);
  const visibleCount = Math.max(10, Math.ceil(Math.max(120, viewportHeight) / rowH));

  let startIdx: number;
  let endIdx: number;

  if (isPinnedBottom) {
    endIdx = totalCount - 1;
    startIdx = Math.max(0, totalCount - (visibleCount + overscan * 2));
  } else {
    const firstVisible = Math.floor(Math.max(0, scrollTop) / rowH);
    startIdx = Math.max(0, firstVisible - overscan);
    endIdx = Math.min(totalCount - 1, firstVisible + visibleCount + overscan);
  }

  const topSpacerPx = Math.round(startIdx * rowH);
  const bottomSpacerPx = Math.max(0, Math.round((totalCount - 1 - endIdx) * rowH));

  return { startIdx, endIdx, topSpacerPx, bottomSpacerPx };
}
