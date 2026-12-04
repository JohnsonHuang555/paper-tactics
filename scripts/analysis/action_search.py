"""Sequential Atomic Action Search — simplified rules model for Phase 0.1 analysis.

NOT the production Game Engine. It models only what the cavalry-rush / king-kill
questions need, and it is explicit about what it relaxes:

Modelled exactly (per GAME_RULES v1.2 / v1.1):
  * one atomic action at a time; every action is generated from the CURRENT board
  * occupancy & path blocking re-evaluated after every move / removal
  * cavalry straight lines, no turning, ZOC from *living* enemy infantry
  * archer diagonal (Reposition = 8-dir), king 8-dir, infantry orthogonal
  * each unit moves <= 1 and attacks <= 1 per turn; AP per turn (first player T1 = 1)
  * counters, card bonuses, shields; units removed immediately at hp <= 0
  * Pincer: 2 different attackers, same target; if first hit removes target the
    second is cancelled and the second attacker's attack is NOT consumed
  * Cavalry Charge: one declaration {dest, target}; target required unless dest == enemy base
  * win checks after every atomic action (king dead / base captured) stop the branch

Relaxed (=> results are LOWER BOUNDS on the earliest kill / capture, "relaxed-model estimate"):
  R1 defenders never act (no moves, attacks, shields, card play)
  R2 card availability: any card may be played as long as the total number played
     in the game does not exceed its deck count (draw order / hand content ignored)
  R3 tactical conversion and Fortify are not modelled (irrelevant for attacking with R2)
  R4 Generic modes of March/Gallop/Reposition (= Normal Move) are covered by MOBILIZE
     with the same deck-copy budget pooled ONLY with Mobilize (slightly stricter than R2)
"""
from __future__ import annotations

from dataclasses import dataclass, field
from itertools import permutations

from common import DIAG, DIRS4, DIRS8, inb, line_moves, manhattan, step_moves

UNIT_ABBR = {"K": "KING", "I": "INFANTRY", "A": "ARCHER", "C": "CAVALRY"}


@dataclass(frozen=True)
class Unit:
    uid: str
    owner: int  # 0 = attacker side (searching), 1 = static defender
    type: str   # KING / INFANTRY / ARCHER / CAVALRY
    pos: tuple
    hp: int
    shield: int = 0


@dataclass(frozen=True)
class State:
    units: tuple            # tuple[Unit]; removed units are dropped
    ap: int
    moved: frozenset        # uids moved this turn
    attacked: frozenset     # uids attacked this turn
    used: tuple             # per-card count played (aligned with CARD_ORDER)
    result: str | None = None


CARD_ORDER = ("ASSAULT", "HEAVY_STRIKE", "PINCER", "MOBILIZE", "GALLOP", "REPOSITION", "ARROW_VOLLEY", "CAVALRY_CHARGE")


@dataclass
class Ctx:
    rs: dict
    base: tuple                  # enemy base (owner 1)
    cards: bool = True           # False = basic commands only
    card_limit: dict = field(default_factory=dict)

    def __post_init__(self):
        if self.cards:
            d = self.rs["deck"]
            self.card_limit = {c: d[c] for c in CARD_ORDER}
            # R4: generic Normal-Move pool shares Mobilize's budget only
        else:
            self.card_limit = {c: 0 for c in CARD_ORDER}


# ----------------------------------------------------------------- helpers

def occ(s: State):
    return frozenset(u.pos for u in s.units)


def unit(s: State, uid: str):
    for u in s.units:
        if u.uid == uid:
            return u
    return None


def zoc_for(s: State, mover: Unit):
    if mover.type != "CAVALRY":
        return frozenset()
    z = set()
    for u in s.units:
        if u.owner != mover.owner and u.type == "INFANTRY":
            for dx, dy in DIRS4:
                if inb(u.pos[0] + dx, u.pos[1] + dy):
                    z.add((u.pos[0] + dx, u.pos[1] + dy))
    return frozenset(z)


def move_dests(s: State, u: Unit, mode: str):
    o = occ(s) - {u.pos}
    if mode == "BASIC":
        if u.type == "KING":
            return step_moves(u.pos, DIRS8, o)
        if u.type == "INFANTRY":
            return step_moves(u.pos, DIRS4, o)
        if u.type == "ARCHER":
            return step_moves(u.pos, DIAG, o)
        return line_moves(u.pos, 1, o, zoc_for(s, u))
    if mode == "NORMAL":
        if u.type == "CAVALRY":
            return line_moves(u.pos, 3, o, zoc_for(s, u))
        return move_dests(s, u, "BASIC")
    if mode == "GALLOP":
        assert u.type == "CAVALRY"
        return line_moves(u.pos, 4, o, zoc_for(s, u))
    if mode == "REPOSITION":
        assert u.type == "ARCHER"
        return step_moves(u.pos, DIRS8, o)
    raise ValueError(mode)


def can_attack(a: Unit, t: Unit) -> bool:
    if a.owner == t.owner:
        return False
    if a.type == "KING":
        return max(abs(a.pos[0] - t.pos[0]), abs(a.pos[1] - t.pos[1])) == 1
    m = manhattan(a.pos, t.pos)
    if a.type == "ARCHER":
        return 2 <= m <= 3
    return m == 1


def damage(rs, a: Unit, t: Unit, bonus: int) -> int:
    base = rs["units"][a.type]["dmg"]
    counter = rs["counters"].get((a.type, t.type), 0)
    return base + counter + bonus


# ----------------------------------------------------------------- atomic application

def _replace(s: State, new_units, **kw):
    return State(units=tuple(new_units), ap=kw.get("ap", s.ap), moved=kw.get("moved", s.moved),
                 attacked=kw.get("attacked", s.attacked), used=kw.get("used", s.used), result=kw.get("result", s.result))


def atomic_move(ctx: Ctx, s: State, uid: str, dest, mode: str) -> State:
    u = unit(s, uid)
    if u is None or uid in s.moved or s.result:
        raise IllegalAction("unit cannot move")
    if dest not in move_dests(s, u, mode):
        raise IllegalAction(f"illegal destination {dest} for {uid} ({mode})")
    nu = [Unit(x.uid, x.owner, x.type, dest, x.hp, x.shield) if x.uid == uid else x for x in s.units]
    res = "BASE_CAPTURED" if (u.owner == 0 and dest == ctx.base) else None
    return _replace(s, nu, moved=s.moved | {uid}, result=res)


def atomic_attack(ctx: Ctx, s: State, aid: str, tid: str, bonus: int) -> State:
    a, t = unit(s, aid), unit(s, tid)
    if a is None or t is None or aid in s.attacked or s.result:
        raise IllegalAction("attacker/target unavailable")
    if not can_attack(a, t):
        raise IllegalAction(f"{aid} cannot attack {tid}")
    dmg = damage(ctx.rs, a, t, bonus)
    absorb = min(dmg, t.shield)
    hp = t.hp - (dmg - absorb)
    nu = []
    res = None
    for x in s.units:
        if x.uid == tid:
            if hp > 0:
                nu.append(Unit(x.uid, x.owner, x.type, x.pos, hp, x.shield - absorb))
            elif x.type == "KING":
                res = "KING_KILLED"
        else:
            nu.append(x)
    return _replace(s, nu, attacked=s.attacked | {aid}, result=res)


class IllegalAction(Exception):
    pass


# ----------------------------------------------------------------- card / command actions
# An action is a tuple ("KIND", ...). apply_action validates everything itself.

def _spend(ctx, s, card, ap):
    if s.ap < ap:
        raise IllegalAction("insufficient AP")
    used = list(s.used)
    if card is not None:
        i = CARD_ORDER.index(card)
        if used[i] >= ctx.card_limit[card]:
            raise IllegalAction(f"no {card} left")
        used[i] += 1
    return _replace(s, s.units, ap=s.ap - ap, used=tuple(used))


def apply_action(ctx: Ctx, s: State, act) -> State:
    if s.result:
        raise IllegalAction("game finished")
    kind = act[0]
    ap = ctx.rs["card_ap"]
    if kind == "BASIC_MOVE":
        _, uid, dest = act
        return atomic_move(ctx, _spend(ctx, s, None, 1), uid, dest, "BASIC")
    if kind == "BASIC_ATTACK":
        _, aid, tid = act
        return atomic_attack(ctx, _spend(ctx, s, None, 1), aid, tid, 0)
    if kind in ("ASSAULT", "HEAVY_STRIKE"):
        _, aid, tid = act
        return atomic_attack(ctx, _spend(ctx, s, kind, ap[kind]), aid, tid, 1 if kind == "ASSAULT" else 2)
    if kind == "MOBILIZE":
        _, uid, dest = act
        return atomic_move(ctx, _spend(ctx, s, kind, ap[kind]), uid, dest, "NORMAL")
    if kind == "GALLOP":
        _, uid, dest = act
        if unit(s, uid) is None or unit(s, uid).type != "CAVALRY":
            raise IllegalAction("gallop needs cavalry")
        return atomic_move(ctx, _spend(ctx, s, kind, ap[kind]), uid, dest, "GALLOP")
    if kind == "REPOSITION":
        _, moves = act  # ((uid, dest), ...) 1..2 distinct archers
        if not 1 <= len(moves) <= 2 or len({m[0] for m in moves}) != len(moves):
            raise IllegalAction("reposition needs 1-2 distinct archers")
        s2 = _spend(ctx, s, kind, ap[kind])
        for uid, dest in moves:
            if unit(s2, uid) is None or unit(s2, uid).type != "ARCHER":
                raise IllegalAction("reposition needs archers")
            s2 = atomic_move(ctx, s2, uid, dest, "REPOSITION")
            if s2.result:
                return s2
        return s2
    if kind in ("PINCER", "ARROW_VOLLEY"):
        _, pairs = act  # ((aid, tid), ...) in declared order
        aids = [p[0] for p in pairs]
        if len(set(aids)) != len(aids) or not 1 <= len(pairs) <= 2:
            raise IllegalAction("needs 1-2 distinct attackers")
        if kind == "PINCER" and (len(pairs) != 2 or pairs[0][1] != pairs[1][1]):
            raise IllegalAction("pincer needs 2 attackers on the same target")
        if kind == "ARROW_VOLLEY" and any(unit(s, a) is None or unit(s, a).type != "ARCHER" for a in aids):
            raise IllegalAction("volley needs archers")
        # declaration-time validation of the whole sequence
        for aid, tid in pairs:
            a, t = unit(s, aid), unit(s, tid)
            if a is None or t is None or aid in s.attacked or not can_attack(a, t):
                raise IllegalAction("illegal declared attack")
        s2 = _spend(ctx, s, kind, ap[kind])
        for aid, tid in pairs:
            if unit(s2, tid) is None:      # target already removed -> cancelled, attack not consumed
                continue
            s2 = atomic_attack(ctx, s2, aid, tid, 0)
            if s2.result:
                return s2
        return s2
    if kind == "CAVALRY_CHARGE":
        _, uid, dest, tid = act
        u = unit(s, uid)
        if u is None or u.type != "CAVALRY" or uid in s.moved or uid in s.attacked:
            raise IllegalAction("charge needs an unmoved, unattacked cavalry")
        if dest not in move_dests(s, u, "NORMAL"):
            raise IllegalAction("illegal charge destination")
        if dest != ctx.base:
            t = unit(s, tid) if tid else None
            moved_u = Unit(u.uid, u.owner, u.type, dest, u.hp, u.shield)
            if t is None or not can_attack(moved_u, t):
                raise IllegalAction("charge requires a legal target from destination")
        s2 = atomic_move(ctx, _spend(ctx, s, kind, ap[kind]), uid, dest, "NORMAL")
        if s2.result:
            return s2
        return atomic_attack(ctx, s2, uid, tid, 0)
    raise IllegalAction(f"unknown action {kind}")


# ----------------------------------------------------------------- generation

def legal_actions(ctx: Ctx, s: State):
    """Every legal action for side 0 from the CURRENT state (generation only;
    apply_action re-validates)."""
    if s.result:
        return
    mine = [u for u in s.units if u.owner == 0]
    foes = [u for u in s.units if u.owner == 1]
    left = {c: ctx.card_limit[c] - s.used[i] for i, c in enumerate(CARD_ORDER)}
    ap = ctx.rs["card_ap"]
    for u in mine:
        if u.uid not in s.moved:
            if s.ap >= 1:
                for d in move_dests(s, u, "BASIC"):
                    yield ("BASIC_MOVE", u.uid, d)
            if left["MOBILIZE"] > 0 and s.ap >= ap["MOBILIZE"] and u.type == "CAVALRY":
                basic = set(move_dests(s, u, "BASIC"))
                for d in move_dests(s, u, "NORMAL"):
                    if d not in basic:          # same-dest Mobilize is dominated by Basic Move
                        yield ("MOBILIZE", u.uid, d)
            if u.type == "CAVALRY" and left["GALLOP"] > 0 and s.ap >= ap["GALLOP"]:
                for d in move_dests(s, u, "GALLOP"):
                    yield ("GALLOP", u.uid, d)
            if u.type == "CAVALRY" and u.uid not in s.attacked and left["CAVALRY_CHARGE"] > 0 and s.ap >= ap["CAVALRY_CHARGE"]:
                for d in move_dests(s, u, "NORMAL"):
                    if d == ctx.base:
                        yield ("CAVALRY_CHARGE", u.uid, d, None)
                        continue
                    mu = Unit(u.uid, 0, u.type, d, u.hp)
                    for t in foes:
                        if can_attack(mu, t):
                            yield ("CAVALRY_CHARGE", u.uid, d, t.uid)
        if u.uid not in s.attacked:
            for t in foes:
                if can_attack(u, t):
                    if s.ap >= 1:
                        yield ("BASIC_ATTACK", u.uid, t.uid)
                    if left["ASSAULT"] > 0 and s.ap >= ap["ASSAULT"]:
                        yield ("ASSAULT", u.uid, t.uid)
                    if left["HEAVY_STRIKE"] > 0 and s.ap >= ap["HEAVY_STRIKE"]:
                        yield ("HEAVY_STRIKE", u.uid, t.uid)
    # repositions (1 or 2 archers)
    archers = [u for u in mine if u.type == "ARCHER" and u.uid not in s.moved]
    if archers and left["REPOSITION"] > 0 and s.ap >= ap["REPOSITION"]:
        for a in archers:
            diag = set(move_dests(s, a, "BASIC"))
            for d in move_dests(s, a, "REPOSITION"):
                if d not in diag:
                    yield ("REPOSITION", ((a.uid, d),))
        if len(archers) == 2:
            a1, a2 = archers
            for d1 in move_dests(s, a1, "REPOSITION"):
                s1 = State(tuple(Unit(x.uid, x.owner, x.type, d1 if x.uid == a1.uid else x.pos, x.hp, x.shield) for x in s.units),
                           s.ap, s.moved, s.attacked, s.used)
                for d2 in move_dests(s1, unit(s1, a2.uid), "REPOSITION"):
                    yield ("REPOSITION", ((a1.uid, d1), (a2.uid, d2)))
    # pincer / volley
    ready = [u for u in mine if u.uid not in s.attacked]
    if left["PINCER"] > 0 and s.ap >= ap["PINCER"]:
        for a1, a2 in permutations(ready, 2):
            for t in foes:
                if can_attack(a1, t) and can_attack(a2, t):
                    yield ("PINCER", ((a1.uid, t.uid), (a2.uid, t.uid)))
    if left["ARROW_VOLLEY"] > 0 and s.ap >= ap["ARROW_VOLLEY"]:
        ra = [u for u in ready if u.type == "ARCHER"]
        for a in ra:
            for t in foes:
                if can_attack(a, t):
                    yield ("ARROW_VOLLEY", ((a.uid, t.uid),))
        for a1, a2 in permutations(ra, 2):
            for t1 in foes:
                if not can_attack(a1, t1):
                    continue
                for t2 in foes:
                    if can_attack(a2, t2):
                        yield ("ARROW_VOLLEY", ((a1.uid, t1.uid), (a2.uid, t2.uid)))


# ----------------------------------------------------------------- search

def board_key(s: State):
    return (tuple(sorted((u.uid, u.pos, u.hp, u.shield) for u in s.units)), s.used)


def turn_outcomes(ctx: Ctx, s: State, ap: int):
    """All distinct end-of-turn states (plus any winning states) reachable in one
    turn from s, with the action list that reaches each one first (DFS order)."""
    start = State(s.units, ap, frozenset(), frozenset(), s.used)
    seen = {}
    wins = {}
    stack = [(start, ())]
    visited = set()
    while stack:
        cur, path = stack.pop()
        k = (board_key(cur), cur.ap, cur.moved, cur.attacked)
        if k in visited:
            continue
        visited.add(k)
        if cur.result:
            wins.setdefault(cur.result, (cur, path))
            continue
        ek = board_key(cur)
        if ek not in seen:
            seen[ek] = (cur, path)
        for act in legal_actions(ctx, cur):
            try:
                nxt = apply_action(ctx, cur, act)
            except IllegalAction:
                continue
            stack.append((nxt, path + (act,)))
    return seen, wins


def earliest(ctx: Ctx, starts, first: bool, max_turns: int, king_thresholds=(3, 4, 5), king_uid="k1", want=None):
    """Breadth-first over own turns. starts: iterable of State (turn-start).
    Returns dict: {('KING', hp) or 'BASE': (own_turn, witness)} where witness is a
    list of per-turn action tuples starting from a specific start state."""
    frontier = {}
    for st in starts:
        frontier.setdefault(board_key(st), (st, st, ()))
    found = {}
    king_hp0 = None
    for st in starts:
        k = unit(st, king_uid)
        king_hp0 = k.hp if k else None
        break
    for turn in range(1, max_turns + 1):
        ap = ctx.rs["turn"]["first_turn_ap"] if (first and turn == 1) else ctx.rs["turn"]["ap"]
        nxt = {}
        for key, (st, origin, hist) in frontier.items():
            seen, wins = turn_outcomes(ctx, st, ap)
            for res, (ws, path) in wins.items():
                w = (origin, hist + (path,))
                if res == "BASE_CAPTURED":
                    found.setdefault("BASE", (turn, w))
                else:
                    for th in king_thresholds:
                        found.setdefault(("KING", th), (turn, w))
            for ek, (es, path) in _pareto(seen).items():
                if king_hp0 is not None:
                    k = unit(es, king_uid)
                    dealt = king_hp0 - (k.hp if k else 0)
                    for th in king_thresholds:
                        if dealt >= th:
                            found.setdefault(("KING", th), (turn, (origin, hist + (path,))))
                if ek not in nxt:
                    nxt[ek] = (es, origin, hist + (path,))
        frontier = _pareto_frontier(nxt)
        need = want if want is not None else [("KING", th) for th in king_thresholds] + ["BASE"]
        if all(w in found for w in need):
            break
    return found


def _dominated(u, v):
    """True if usage vector v is <= u componentwise and different (u is dominated)."""
    return all(b <= a for a, b in zip(u, v)) and u != v


def _pareto(seen):
    groups = {}
    for ek, val in seen.items():
        groups.setdefault(ek[0], []).append((ek, val))
    out = {}
    for _, items in groups.items():
        for ek, val in items:
            if not any(_dominated(ek[1], o[0][1]) for o in items):
                out[ek] = val
    return out


def _pareto_frontier(nxt):
    groups = {}
    for ek, val in nxt.items():
        groups.setdefault(ek[0], []).append((ek, val))
    out = {}
    for _, items in groups.items():
        for ek, val in items:
            if not any(_dominated(ek[1], o[0][1]) for o in items):
                out[ek] = val
    return out


def replay(ctx: Ctx, origin: State, turns, first: bool):
    """Independent re-application of a witness: every action is re-validated by
    apply_action against the board produced by the previous action."""
    s = origin
    for i, acts in enumerate(turns, 1):
        ap = ctx.rs["turn"]["first_turn_ap"] if (first and i == 1) else ctx.rs["turn"]["ap"]
        s = State(s.units, ap, frozenset(), frozenset(), s.used)
        for a in acts:
            s = apply_action(ctx, s, a)
        if s.result:
            return s, i
    return s, len(turns)


def make_state(units, n_cards=len(CARD_ORDER)):
    return State(tuple(units), 0, frozenset(), frozenset(), (0,) * n_cards)


def parse_board(rows: str, king_hp: int, rs) -> list:
    """rows: 7 lines, top line is y=6. Upper-case = side 0, lower-case = side 1."""
    lines = [r.strip() for r in rows.strip().splitlines()]
    assert len(lines) == 7
    units, n = [], {}
    for r, line in enumerate(lines):
        y = 6 - r
        for x, ch in enumerate(line):
            if ch == ".":
                continue
            t = UNIT_ABBR[ch.upper()]
            owner = 0 if ch.isupper() else 1
            n[ch] = n.get(ch, 0) + 1
            uid = f"{ch}{n[ch]}"
            hp = king_hp if t == "KING" else rs["units"][t]["hp"]
            units.append(Unit(uid, owner, t, (x, y), hp))
    return units
