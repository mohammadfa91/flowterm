import { describe, expect, it } from 'vitest';
import {
  collectSessionIds,
  countPanes,
  createLeafTab,
  reconcileTabsWithSessions,
  updateSplitRatio,
} from '../src/webview/splitLayout';

describe('splitLayout tree helpers', () => {
  it('splits horizontally and vertically and collapses parent split when closing a pane', () => {
    let tabs = [createLeafTab('s1')];
    tabs = reconcileTabsWithSessions(tabs, ['s1', 's2'], {
      targetSessionId: 's1',
      direction: 'horizontal',
    });

    expect(tabs).toHaveLength(1);
    expect(countPanes(tabs[0].root)).toBe(2);
    expect(collectSessionIds(tabs[0].root)).toEqual(['s1', 's2']);
    expect(tabs[0].focusedSessionId).toBe('s2');

    // Split second pane vertically and spawn third session
    tabs = reconcileTabsWithSessions(tabs, ['s1', 's2', 's3'], {
      targetSessionId: 's2',
      direction: 'vertical',
    });
    expect(tabs).toHaveLength(1);
    expect(countPanes(tabs[0].root)).toBe(3);
    expect(collectSessionIds(tabs[0].root)).toEqual(['s1', 's2', 's3']);

    // Closing s2 collapses inner split cleanly while preserving s1 + s3
    tabs = reconcileTabsWithSessions(tabs, ['s1', 's3'], null);
    expect(tabs).toHaveLength(1);
    expect(countPanes(tabs[0].root)).toBe(2);
    expect(collectSessionIds(tabs[0].root)).toEqual(['s1', 's3']);
  });

  it('creates new standalone tab when no pending split is requested and clamps split ratios', () => {
    let tabs = [createLeafTab('s1')];
    tabs = reconcileTabsWithSessions(tabs, ['s1', 's2'], {
      targetSessionId: 's1',
      direction: 'horizontal',
    });
    tabs = reconcileTabsWithSessions(tabs, ['s1', 's2', 's3'], null);

    expect(tabs).toHaveLength(2);
    expect(collectSessionIds(tabs[0].root)).toEqual(['s1', 's2']);
    expect(collectSessionIds(tabs[1].root)).toEqual(['s3']);

    if (tabs[0].root.kind === 'split') {
      const updated = updateSplitRatio(tabs[0].root, tabs[0].root.id, 0.99);
      expect(updated.kind === 'split' ? updated.ratio : 0).toBe(0.85);
    }
  });
});
