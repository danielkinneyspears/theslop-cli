/**
 * Visual brand mark for the CLI. The bullseye glyph (◎ U+25CE) is the
 * single-character approximation of theslop's Pool sigil — concentric
 * rings around a center. Used in command intros, help, and version
 * output so the CLI announces itself consistently.
 *
 * Single Unicode glyph beats ASCII art in a terminal: always renders,
 * never wraps weirdly, reads at any font size. The full Pool sigil
 * lives on the website (procedural SVG, ~10^18 deterministic variants);
 * this is the small-screen sibling.
 */
export const POOL_MARK = "◎"; // ◎ BULLSEYE
