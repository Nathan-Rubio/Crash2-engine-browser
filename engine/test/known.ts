// Script faults the tests know about and that come from parts of the game not ported yet, by level.
//
// - Level 03 (Tiny): Taz3C's event 3 handler (@182) picks a random platform (entities 100-108, TazOC) until it finds
//   one in state 1 (state flag 8); in the tests it runs while the platforms are still rising in state 4, so the loop
//   never ends. No event reaches Taz3C through gool_send_event in the test, so what starts it is not found yet.
// - Level 07: the level's start is not set up (the start column has no collision cell; code not ported yet), so
//   Crash spawns at (0, 0, 0) in state 69, where CortC also waits (its state 7 puts it at the origin). Its box touches
//   him (solid objects, FUN_8002C324 / 8001A710), its state 8 sends him event 0x1200, and his state 7 runs code entry
//   2009I, which is not in this level.
const KNOWN: Record<string, RegExp> = {
  "03": /runaway GOOL loop .*Taz3C @18[5-9a-f]/,
  "07": /pc is not a code address \(object entry 7492aacd, pc b4, state 7\)/,
};

/** Is this script fault of level `id` (two hex digits) a known one? */
export function knownFault(id: string, fault: string): boolean {
  return KNOWN[id]?.test(String(fault)) ?? false;
}
