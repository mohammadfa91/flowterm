export type SplitDirection = 'horizontal' | 'vertical';

export type PaneNode =
  | {
      kind: 'leaf';
      sessionId: string;
    }
  | {
      kind: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: PaneNode;
      second: PaneNode;
    };

export interface TabLayout {
  tabId: string;
  root: PaneNode;
  focusedSessionId: string;
}

let splitNodeCounter = 1;

function nextSplitId(): string {
  return `split-${splitNodeCounter++}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return 0.5;
  }
  return Math.max(0.15, Math.min(0.85, ratio));
}

export function createLeafTab(sessionId: string): TabLayout {
  return {
    tabId: `tab-${sessionId}`,
    root: { kind: 'leaf', sessionId },
    focusedSessionId: sessionId,
  };
}

export function collectSessionIds(node: PaneNode): string[] {
  if (node.kind === 'leaf') {
    return [node.sessionId];
  }
  return [...collectSessionIds(node.first), ...collectSessionIds(node.second)];
}

export function countPanes(node: PaneNode): number {
  if (node.kind === 'leaf') {
    return 1;
  }
  return countPanes(node.first) + countPanes(node.second);
}

export function findFirstSessionId(node: PaneNode): string {
  if (node.kind === 'leaf') {
    return node.sessionId;
  }
  return findFirstSessionId(node.first);
}

export function containsSessionId(node: PaneNode, sessionId: string): boolean {
  if (node.kind === 'leaf') {
    return node.sessionId === sessionId;
  }
  return (
    containsSessionId(node.first, sessionId) ||
    containsSessionId(node.second, sessionId)
  );
}

export function splitPaneNode(
  node: PaneNode,
  targetSessionId: string,
  newSessionId: string,
  direction: SplitDirection
): { node: PaneNode; inserted: boolean } {
  if (node.kind === 'leaf') {
    if (node.sessionId === targetSessionId) {
      return {
        inserted: true,
        node: {
          kind: 'split',
          id: nextSplitId(),
          direction,
          ratio: 0.5,
          first: node,
          second: { kind: 'leaf', sessionId: newSessionId },
        },
      };
    }
    return { node, inserted: false };
  }

  const firstRes = splitPaneNode(
    node.first,
    targetSessionId,
    newSessionId,
    direction
  );
  if (firstRes.inserted) {
    return {
      inserted: true,
      node: { ...node, first: firstRes.node },
    };
  }

  const secondRes = splitPaneNode(
    node.second,
    targetSessionId,
    newSessionId,
    direction
  );
  if (secondRes.inserted) {
    return {
      inserted: true,
      node: { ...node, second: secondRes.node },
    };
  }

  return { node, inserted: false };
}

export function closePaneNode(
  node: PaneNode,
  targetSessionId: string
): PaneNode | null {
  if (node.kind === 'leaf') {
    return node.sessionId === targetSessionId ? null : node;
  }

  const nextFirst = closePaneNode(node.first, targetSessionId);
  if (nextFirst === null) {
    return node.second;
  }
  const nextSecond = closePaneNode(node.second, targetSessionId);
  if (nextSecond === null) {
    return node.first;
  }
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return { ...node, first: nextFirst, second: nextSecond };
}

export function updateSplitRatio(
  node: PaneNode,
  splitId: string,
  ratio: number
): PaneNode {
  if (node.kind === 'leaf') {
    return node;
  }
  if (node.id === splitId) {
    return { ...node, ratio: clampSplitRatio(ratio) };
  }
  const nextFirst = updateSplitRatio(node.first, splitId, ratio);
  const nextSecond = updateSplitRatio(node.second, splitId, ratio);
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return { ...node, first: nextFirst, second: nextSecond };
}

/**
 * Keeps UI TabLayout array synchronized with backend SessionMeta list while
 * preserving split trees and attaching newly spawned split sessions cleanly.
 */
export function reconcileTabsWithSessions(
  prevTabs: readonly TabLayout[],
  sessionIds: readonly string[],
  pendingSplit?: { targetSessionId: string; direction: SplitDirection } | null
): TabLayout[] {
  const validSet = new Set(sessionIds);
  const nextTabs: TabLayout[] = [];
  const placed = new Set<string>();

  for (const tab of prevTabs) {
    let pruned: PaneNode | null = tab.root;
    for (const sid of collectSessionIds(tab.root)) {
      if (!validSet.has(sid) && pruned) {
        pruned = closePaneNode(pruned, sid);
      }
    }
    if (!pruned) {
      continue;
    }
    const remainingIds = collectSessionIds(pruned);
    for (const sid of remainingIds) {
      placed.add(sid);
    }
    const focusedSessionId = remainingIds.includes(tab.focusedSessionId)
      ? tab.focusedSessionId
      : findFirstSessionId(pruned);
    nextTabs.push({
      tabId: tab.tabId,
      root: pruned,
      focusedSessionId,
    });
  }

  for (const sid of sessionIds) {
    if (placed.has(sid)) {
      continue;
    }
    if (pendingSplit) {
      const targetTabIdx = nextTabs.findIndex((t) =>
        containsSessionId(t.root, pendingSplit.targetSessionId)
      );
      if (targetTabIdx >= 0) {
        const res = splitPaneNode(
          nextTabs[targetTabIdx].root,
          pendingSplit.targetSessionId,
          sid,
          pendingSplit.direction
        );
        if (res.inserted) {
          nextTabs[targetTabIdx] = {
            ...nextTabs[targetTabIdx],
            root: res.node,
            focusedSessionId: sid,
          };
          placed.add(sid);
          continue;
        }
      }
    }
    nextTabs.push(createLeafTab(sid));
    placed.add(sid);
  }

  return nextTabs;
}
