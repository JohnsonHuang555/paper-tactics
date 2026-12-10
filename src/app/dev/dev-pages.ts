/**
 * Development pages (/dev/*) are reachable in `next dev` only, unless the build is
 * started with PAPER_TACTICS_DEV_PAGES=1 (local verification of a production build).
 * They are not a player entry point.
 */
export function devPagesEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env['PAPER_TACTICS_DEV_PAGES'] === '1';
}
