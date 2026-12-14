import { describe, expect, it } from 'vitest';
import {
  computeVirtualWindow,
  VIRTUAL_THRESHOLD,
} from '../src/webview/virtualWindow';

describe('computeVirtualWindow', () => {
  it('handles empty buffers safely', () => {
    expect(
      computeVirtualWindow({
        totalCount: 0,
        scrollTop: 0,
        viewportHeight: 500,
        estimatedRowHeight: 18,
        isPinnedBottom: true,
      })
    ).toEqual({
      startIdx: 0,
      endIdx: -1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    });
  });

  it('renders all lines without spacers below VIRTUAL_THRESHOLD', () => {
    const res = computeVirtualWindow({
      totalCount: VIRTUAL_THRESHOLD,
      scrollTop: 100,
      viewportHeight: 500,
      estimatedRowHeight: 18,
      isPinnedBottom: false,
    });
    expect(res).toEqual({
      startIdx: 0,
      endIdx: VIRTUAL_THRESHOLD - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    });
  });

  it('pins to bottom with overscan and top spacer above threshold', () => {
    const res = computeVirtualWindow({
      totalCount: 2000,
      scrollTop: 0,
      viewportHeight: 400,
      estimatedRowHeight: 20,
      isPinnedBottom: true,
      overscan: 50,
    });
    expect(res.endIdx).toBe(1999);
    expect(res.startIdx).toBe(2000 - (20 + 100));
    expect(res.topSpacerPx).toBe(res.startIdx * 20);
    expect(res.bottomSpacerPx).toBe(0);
  });

  it('computes middle window with top and bottom spacers when scrolled up', () => {
    const res = computeVirtualWindow({
      totalCount: 2000,
      scrollTop: 10000,
      viewportHeight: 400,
      estimatedRowHeight: 20,
      isPinnedBottom: false,
      overscan: 40,
    });
    expect(res.startIdx).toBe(500 - 40);
    expect(res.endIdx).toBe(500 + 20 + 40);
    expect(res.topSpacerPx).toBe(res.startIdx * 20);
    expect(res.bottomSpacerPx).toBe((1999 - res.endIdx) * 20);
  });
});
