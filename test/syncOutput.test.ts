import { describe, expect, it } from 'vitest';
import { updateSyncOutputState } from '../src/extension/syncOutput';

describe('updateSyncOutputState', () => {
  it('keeps active false for normal chunks without DEC 2026 markers', () => {
    const res = updateSyncOutputState(false, 'Hello Persian سلام\r\n');
    expect(res.active).toBe(false);
    expect(res.sawEnd).toBe(false);
  });

  it('tracks begin and end sequences across separate chunks', () => {
    const s1 = updateSyncOutputState(false, '\x1b[?2026h\x1b[2Kframe part 1');
    expect(s1.active).toBe(true);
    expect(s1.sawEnd).toBe(false);

    const s2 = updateSyncOutputState(s1.active, 'frame part 2', s1.carry);
    expect(s2.active).toBe(true);
    expect(s2.sawEnd).toBe(false);

    const s3 = updateSyncOutputState(s2.active, 'done\x1b[?2026l', s2.carry);
    expect(s3.active).toBe(false);
    expect(s3.sawEnd).toBe(true);
  });

  it('detects begin and end sequences split across chunk boundaries', () => {
    const b1 = updateSyncOutputState(false, 'abc\x1b[?202');
    expect(b1.active).toBe(false);

    const b2 = updateSyncOutputState(b1.active, '6hcontent', b1.carry);
    expect(b2.active).toBe(true);
    expect(b2.sawEnd).toBe(false);

    const e1 = updateSyncOutputState(b2.active, 'tail\x1b[?202', b2.carry);
    expect(e1.active).toBe(true);

    const e2 = updateSyncOutputState(e1.active, '6l', e1.carry);
    expect(e2.active).toBe(false);
    expect(e2.sawEnd).toBe(true);
  });

  it('resolves both begin and end appearing in the same chunk', () => {
    const res = updateSyncOutputState(
      false,
      '\x1b[?2026h\x1b[2Katomic frame\x1b[?2026l'
    );
    expect(res.active).toBe(false);
    expect(res.sawEnd).toBe(true);
  });
});
