import type { Seat } from '../../../../game/domain/unit';
export const clans = { cat: '貓賀', dog: '狗賀' } as const;
export type Clan = keyof typeof clans;
export function opponent(clan: Clan): Clan {
  return clan === 'cat' ? 'dog' : 'cat';
}
/** Factions are presentation only. Seat zero chooses before the match clock starts. */
export function clanFor(first: Clan, seat: Seat): Clan {
  return seat === 0 ? first : opponent(first);
}
