const SYNC_BEGIN = '\x1b[?2026h';
const SYNC_END = '\x1b[?2026l';
const MAX_CARRY = 7;

export interface SyncOutputState {
  active: boolean;
  sawEnd: boolean;
  carry: string;
}

/**
 * Tracks DEC Mode 2026 synchronized output (`CSI ? 2026 h` / `CSI ? 2026 l`)
 * across arbitrary PTY chunk boundaries using a 7-byte carry tail.
 */
export function updateSyncOutputState(
  currentActive: boolean,
  chunk: string,
  prevCarry = ''
): SyncOutputState {
  const combined = prevCarry + chunk;
  const lastBegin = combined.lastIndexOf(SYNC_BEGIN);
  const lastEnd = combined.lastIndexOf(SYNC_END);

  let active = currentActive;
  let sawEnd = false;
  if (lastBegin !== -1 || lastEnd !== -1) {
    active = lastBegin > lastEnd;
    sawEnd = lastEnd > lastBegin;
  }

  const carry =
    combined.length > MAX_CARRY
      ? combined.slice(combined.length - MAX_CARRY)
      : combined;

  return { active, sawEnd, carry };
}
