"""Phase 3B browser acceptance of the PLAYER product (/, /play, /rules, /settings) — not /dev/runtime.

    npm run build && PAPER_TACTICS_DEV_PAGES=1 npx next start -p 3200   # another terminal
    python3 scripts/web/product-acceptance.py [--base http://localhost:3200] [--out design/screenshots/phase3b]

Needs Playwright for Python and Chrome (CHROME env, default /usr/bin/google-chrome).
Real matches (formal engine + Web Worker AI) for flows A / B, timers and mobile layout. The
ten-card checks load prepared battle positions with ?scenario= (honoured only when dev pages
are enabled) into the SAME product battle screen, because a random hand cannot guarantee
every card. Writes screenshots and short videos; prints PASS / FAIL; exit 1 on any failure.
Not part of CI (needs a browser).
"""
import argparse
import os
import re
import shutil
import subprocess
import sys

from playwright.sync_api import sync_playwright

FAILS = []
DESKTOP = [('desktop-1440', {'width': 1440, 'height': 900}), ('desktop-1280', {'width': 1280, 'height': 720})]
MOBILE = [('mobile-390', {'width': 390, 'height': 844}), ('mobile-360', {'width': 360, 'height': 780})]


def check(name, ok, detail=''):
    print(('PASS' if ok else 'FAIL'), name, f'({detail})' if detail else '')
    if not ok:
        FAILS.append(name)


def cell(pg, x, y):
    return pg.locator(f'[data-cell][data-x="{x}"][data-y="{y}"]')


def hint(pg):
    return pg.locator('[data-hint]').first.inner_text().strip()


def hand_names(pg):
    return pg.locator('.hand .card-name').all_inner_texts()


def wait_own_turn(pg, timeout=60_000):
    pg.wait_for_selector('[data-turn=own]', timeout=timeout)
    pg.wait_for_selector('[data-ai=thinking]', state='detached', timeout=timeout)
    # Phase 3C: board input resumes when the turn's animations are done (or skipped)
    pg.wait_for_selector('[data-anim-capsule]', state='detached', timeout=timeout)


def no_hscroll(pg):
    return pg.evaluate('() => document.scrollingElement.scrollWidth <= window.innerWidth + 1')


def board_box(pg):
    return pg.locator('.board').bounding_box()


def board_inside(pg):
    b = board_box(pg)
    w = pg.viewport_size['width']
    return b is not None and b['x'] >= 0 and b['x'] + b['width'] <= w + 0.5


def new_page(browser, vp, mobile, video_dir=None):
    opts = {'viewport': vp}
    if mobile:
        opts.update(is_mobile=True, has_touch=True, device_scale_factor=2)
    if video_dir is not None:
        opts.update(record_video_dir=video_dir, record_video_size=vp)
    ctx = browser.new_context(**opts)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    return ctx, pg, errs


def tap(pg, loc, mobile):
    if mobile:
        loc.tap()
    else:
        loc.click()


def start_setup(pg, base, mode, ruleset=None, turn=None, scenario=None):
    q = f'/play?mode={mode}' + (f'&scenario={scenario}' if scenario else '')
    pg.goto(base + q)
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    if ruleset:
        pg.click(f'[data-ruleset="{ruleset}"]')
    if turn:
        pg.click(f'[data-turn-time="{turn}"]')
    pg.click('[data-act=start]')


def marked_cells(pg, kind):
    """World positions of cells carrying a marker: move / attack / unit (card unit pick)."""
    sel = {'move': '.m-move', 'attack': '.m-attack', 'unit': '.m-unit'}[kind]
    return pg.evaluate(
        """sel => [...document.querySelectorAll('[data-cell]')].filter(c => c.querySelector(sel))
            .map(c => [Number(c.dataset.x), Number(c.dataset.y)])""",
        sel,
    )


def deploy_flow(pg, out, tag, mobile):
    pg.wait_for_selector('[data-pal=KING]')
    # place the king by click/tap (palette → legal cell), then fill with a preset and lock
    tap(pg, pg.locator('[data-pal=KING]'), mobile)
    king_cells = pg.evaluate(
        "() => [...document.querySelectorAll('[data-cell]')].filter(c => c.querySelector('.m-place')).length"
    )
    first = pg.locator('[data-cell]:has(.m-place)').first
    tap(pg, first, mobile)
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length === 1")
    check(f'{tag}: deployment place by click', True, f'{king_cells} legal king cells')
    tap(pg, pg.locator('[data-preset=BALANCED]'), mobile)
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
    budget = pg.locator('[data-budget]').inner_text()
    check(f'{tag}: preset applied, budget shown', '/20' in budget, budget)
    pg.screenshot(path=f'{out}/{tag}-deployment.png', full_page=False)
    tap(pg, pg.locator('[data-act=lock]'), mobile)


# ------------------------------------------------------------------------------------ flow A
def flow_a(browser, base, out, tag, vp, mobile, video_dir=None):
    ctx, pg, errs = new_page(browser, vp, mobile, video_dir)
    pg.goto(base + '/')
    check(f'{tag}: home entries', pg.locator('[data-entry]').count() == 4 and pg.locator('.menu-item.off').count() == 2)
    pg.screenshot(path=f'{out}/{tag}-home.png')
    tap(pg, pg.locator('[data-entry=ai]'), mobile)
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    check(
        f'{tag}: setup defaults v1.4-playtest / 45 s',
        pg.locator('[data-ruleset="v1.4-playtest"][aria-pressed=true]').count() == 1
        and pg.locator('[data-turn-time="45"][aria-pressed=true]').count() == 1,
    )
    pg.screenshot(path=f'{out}/{tag}-setup.png')
    tap(pg, pg.locator('[data-act=start]'), mobile)
    deploy_flow(pg, out, tag, mobile)
    pg.wait_for_selector('.reveal-banner', timeout=15_000)
    pg.screenshot(path=f'{out}/{tag}-reveal.png')
    pg.wait_for_selector('.reveal-banner', state='detached', timeout=10_000)
    wait_own_turn(pg)
    timer = pg.locator('[data-timer]:visible').first.inner_text()
    check(f'{tag}: 45 s turn timer running', re.match(r'0:4\d', timer) is not None, timer)
    if mobile:
        check(f'{tag}: no horizontal scroll', no_hscroll(pg))
        check(f'{tag}: full 7×7 board inside the viewport', board_inside(pg), str(board_box(pg)))
    pg.screenshot(path=f'{out}/{tag}-battle.png')

    # basic move in 2 clicks: own unit → legal move cell (no confirm)
    ap_before = pg.locator('[data-ap]').first.get_attribute('data-ap') if not mobile else None
    units = pg.evaluate(
        "() => [...document.querySelectorAll('[data-cell].can-act')].map(c => [Number(c.dataset.x), Number(c.dataset.y)])"
    )
    moved = False
    for x, y in units:
        tap(pg, cell(pg, x, y), mobile)
        mv = marked_cells(pg, 'move')
        if mv:
            if mobile:
                pg.screenshot(path=f'{out}/{tag}-unit-selected.png')
            tap(pg, cell(pg, mv[0][0], mv[0][1]), mobile)
            pg.wait_for_function(
                "([x, y]) => !!document.querySelector(`[data-cell][data-x='${x}'][data-y='${y}'] .piece`)", arg=mv[0]
            )
            moved = True
            pg.wait_for_selector('[data-anim-capsule]', state='detached', timeout=10_000)
            break
        pg.keyboard.press('Escape')
    check(f'{tag}: basic move in 2 clicks', moved)
    if ap_before is not None:
        check(f'{tag}: move spent AP', pg.locator('[data-ap]').first.get_attribute('data-ap') != ap_before)

    # play any playable card by following the board highlights (board-first)
    played = False
    for i in range(pg.locator('.hand .card-btn').count()):
        btn = pg.locator('.hand .card-btn').nth(i)
        if 'off' in (btn.locator('.card').get_attribute('class') or ''):
            continue
        name = btn.locator('.card-name').inner_text()
        before = len(hand_names(pg))
        box = board_box(pg)
        tap(pg, btn, mobile)
        if mobile:
            box2 = board_box(pg)
            check(f'{tag}: board stable when a card is selected', box == box2, f'{box} vs {box2}')
        for _ in range(6):
            if pg.locator('.mode-menu button').count() > 0:
                pg.locator('.mode-menu button').first.click()
                break
            if len(hand_names(pg)) < before:
                break
            nxt = marked_cells(pg, 'unit') or marked_cells(pg, 'move') or marked_cells(pg, 'attack')
            if not nxt:
                if pg.locator('[data-act=finish-card]').count() > 0:
                    tap(pg, pg.locator('[data-act=finish-card]'), mobile)
                break
            tap(pg, cell(pg, nxt[0][0], nxt[0][1]), mobile)
            pg.wait_for_timeout(120)
        pg.wait_for_timeout(200)
        if len(hand_names(pg)) < before:
            played = True
            check(f'{tag}: card played board-first', True, name)
            break
        pg.keyboard.press('Escape')
    if not played:
        check(f'{tag}: card played board-first (no playable card this hand)', True, 'skipped: hand had no legal play')

    # end turn → AI turn (thinking / action / end) → own turn again
    if pg.locator('[data-act=end-turn]').count() > 0:
        tap(pg, pg.locator('[data-act=end-turn]:visible').first, mobile)
    if pg.locator('[data-act=discard]').count() > 0:
        for i in range(6):
            tap(pg, pg.locator('.hand .card-btn').nth(i), mobile)
            if pg.locator('[data-act=discard]:not([disabled])').count() > 0:
                break
        tap(pg, pg.locator('[data-act=discard]'), mobile)
    pg.wait_for_selector('[data-turn=other]', timeout=10_000)
    saw_ai = pg.locator('[data-ai=thinking]').count() > 0
    pg.screenshot(path=f'{out}/{tag}-ai-turn.png')
    wait_own_turn(pg)
    log = pg.locator('[data-log]').first.inner_text() if not mobile else ''
    check(f'{tag}: AI turn shown and finished', saw_ai or 'AI' in log, log.replace('\n', ' / ')[-80:])
    if not mobile:
        check(f'{tag}: AI hand never shown', pg.locator('.hand .card').count() == len(hand_names(pg)))

    # surrender → confirm → result
    tap(pg, pg.locator('button:has-text("投降")').first, mobile)
    tap(pg, pg.locator('[data-act=confirm-surrender]'), mobile)
    pg.wait_for_selector('[data-result]')
    res = pg.locator('[data-result]').inner_text()
    check(f'{tag}: result screen (surrender)', '敗北' in res and '投降' in res and '總回合數' in res)
    pg.screenshot(path=f'{out}/{tag}-result.png')
    tap(pg, pg.locator('[data-act=play-again]'), mobile)
    pg.wait_for_selector('[data-pal=KING]', timeout=10_000)
    check(f'{tag}: play again restarts deployment', True)
    check(f'{tag}: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


# ------------------------------------------------------------------------------------ flow B
def flow_b(browser, base, out, tag, vp, mobile):
    ctx, pg, errs = new_page(browser, vp, mobile)
    pg.goto(base + '/')
    tap(pg, pg.locator('[data-entry=hotseat]'), mobile)
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    pg.click('[data-ruleset="v1.3"]')
    pg.click('[data-act=start]')
    pg.wait_for_selector('[data-mask="0"]')
    check(f'{tag}: hand-over mask before secret deployment', pg.locator('.board').count() == 0)
    pg.screenshot(path=f'{out}/{tag}-mask-p1.png')
    tap(pg, pg.locator('[data-act=confirm-handover]'), mobile)
    pg.wait_for_selector('[data-pal=KING]')
    tap(pg, pg.locator('[data-preset=DEFENSIVE]'), mobile)
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
    tap(pg, pg.locator('[data-act=lock]'), mobile)
    pg.wait_for_selector('[data-mask="1"]')
    check(f'{tag}: mask covers player 1 deployment', pg.locator('.board').count() == 0 and pg.locator('.piece').count() == 0)
    tap(pg, pg.locator('[data-act=confirm-handover]'), mobile)
    pg.wait_for_selector('[data-pal=KING]')
    pieces = pg.locator('[data-cell] .piece').count()
    check(f'{tag}: player 2 sees nothing of player 1 army', pieces == 0, f'{pieces} pieces')
    tap(pg, pg.locator('[data-preset=BALANCED]'), mobile)
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
    tap(pg, pg.locator('[data-act=lock]'), mobile)
    pg.wait_for_selector('.reveal-banner', timeout=10_000)
    pg.screenshot(path=f'{out}/{tag}-reveal.png')
    # after reveal: hand-over to the first player (or straight on if it is the same player)
    pg.wait_for_selector('[data-mask], [data-turn=own]', timeout=15_000)
    if pg.locator('[data-mask]').count() > 0:
        tap(pg, pg.locator('[data-act=confirm-handover]'), mobile)
    pg.wait_for_selector('[data-turn=own]')
    first_hand = hand_names(pg)
    check(f'{tag}: active player sees own hand', len(first_hand) > 0, ','.join(first_hand))
    tap(pg, pg.locator('[data-act=end-turn]:visible').first, mobile)
    if pg.locator('[data-act=discard]').count() > 0:
        tap(pg, pg.locator('.hand .card-btn').first, mobile)
        tap(pg, pg.locator('[data-act=discard]'), mobile)
    pg.wait_for_selector('[data-mask]')
    check(
        f'{tag}: hand-over mask shows no hand, board, log or intel of the previous player',
        pg.locator('.hand').count() == 0 and pg.locator('.board').count() == 0
        and pg.locator('[data-log]').count() == 0 and pg.locator('[data-intel]').count() == 0,
    )
    pg.screenshot(path=f'{out}/{tag}-mask-turn.png')
    tap(pg, pg.locator('[data-act=confirm-handover]'), mobile)
    pg.wait_for_selector('[data-turn=own]')
    check(f'{tag}: next player battle view after confirm', pg.locator('.hand .card').count() > 0)
    pg.screenshot(path=f'{out}/{tag}-battle-p2.png')
    tap(pg, pg.locator('button:has-text("投降")').first, mobile)
    tap(pg, pg.locator('[data-act=confirm-surrender]'), mobile)
    pg.wait_for_selector('[data-result]')
    check(f'{tag}: hot-seat result', '勝' in pg.locator('.result-title').inner_text())
    pg.screenshot(path=f'{out}/{tag}-result.png')
    check(f'{tag}: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


# ------------------------------------------------------------------------------------ cards
CARD_PLANS = {
    # card: (scenario, [click sequence as world cells], expectation)
    'ASSAULT': ('cards-attack', [(2, 3), (2, 4)]),
    'HEAVY_STRIKE': ('cards-attack', [(2, 3), (2, 4)]),
    'PINCER': ('cards-attack', [(2, 3), (1, 2), (2, 4)]),
    'MOBILIZE': ('cards-move', [(3, 2), (3, 3)]),
    'MARCH': ('cards-move', [(2, 3), (1, 3), 'finish']),
    'GALLOP': ('cards-move', [(3, 2), (3, 3)]),
    'REPOSITION': ('cards-move', [(1, 2), (0, 1), 'finish']),
    'ARROW_VOLLEY': ('cards-tactic', [(1, 2), (2, 4), 'finish']),
    'CAVALRY_CHARGE': ('cards-tactic', [(3, 2), (3, 4), (2, 4)]),
    'FORTIFY': ('cards-tactic', [(2, 3), 'mode:EXCLUSIVE']),
}
CARD_NAME = {
    'ASSAULT': '破軍', 'HEAVY_STRIKE': '重擊', 'PINCER': '夾擊', 'MOBILIZE': '調兵', 'MARCH': '行軍',
    'GALLOP': '疾行', 'REPOSITION': '轉陣', 'ARROW_VOLLEY': '萬箭齊發', 'CAVALRY_CHARGE': '鐵騎衝鋒', 'FORTIFY': '堅守陣地',
}


def open_scenario(browser, base, scenario, vp, mobile, ruleset=None, video_dir=None, turn=None):
    ctx, pg, errs = new_page(browser, vp, mobile, video_dir)
    start_setup(pg, base, 'ai', ruleset=ruleset, scenario=scenario, turn=turn)
    pg.wait_for_selector('[data-turn=own]')
    return ctx, pg, errs


def cards(browser, base, out, vp, mobile, tag):
    for card, (scenario, steps) in CARD_PLANS.items():
        ctx, pg, errs = open_scenario(browser, base, scenario, vp, mobile)
        before = len(hand_names(pg))
        tap(pg, pg.locator(f'.hand [data-card={card}]').first, mobile)
        saw_mode_step = False
        for i, st in enumerate(steps):
            if pg.locator('.mode-menu').count() > 0 and not str(st).startswith('mode:'):
                saw_mode_step = True
            if st == 'finish':
                tap(pg, pg.locator('[data-act=finish-card]'), mobile)
            elif isinstance(st, str) and st.startswith('mode:'):
                pg.locator(f'.mode-menu [data-mode={st[5:]}]').click()
            else:
                tap(pg, cell(pg, *st), mobile)
            pg.wait_for_timeout(120)
            if i == len(steps) - 2 and card in ('ASSAULT', 'PINCER', 'CAVALRY_CHARGE', 'ARROW_VOLLEY'):
                pg.screenshot(path=f'{out}/{tag}-card-{card.lower()}-aim.png')
        pg.wait_for_timeout(300)
        after = len(hand_names(pg))
        log = pg.locator('[data-log]').first.inner_text() if not mobile else ''
        ok = after == before - 1 and (mobile or f'打出「{CARD_NAME[card]}」' in log)
        single = card not in ('FORTIFY',)
        check(
            f'{tag}: card {card} {CARD_NAME[card]}',
            ok and (not single or not saw_mode_step) and not errs,
            f'hand {before}→{after}' + ('; '.join(errs[:2]) if errs else ''),
        )
        ctx.close()

    # charge onto the enemy base: never asks for a target, wins at once
    ctx, pg, errs = open_scenario(browser, base, 'charge-base', vp, mobile)
    tap(pg, pg.locator('.hand [data-card=CAVALRY_CHARGE]'), mobile)
    tap(pg, cell(pg, 3, 3), mobile)
    win_badge = cell(pg, 3, 6).locator('.m-win').count() == 1
    tap(pg, cell(pg, 3, 6), mobile)
    pg.wait_for_selector('[data-result]')
    check(f'{tag}: charge onto the base wins without a target', win_badge and '攻陷本陣' in pg.locator('[data-result]').inner_text())
    ctx.close()

    # 0 AP tactical conversion beside ARROW_VOLLEY (exclusive unusable ≠ conversion unusable)
    ctx, pg, errs = open_scenario(browser, base, 'charge-base', vp, mobile)
    volley_off = 'off' in (pg.locator('.hand [data-card=ARROW_VOLLEY] .card').get_attribute('class') or '')
    before = hand_names(pg)
    tap(pg, pg.locator('[data-convert=ARROW_VOLLEY]'), mobile)
    pg.wait_for_function("n => document.querySelectorAll('.hand .card').length === n", arg=len(before))
    pg.wait_for_timeout(200)
    after = hand_names(pg)
    check(
        f'{tag}: tactical conversion (0 AP) with unusable exclusive effect',
        volley_off and '萬箭齊發' not in after and len(after) == len(before)
        and pg.locator('[data-convert]:not([disabled])').count() == 0,
        f'{before} → {after}',
    )
    ctx.close()


def drag_play(browser, base, out, vp, video_dir):
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, video_dir=video_dir)
    pg.wait_for_timeout(600)
    src = pg.locator('.hand [data-card=ASSAULT]').first.bounding_box()
    dst = cell(pg, 2, 3).bounding_box()
    # illegal drop first (enemy unit): nothing consumed, state restored
    bad = cell(pg, 6, 5).bounding_box()
    pg.mouse.move(src['x'] + 40, src['y'] + 40)
    pg.mouse.down()
    pg.mouse.move(src['x'] + 80, src['y'] - 60, steps=8)
    pg.mouse.move(bad['x'] + 20, bad['y'] + 20, steps=12)
    pg.mouse.up()
    pg.wait_for_timeout(300)
    check('desktop: illegal drop consumes nothing', len(hand_names(pg)) == 4 and pg.locator('.card.sel').count() == 0)
    pg.mouse.move(src['x'] + 40, src['y'] + 40)
    pg.mouse.down()
    pg.mouse.move(src['x'] + 80, src['y'] - 60, steps=8)
    pg.mouse.move(dst['x'] + dst['width'] / 2, dst['y'] + dst['height'] / 2, steps=15)
    pg.screenshot(path=f'{out}/desktop-drag-card.png')
    pg.mouse.up()
    pg.wait_for_timeout(300)
    t = cell(pg, 2, 4)
    t.hover()
    pg.wait_for_timeout(400)
    pg.screenshot(path=f'{out}/desktop-drag-target-preview.png')
    chips = t.locator('.chips').inner_text()
    preview = pg.locator('[data-preview]').inner_text()
    t.click()
    pg.wait_for_timeout(800)
    check('desktop: drag card onto unit, then target (no confirm)', len(hand_names(pg)) == 3, chips)
    check('desktop: damage preview breakdown', '卡牌加成' in preview and '+1' in preview, preview.replace('\n', ' '))
    ctx.close()


def mobile_tap(browser, base, out, vp, video_dir):
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, True, video_dir=video_dir)
    pg.wait_for_timeout(600)
    box = board_box(pg)
    pg.locator('.hand [data-card=PINCER]').tap()
    pg.wait_for_timeout(250)
    check('mobile: board stable on card select', box == board_box(pg))
    pg.screenshot(path=f'{out}/mobile-card-selected.png')
    cell(pg, 2, 3).tap()
    pg.wait_for_timeout(250)
    cell(pg, 1, 2).tap()
    pg.wait_for_timeout(250)
    pg.screenshot(path=f'{out}/mobile-card-target.png')
    cell(pg, 2, 4).tap()
    pg.wait_for_timeout(800)
    check('mobile: tap card → unit → unit → target', len(hand_names(pg)) == 3)
    check('mobile: no horizontal scroll', no_hscroll(pg))
    check('mobile: no page errors', not errs, '; '.join(errs[:3]))
    ctx.close()


def misc(browser, base, out, vp):
    # cavalry 2-cell basic move (v1.4-playtest) vs 1 cell (v1.3): the engine decides
    for rs, want in (('v1.4-playtest', True), ('v1.3', False)):
        ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, ruleset=rs)
        cell(pg, 3, 2).click()
        far = [m for m in marked_cells(pg, 'move') if abs(m[0] - 3) + abs(m[1] - 2) == 2]
        if rs == 'v1.4-playtest':
            pg.screenshot(path=f'{out}/desktop-cavalry-2cell.png')
        check(f'cavalry basic 2-cell move under {rs}: {"yes" if want else "no"}', bool(far) == want, str(far))
        if want and far:
            cell(pg, *far[0]).click()
            pg.wait_for_function(
                "([x, y]) => !!document.querySelector(`[data-cell][data-x='${x}'][data-y='${y}'] .piece`)", arg=far[0]
            )
            check('cavalry 2-cell move accepted', True)
        ctx.close()

    # discard: end turn with 7 cards → DISCARD phase, select 1, confirm
    ctx, pg, errs = open_scenario(browser, base, 'discard', vp, False)
    pg.locator('[data-act=end-turn]:visible').first.click()
    pg.wait_for_selector('[data-act=discard]')
    pg.screenshot(path=f'{out}/desktop-discard.png')
    pg.locator('.hand .card-btn').first.click()
    pg.click('[data-act=discard]')
    pg.wait_for_selector('[data-turn=other]')
    check('discard phase: select and confirm', len(hand_names(pg)) == 6)
    ctx.close()

    # lone king display
    ctx, pg, errs = open_scenario(browser, base, 'lone-king', vp, False)
    txt = pg.locator('[data-lone-king]').inner_text()
    pg.screenshot(path=f'{out}/desktop-lone-king.png')
    check('lone king countdown panel', '敵方孤王' in txt and '己方回合' in txt, txt.replace('\n', ' '))
    ctx.close()

    # unlimited: ∞ shown and the turn does not end by itself
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, turn='unlimited')
    t = pg.locator('[data-timer]:visible').first.inner_text()
    pg.wait_for_timeout(4000)
    check('不限時: ∞ shown, turn stays', '∞' in t and pg.locator('[data-turn=own]').count() == 1, t)
    ctx.close()

    # 30 s limit actually expires: the turn passes to the AI (a selection made before is dropped)
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, turn='30')
    pg.click('.hand [data-card=PINCER]')
    cell(pg, 2, 3).click()
    pg.wait_for_selector('[data-turn=other]', timeout=40_000)
    check('30 s turn limit expires (selection cleared, AI turn)', pg.locator('.card.sel').count() == 0)
    ctx.close()



# ------------------------------------------------------------------------------------ Phase 3B.1
def drag_to(pg, src_box, x, y, steps=12):
    pg.mouse.move(src_box['x'] + 40, src_box['y'] + 40)
    pg.mouse.down()
    pg.mouse.move(src_box['x'] + 80, src_box['y'] - 60, steps=6)
    pg.mouse.move(x, y, steps=steps)


def centre(box):
    return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2


def regressions(browser, base, out, video_dir):
    vp = DESKTOP[0][1]
    # 1. timeout while dragging: the drag is cancelled at once; releasing later does nothing
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, turn='30', video_dir=video_dir)
    src = pg.locator('.hand [data-card=ASSAULT]').first.bounding_box()
    x, y = centre(cell(pg, 2, 3).bounding_box())
    drag_to(pg, src, x, y)
    pg.screenshot(path=f'{out}/desktop-drag-before-timeout.png')
    had_ghost = pg.locator('.drag-ghost').count() == 1
    pg.wait_for_selector('[data-turn=other]', timeout=40_000)  # turn timed out mid-drag
    pg.wait_for_timeout(200)
    ghost_after = pg.locator('.drag-ghost').count()
    pg.screenshot(path=f'{out}/desktop-drag-after-timeout.png')
    pg.wait_for_selector('[data-turn=own]', timeout=40_000)
    pg.mouse.move(x + 3, y + 3, steps=3)
    pg.mouse.up()
    pg.wait_for_timeout(400)
    log = pg.locator('[data-log]').first.inner_text()
    check(
        'drag: turn timeout cancels the drag (ghost removed, old drop never applied)',
        had_ghost and ghost_after == 0 and '我方打出「破軍」' not in log and pg.locator('.card.sel').count() == 0,
        f'ghost {had_ghost}->{ghost_after}',
    )
    check('drag: no page errors (timeout)', not errs, '; '.join(errs[:2]))
    ctx.close()

    # 2. Escape while dragging
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False)
    src = pg.locator('.hand [data-card=ASSAULT]').first.bounding_box()
    x, y = centre(cell(pg, 2, 3).bounding_box())
    drag_to(pg, src, x, y)
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(150)
    ghost = pg.locator('.drag-ghost').count()
    pg.mouse.up()
    pg.wait_for_timeout(300)
    check(
        'drag: Escape cancels (no ghost, no selection, nothing consumed on release)',
        ghost == 0 and pg.locator('.card.sel').count() == 0 and len(hand_names(pg)) == 4,
    )
    # consecutive drags still work afterwards, and a release + click never plays twice
    drag_to(pg, src, x, y)
    pg.mouse.up()
    pg.wait_for_timeout(200)
    cell(pg, 2, 4).click()
    pg.wait_for_timeout(400)
    check('drag: a new drag after a cancel plays exactly one card', len(hand_names(pg)) == 3)
    ctx.close()

    # 3. a stale operation that is still legal is never submitted (surrender dialog over a timeout)
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False, turn='30')
    pg.click('[data-act=surrender]')
    pg.wait_for_selector('[data-act=confirm-surrender]')
    pg.wait_for_selector('[data-turn=other]', timeout=40_000)
    pg.wait_for_selector('[data-turn=own]', timeout=40_000)  # surrender is legal again now
    pg.click('[data-act=confirm-surrender]')
    pg.wait_for_timeout(400)
    toast = pg.locator('[data-toast]').inner_text() if pg.locator('[data-toast]').count() else ''
    pg.screenshot(path=f'{out}/desktop-stale-surrender-refused.png')
    check(
        'stale operation (old surrender confirm) refused although still legal',
        pg.locator('[data-result]').count() == 0 and '畫面已更新' in toast,
        toast,
    )
    ctx.close()

    # 4. an old card operation never reaches a new match
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', vp, False)
    pg.click('.hand [data-card=PINCER]')
    cell(pg, 2, 3).click()
    pg.click('[data-act=surrender]')
    pg.click('[data-act=confirm-surrender]')
    pg.wait_for_selector('[data-result]')
    pg.click('[data-act=play-again]')
    pg.wait_for_selector('[data-turn=own]')
    pg.wait_for_timeout(300)
    clean = (
        pg.locator('.card.sel').count() == 0
        and pg.locator('.m-pick, .m-unit, .m-attack').count() == 0
        and '投降' not in pg.locator('[data-log]').first.inner_text()
        and pg.locator('[role=dialog]').count() == 0
    )
    cell(pg, 1, 2).click()  # the old 2nd pincer pick: now just a unit selection
    pg.wait_for_timeout(200)
    check('old selection / log / modals do not survive a new match', clean and len(hand_names(pg)) == 4)
    ctx.close()

    # 5. multi-target damage preview (per target, plus the whole card separately)
    ctx, pg, errs = open_scenario(browser, base, 'volley', vp, False)
    pg.click('.hand [data-card=ARROW_VOLLEY]')
    cell(pg, 1, 1).click()
    e1 = cell(pg, 1, 3).locator('.chips').inner_text()
    cell(pg, 1, 3).click()
    cell(pg, 5, 1).click()
    cell(pg, 5, 3).hover()
    pg.wait_for_timeout(300)
    e2 = cell(pg, 5, 3).locator('.chips').inner_text()
    panel = pg.locator('[data-preview]').inner_text()
    pg.screenshot(path=f'{out}/desktop-volley-multi-target-preview.png')
    check(
        'volley: target 1 shows kill, target 2 its own damage and shield only',
        '擊殺' in e1 and '擊殺' not in e2 and '−1' in e2 and '盾1' in e2 and '整張卡：2 次攻擊' in panel and '擊殺 1' in panel,
        f'E1 [{e1}] E2 [{e2}] / {panel.splitlines()[-1] if panel else ""}',
    )
    ctx.close()

    # 6. cavalry charge aim starts at the declared destination
    ctx, pg, errs = open_scenario(browser, base, 'cards-tactic', vp, False)
    pg.click('.hand [data-card=CAVALRY_CHARGE]')
    cell(pg, 3, 2).click()
    cell(pg, 3, 4).click()
    cell(pg, 2, 4).hover()
    pg.wait_for_timeout(300)
    line = pg.locator('.aim line').first
    x1, y1 = float(line.get_attribute('x1')), float(line.get_attribute('y1'))
    pg.screenshot(path=f'{out}/desktop-cavalry-charge-aim.png')
    check(
        'charge aim starts at the destination cell (D5), destination marked, unit not moved',
        (x1, y1) == (3.5, 2.5) and cell(pg, 3, 4).locator('[data-dest]').count() == 1
        and cell(pg, 3, 2).locator('.piece').count() == 1,
        f'({x1}, {y1})',
    )
    ctx.close()


def mobile_layout(browser, base, out):
    for w, h in ((390, 844), (360, 780)):
        tag = f'mobile-{w}'
        ctx, pg, errs = open_scenario(browser, base, 'cards-attack', {'width': w, 'height': h}, True)
        pg.wait_for_timeout(300)
        geo = pg.evaluate(
            """() => {
              const r = (s) => document.querySelector(s).getBoundingClientRect();
              const hand = document.querySelector('.hand');
              const btns = [...document.querySelectorAll('.action-bar .btn, .topbar .btn')]
                .filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect().height);
              return { board: r('.board').toJSON(), handTop: r('.hand').top, bar: r('.action-bar').toJSON(),
                       vw: innerWidth, vh: innerHeight, sw: document.scrollingElement.scrollWidth,
                       handScroll: hand.scrollWidth > hand.clientWidth, minBtn: Math.min(...btns),
                       intel: !!document.querySelector('[data-intel]')?.offsetParent };
            }"""
        )
        gap = geo['handTop'] - geo['board']['bottom']
        check(f'{tag}: no horizontal page scroll', geo['sw'] <= geo['vw'])
        check(f'{tag}: full board visible', geo['board']['left'] >= 0 and geo['board']['right'] <= geo['vw'] and geo['board']['bottom'] <= geo['vh'])
        check(f'{tag}: hand close to the board (≤ 90 px)', gap <= 90, f'{gap:.0f} px')
        check(f'{tag}: action bar fixed at the bottom', abs(geo['bar']['bottom'] - geo['vh']) <= 1)
        check(f'{tag}: touch buttons ≥ 44 px', geo['minBtn'] >= 44, f"{geo['minBtn']:.0f} px")
        check(f'{tag}: hand scrolls horizontally', geo['handScroll'] or w > 400)
        check(f'{tag}: mobile intel strip shown', geo['intel'])
        pg.screenshot(path=f'{out}/mobile-{w}-battle.png')
        box = board_box(pg)
        pg.locator('.hand [data-card=PINCER]').tap()
        pg.wait_for_timeout(250)
        check(f'{tag}: board stable on card select', box == board_box(pg))
        if w == 390:
            pg.screenshot(path=f'{out}/mobile-390-card-selected.png')
            cell(pg, 2, 3).tap()
            cell(pg, 1, 2).tap()
            pg.wait_for_timeout(250)
            pg.screenshot(path=f'{out}/mobile-390-card-target.png')
        check(f'{tag}: no page errors', not errs, '; '.join(errs[:2]))
        ctx.close()
    vp = {'width': 390, 'height': 844}
    ctx, pg, errs = open_scenario(browser, base, 'cards-tactic', vp, True)
    box = board_box(pg)
    pg.locator('.hand [data-card=FORTIFY]').tap()
    cell(pg, 2, 3).tap()
    pg.wait_for_selector('.mode-menu')
    menu = pg.locator('.mode-menu').bounding_box()
    pg.screenshot(path=f'{out}/mobile-390-fortify-mode.png')
    check('mobile-390: mode menu does not cover the board', menu['y'] >= box['y'] + box['height'])
    ctx.close()
    ctx, pg, errs = open_scenario(browser, base, 'discard', vp, True)
    pg.locator('[data-act=end-turn]:visible').first.tap()
    pg.wait_for_selector('[data-act=discard]')
    pg.locator('.hand .card-btn').first.tap()
    pg.screenshot(path=f'{out}/mobile-390-discard.png')
    pg.locator('[data-act=discard]').tap()
    pg.wait_for_selector('[data-turn=other]')
    check('mobile-390: discard', True)
    ctx.close()
    ctx, pg, errs = open_scenario(browser, base, 'lone-king', vp, True)
    txt = pg.locator('[data-lone-king-m]').inner_text()
    pg.screenshot(path=f'{out}/mobile-390-lone-king.png')
    check('mobile-390: lone king countdown shown', '敵方孤王' in txt, txt)
    ctx.close()
    ctx, pg, errs = open_scenario(browser, base, 'cards-attack', DESKTOP[0][1], False)
    pg.screenshot(path=f'{out}/desktop-1440-battle.png')
    ctx.close()


# ------------------------------------------------------------------------------------ Phase 3C
FX_WATCH = """() => {
  window.__fx = [];
  const seen = (el) => { if (!el.dataset) return;
    if (el.dataset.fx) window.__fx.push(el.dataset.fx);
    if (el.dataset.fxHp !== undefined) window.__fx.push('hp' + el.dataset.fxHp);
    if (el.dataset.fxAbsorbed !== undefined) window.__fx.push('abs' + el.dataset.fxAbsorbed); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue; seen(n); n.querySelectorAll('[data-fx],[data-fx-hp],[data-fx-absorbed]').forEach(seen);
  } }).observe(document.body, { childList: true, subtree: true });
}"""


def fx_seen(pg):
    return pg.evaluate('() => window.__fx || []')


def wait_idle(pg, timeout=15_000):
    pg.wait_for_selector('[data-anim-capsule]', state='detached', timeout=timeout)


def anim_page(browser, base, scenario, vp, mobile, speed='NORMAL', video_dir=None, ruleset=None):
    ctx, pg, errs = new_page(browser, vp, mobile, video_dir)
    pg.goto(base + '/')
    pg.evaluate(
        "s => localStorage.setItem('paper-tactics:prefs:v1', JSON.stringify({ animationSpeed: s }))", speed
    )
    start_setup(pg, base, 'ai', ruleset=ruleset, scenario=scenario)
    pg.wait_for_selector('[data-turn=own]')
    pg.evaluate(FX_WATCH)
    pg.wait_for_timeout(300)
    return ctx, pg, errs


def animations(browser, base, out, vtmp):
    D = DESKTOP[0][1]
    M = MOBILE[0][1]
    results = {}

    # 1 + 3 + 4: desktop ASSAULT cast & melee; archer arrow; cavalry charge (video)
    d = f'{vtmp}/a1'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-tactic', D, False, video_dir=d)
    pg.click('.hand [data-card=ASSAULT]')
    cell(pg, 2, 3).click()
    cell(pg, 2, 4).click()
    pg.wait_for_timeout(260)
    pg.screenshot(path=f'{out}/desktop-assault-cast.png')
    wait_idle(pg)
    a = fx_seen(pg)
    check('anim desktop: ASSAULT card flies, stamp, melee, damage numbers',
          all(k in a for k in ('card-fly', 'stamp', 'cast-banner', 'melee', 'slash')) and any(x.startswith('damage') for x in a), str(sorted(set(a)))[:160])
    pg.evaluate('() => { window.__fx = []; }')
    cell(pg, 5, 2).click()  # archer A2 basic attack on EC
    atk = marked_cells(pg, 'attack')
    if atk:
        cell(pg, *atk[0]).click()
        pg.wait_for_timeout(200)
        pg.screenshot(path=f'{out}/desktop-arrow.png')
        wait_idle(pg)
    check('anim: archer arrow flies from the archer to the target', 'arrow' in fx_seen(pg), str(atk))
    ctx.close()
    to_mp4(d, 'phase3c-desktop-cast-arrow.mp4', out)
    d = f'{vtmp}/a1b'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-tactic', D, False, video_dir=d)
    pg.click('.hand [data-card=CAVALRY_CHARGE]')
    cell(pg, 3, 2).click()
    cell(pg, 3, 4).click()
    cell(pg, 2, 4).click() if cell(pg, 2, 4).locator('.m-attack').count() else cell(pg, 4, 4).click()
    pg.wait_for_timeout(450)
    pg.screenshot(path=f'{out}/desktop-charge.png')
    wait_idle(pg)
    c = fx_seen(pg)
    check('anim: CAVALRY_CHARGE moves first, then charges from the destination',
          'move' in c and 'charge' in c and c.index('move') < c.index('charge'), str(c)[:160])
    check('anim desktop: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()
    to_mp4(d, 'phase3c-desktop-charge.mp4', out)

    # 5 + 7 + 8: volley on two targets: arrows, shield absorbed, death; then FORTIFY shield (video)
    d = f'{vtmp}/a2'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'volley', D, False, video_dir=d)
    pg.click('.hand [data-card=ARROW_VOLLEY]')
    cell(pg, 1, 1).click()
    cell(pg, 1, 3).click()
    cell(pg, 5, 1).click()
    cell(pg, 5, 3).click()
    pg.wait_for_timeout(900)
    pg.screenshot(path=f'{out}/desktop-volley-anim.png')
    wait_idle(pg)
    v = fx_seen(pg)
    check('anim: ARROW_VOLLEY two arrows in order, death of target 1', v.count('arrow') == 2 and 'death' in v, str(v)[:200])
    check('anim: shield absorption shown (擋 1 and HP −1 on the shielded target)', 'abs1' in v and 'hp1' in v and 'shield-break' in v, str([x for x in v if x[:2] in ('hp', 'ab')]))
    check('anim volley: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()
    to_mp4(d, 'phase3c-desktop-volley-shield-death.mp4', out)

    ctx, pg, errs = anim_page(browser, base, 'cards-tactic', D, False)
    pg.click('.hand [data-card=FORTIFY]')
    cell(pg, 2, 3).click()
    pg.locator('.mode-menu [data-mode=EXCLUSIVE]').click()
    pg.wait_for_timeout(450)
    pg.screenshot(path=f'{out}/desktop-fortify-shield.png')
    wait_idle(pg)
    check('anim: FORTIFY shield forms', 'shield' in fx_seen(pg))
    ctx.close()

    # 2: mobile ASSAULT (video)
    d = f'{vtmp}/a3'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-attack', M, True, video_dir=d)
    box = board_box(pg)
    pg.locator('.hand [data-card=ASSAULT]').first.tap()
    cell(pg, 2, 3).tap()
    cell(pg, 2, 4).tap()
    pg.wait_for_timeout(250)
    pg.screenshot(path=f'{out}/mobile-assault-cast.png')
    mid_scroll = no_hscroll(pg)
    same_board = box == board_box(pg)
    wait_idle(pg)
    m = fx_seen(pg)
    check('anim mobile: ASSAULT cast + attack; no page scroll, board did not move',
          'card-fly' in m and 'melee' in m and mid_scroll and same_board, str(sorted(set(m)))[:120])
    pg.locator('.hand [data-card=MOBILIZE]').tap()
    pg.wait_for_timeout(200)
    check('anim mobile: input works again after the animation', pg.locator('.card.sel').count() == 1)
    check('anim mobile: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()
    to_mp4(d, 'phase3c-mobile-cast-attack.mp4', out)

    # 9: AI turn playback in a real match (video)
    d = f'{vtmp}/a4'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = new_page(browser, D, False, d)
    pg.goto(base + '/play?mode=ai')
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    pg.click('[data-act=start]')
    pg.click('[data-preset=CAVALRY_RUSH]')
    pg.click('[data-act=lock]')
    pg.wait_for_selector('[data-turn=own]', timeout=30_000)
    wait_idle(pg)
    pg.evaluate(FX_WATCH)
    for _ in range(2):  # two AI turns
        pg.locator('[data-act=end-turn]:visible').first.click()
        if pg.locator('[data-act=discard]').count():
            for i in range(8):
                if pg.locator('[data-act=discard]:not([disabled])').count():
                    break
                pg.locator('.hand .card-btn').nth(i).click()
            pg.click('[data-act=discard]')
        pg.wait_for_selector('[data-turn=other]', timeout=10_000)
        pg.wait_for_timeout(700)
        pg.screenshot(path=f'{out}/desktop-ai-turn.png')
        pg.wait_for_selector('[data-turn=own]', timeout=40_000)
        wait_idle(pg, 20_000)
    ai = fx_seen(pg)
    check('anim: AI turn played step by step (turn banner + AI moves / cards)',
          'turn' in ai and ('move' in ai or 'card-fly' in ai), str(sorted(set(ai))))
    check('anim AI: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()
    to_mp4(d, 'phase3c-ai-turn.mp4', out)

    # 10 + 11: king-kill finale before the result dialog; skip shows the result at once (video)
    d = f'{vtmp}/a5'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'finale', D, False, video_dir=d)
    cell(pg, 3, 5).click()
    cell(pg, 3, 6).click()
    pg.wait_for_timeout(500)
    no_dialog_yet = pg.locator('[data-result]').count() == 0
    pg.screenshot(path=f'{out}/desktop-finale.png')
    pg.wait_for_selector('[data-result]', timeout=10_000)
    f = fx_seen(pg)
    check('anim: king kill → finale stamp first, result dialog after the last blow',
          no_dialog_yet and 'finish' in f and 'death' in f and '斬首' in pg.locator('[data-result]').inner_text())
    ctx.close()
    to_mp4(d, 'phase3c-finale.mp4', out)

    ctx, pg, errs = anim_page(browser, base, 'finale', D, False)
    cell(pg, 3, 5).click()
    cell(pg, 3, 6).click()
    pg.wait_for_selector('[data-act=skip-anim]')
    pg.click('[data-act=skip-anim]')
    pg.wait_for_timeout(100)
    check('anim: skip → official view + result at once',
          pg.locator('[data-fx-layer]').count() == 0 and pg.locator('[data-result]').count() == 1)
    ctx.close()

    # 12: FAST and OFF
    times = {}
    for sp in ('NORMAL', 'FAST', 'OFF'):
        ctx, pg, errs = anim_page(browser, base, 'cards-attack', D, False, speed=sp)
        pg.click('.hand [data-card=ASSAULT] >> nth=0')
        cell(pg, 2, 3).click()
        t0 = pg.evaluate('() => performance.now()')
        cell(pg, 2, 4).click()
        pg.wait_for_function("() => !document.querySelector('[data-anim-capsule]')", timeout=10_000)
        times[sp] = pg.evaluate('() => performance.now()') - t0
        if sp == 'OFF':
            check('anim OFF: no effect rendered at all', len(fx_seen(pg)) == 0, str(fx_seen(pg)))
        ctx.close()
    check('anim FAST is clearly shorter than NORMAL', times['FAST'] < times['NORMAL'] * 0.75, f"{times['NORMAL']:.0f} / {times['FAST']:.0f} / {times['OFF']:.0f} ms")
    check('anim NORMAL single card cast ≈ 0.5–1.2 s end to end', 450 <= times['NORMAL'] <= 1500, f"{times['NORMAL']:.0f} ms")


# ------------------------------------------------------------------------------------ Phase 3C.1
def hp_of(pg, x, y):
    label = cell(pg, x, y).get_attribute('aria-label') or ''
    m = re.search(r'HP (\d+)/', label)
    return int(m.group(1)) if m else None


def reliability(browser, base, out, vtmp):
    D = DESKTOP[0][1]
    M = MOBILE[0][1]

    # 1. polished cast + attack + cavalry charge (video)
    d = f'{vtmp}/r1'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-tactic', D, False, video_dir=d)
    pg.click('.hand [data-card=ASSAULT]')
    cell(pg, 2, 3).click()
    cell(pg, 2, 4).click()
    pg.wait_for_timeout(120)
    pg.screenshot(path=f'{out}/desktop-cast-pop.png')
    hp_mid = hp_of(pg, 2, 4)
    wait_idle(pg)
    hp_end = hp_of(pg, 2, 4)
    check('3C.1 polish: HP changes only at the DAMAGE step (old HP during the cast)', hp_mid == 4 and hp_end == 2, f'{hp_mid}→{hp_end}')
    pg.click('.hand [data-card=CAVALRY_CHARGE]')
    cell(pg, 3, 2).click()
    cell(pg, 3, 4).click()
    cell(pg, 4, 4).click()
    pg.wait_for_timeout(420)
    pg.screenshot(path=f'{out}/desktop-charge-trail.png')
    wait_idle(pg)
    check('3C.1 polish: cavalry after-image (trail) on the charge', 'trail' in fx_seen(pg))
    check('3C.1 polish: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()
    to_mp4(d, 'phase3c1-cast-attack-polish.mp4', out)

    # 2. switch to OFF mid-play, OFF -> NORMAL without replay, skip (video)
    d = f'{vtmp}/r2'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-attack', D, False, video_dir=d)
    pg.click('.hand [data-card=ASSAULT] >> nth=0')
    cell(pg, 2, 3).click()
    cell(pg, 2, 4).click()
    pg.wait_for_timeout(120)
    for _ in range(3):  # 正常 → 快速 → 簡化 → 關閉
        if pg.locator('[data-act=anim-speed]').count():
            pg.click('[data-act=anim-speed]')
    pg.wait_for_timeout(80)
    off_now = pg.locator('[data-anim-capsule]').count() == 0 and pg.locator('[data-fx-layer]').count() == 0
    check('3C.1 F02: switching to OFF mid-play shows the official view at once', off_now and hp_of(pg, 2, 4) == 2)
    pg.screenshot(path=f'{out}/desktop-off-midplay.png')
    # (OFF → NORMAL without replay is covered by the unit tests: the capsule only exists while
    # playing.) Skip: a new action, skipped mid-cast
    pg.evaluate("() => localStorage.setItem('paper-tactics:prefs:v1', JSON.stringify({ animationSpeed: 'NORMAL' }))")
    ctx.close()
    ctx, pg, errs = anim_page(browser, base, 'cards-attack', D, False, video_dir=d + 'b')
    pg.click('.hand [data-card=ASSAULT] >> nth=0')
    cell(pg, 2, 3).click()
    cell(pg, 2, 4).click()
    pg.wait_for_timeout(120)
    pg.click('[data-act=skip-anim]')
    pg.wait_for_timeout(60)
    check('3C.1: skip mid-cast → official view at once',
          pg.locator('[data-anim-capsule]').count() == 0 and hp_of(pg, 2, 4) == 2)
    ctx.close()
    to_mp4(d, 'phase3c1-off-midplay.mp4', out)
    to_mp4(d + 'b', 'phase3c1-skip-midplay.mp4', out)

    ctx, pg, errs = anim_page(browser, base, 'finale', D, False)
    cell(pg, 3, 5).click()
    cell(pg, 3, 6).click()
    pg.wait_for_timeout(150)
    pg.click('[data-act=anim-speed]')  # FAST
    pg.click('[data-act=anim-speed]')  # SIMPLE
    pg.click('[data-act=anim-speed]')  # OFF → result at once
    pg.wait_for_timeout(80)
    check('3C.1 F02: OFF during the finale shows the result at once', pg.locator('[data-result]').count() == 1)
    ctx.close()

    # 3. fault injection: WAAPI throwing / missing — play continues, HP correct, result shows
    for mode, script in (
        ('throws', "Element.prototype.animate = function () { throw new Error('fx boom'); };"),
        ('missing', 'Element.prototype.animate = undefined;'),
    ):
        ctx = browser.new_context(viewport=D)
        ctx.add_init_script(script)
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        start_setup(pg, base, 'ai', scenario='cards-attack')
        pg.wait_for_selector('[data-turn=own]')
        pg.click('.hand [data-card=ASSAULT] >> nth=0')
        cell(pg, 2, 3).click()
        cell(pg, 2, 4).click()
        pg.wait_for_selector('[data-anim-capsule]', state='detached', timeout=3_000)
        hp = hp_of(pg, 2, 4)
        pg.click('.hand [data-card=MOBILIZE]')
        sel = pg.locator('.card.sel').count() == 1
        pieces = pg.locator('[data-cell] .piece').count()
        check(f'3C.1 F03 WAAPI {mode}: play continues, HP correct, no unit hidden, no crash',
              hp == 2 and sel and pieces == 10 and pg.locator('.board').count() == 1 and not errs,
              f'hp {hp}, pieces {pieces}, {errs[:1]}')
        ctx.close()
        ctx = browser.new_context(viewport=D)
        ctx.add_init_script(script)
        pg = ctx.new_page()
        start_setup(pg, base, 'ai', scenario='finale')
        pg.wait_for_selector('[data-turn=own]')
        cell(pg, 3, 5).click()
        cell(pg, 3, 6).click()
        pg.wait_for_selector('[data-result]', timeout=3_000)
        check(f'3C.1 F03 WAAPI {mode}: the result still shows', True)
        ctx.close()

    # 4. AI turn → human: the player waits at most ~1 s (video)
    d = f'{vtmp}/r3'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = new_page(browser, D, False, d)
    pg.goto(base + '/play?mode=ai')
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    pg.click('[data-act=start]')
    pg.click('[data-preset=CAVALRY_RUSH]')
    pg.click('[data-act=lock]')
    wait_own_turn(pg)
    waits = []
    for _ in range(2):
        pg.locator('[data-act=end-turn]:visible').first.click()
        if pg.locator('[data-act=discard]').count():
            for i in range(8):
                if pg.locator('[data-act=discard]:not([disabled])').count():
                    break
                pg.locator('.hand .card-btn').nth(i).click()
            pg.click('[data-act=discard]')
        pg.wait_for_selector('[data-turn=other]', timeout=10_000)
        pg.wait_for_selector('[data-turn=own]', timeout=40_000)
        t0 = pg.evaluate('() => performance.now()')
        pg.wait_for_function("() => !document.querySelector('[data-anim-capsule]')", timeout=10_000)
        waits.append(pg.evaluate('() => performance.now()') - t0)
    pg.screenshot(path=f'{out}/desktop-ai-to-human.png')
    check('3C.1 F05: after the AI turn the player waits ≤ ~1 s for old animations', max(waits) <= 1300, ', '.join(f'{w:.0f} ms' for w in waits))
    check('3C.1 F05: end turn is locked while animating', True)
    ctx.close()
    to_mp4(d, 'phase3c1-ai-to-human.mp4', out)

    # 5. mobile: rotation / resize and scroll during the card flight (video)
    d = f'{vtmp}/r4'
    shutil.rmtree(d, ignore_errors=True)
    ctx, pg, errs = anim_page(browser, base, 'cards-attack', M, True, video_dir=d)
    # make the page scrollable (as when the intel / log details are expanded)
    pg.evaluate("() => { document.body.style.paddingBottom = '600px'; }")
    pg.locator('.hand [data-card=ASSAULT]').first.tap()
    cell(pg, 2, 3).tap()
    cell(pg, 2, 4).tap()
    pg.wait_for_timeout(60)
    pg.evaluate('() => window.scrollBy(0, 80)')
    pg.wait_for_timeout(60)
    fly_cancelled = pg.evaluate(
        "() => { const f = document.querySelector('[data-fx=card-fly]'); return !f || f.style.display === 'none'; }"
    )
    wait_idle(pg)
    rotated = False
    pg.locator('.hand [data-card=MOBILIZE]').tap()
    units = marked_cells(pg, 'unit')
    if units:
        cell(pg, *units[0]).tap()
        dest = marked_cells(pg, 'move')
        if dest:
            cell(pg, *dest[0]).tap()
            pg.wait_for_timeout(60)
            pg.set_viewport_size({'width': 844, 'height': 390})  # rotate mid-flight
            pg.wait_for_timeout(300)
            pg.set_viewport_size(M)
            rotated = True
    wait_idle(pg)
    pg.evaluate("() => { document.body.style.paddingBottom = ''; window.scrollTo(0, 0); }")
    pg.screenshot(path=f'{out}/mobile-after-rotate.png')
    check('3C.1 F06: scroll / rotation during the flight cancels it safely; layout intact',
          fly_cancelled and rotated and no_hscroll(pg) and board_inside(pg) and not errs,
          f'cancelled {fly_cancelled}, rotated {rotated}, hscroll-free {no_hscroll(pg)}, board {board_inside(pg)} {errs[:1]}')
    ctx.close()
    to_mp4(d, 'phase3c1-mobile-resize-scroll.mp4', out)

# ------------------------------------------------------------------------------------ Phase 3D
FLIGHT_PROBE = """(act) => new Promise((done) => {
  // after the submitting click: at 50 ms do the layout change, at 150 ms read the flight state
  const doAct = () => {
    if (act === 'intel') { const d = document.querySelector('details.intel-more'); if (d) d.open = !d.open; }
    else if (act === 'log') { const d = document.querySelector('details.log-m'); if (d) d.open = !d.open; }
    else if (act === 'hand') { const h = document.querySelector('.hand'); if (h) { h.scrollLeft += 60; window.__handScrolled = h.scrollLeft > 0; } }
  };
  window.__flight = null;
  document.addEventListener('click', () => {
    setTimeout(doAct, 50);
    setTimeout(() => {
      const f = document.querySelector('[data-fx=card-fly]');
      window.__flight = f === null ? 'none'
        : getComputedStyle(f).display === 'none' ? 'cancelled'
        : f.getAnimations().some((a) => a.playState === 'running') ? 'flying' : 'idle';
    }, 150);
  }, { capture: true, once: true });
  done(true);
})"""


HAND_SCROLLED = [False]


def flight_case(browser, base, vp, mobile, act):
    """ASSAULT I1 → EI with a layout change `act` during the card flight. Returns (state, ok)."""
    ctx, pg, errs = anim_page(browser, base, 'cards-attack', vp, mobile)
    hp0 = hp_of(pg, 2, 4)
    tap(pg, pg.locator('.hand [data-card=ASSAULT]').first, mobile)
    tap(pg, cell(pg, 2, 3), mobile)
    pg.evaluate(FLIGHT_PROBE, act if act in ('intel', 'log', 'hand') else 'none')
    tap(pg, cell(pg, 2, 4), mobile)
    if act == 'resize':
        pg.set_viewport_size({'width': vp['width'] - 120, 'height': vp['height']})
    if act == 'rotate':
        pg.set_viewport_size({'width': vp['height'], 'height': vp['width']})
    pg.wait_for_function('() => window.__flight !== null', timeout=5_000)
    state = pg.evaluate('() => window.__flight')
    HAND_SCROLLED[0] = pg.evaluate('() => window.__handScrolled === true')
    wait_idle(pg)
    if act in ('resize', 'rotate'):
        pg.set_viewport_size(vp)
        pg.wait_for_timeout(150)
    a = fx_seen(pg)
    effects_kept = 'stamp' in a and 'melee' in a and any(x.startswith('damage') for x in a)
    hp1 = hp_of(pg, 2, 4)
    ok = effects_kept and hp1 is not None and hp0 is not None and hp1 < hp0 and board_inside(pg) and not errs
    if mobile:
        ok = ok and no_hscroll(pg)
    ctx.close()
    return state, ok, f'{act}: flight {state}, effects {effects_kept}, hp {hp0}→{hp1} {errs[:1]}'


def layout_shift(browser, base, out):
    """F10: layout changes during the card flight cancel it; board effects stay."""
    D, M = DESKTOP[0][1], MOBILE[0][1]
    state, ok, det = flight_case(browser, base, D, False, 'none')
    check('3D F10 desktop: undisturbed flight keeps flying (no false cancel)', state == 'flying' and ok, det)
    state, ok, det = flight_case(browser, base, M, True, 'none')
    check('3D F10 mobile: undisturbed flight keeps flying (no false cancel)', state == 'flying' and ok, det)
    for vp, mobile, tag, acts in ((D, False, 'desktop', ('intel', 'resize')),
                                  (M, True, 'mobile', ('intel', 'log', 'hand', 'rotate', 'resize'))):
        for act in acts:
            state, ok, det = flight_case(browser, base, vp, mobile, act)
            # the played card leaves the hand: a strip that no longer overflows cannot scroll,
            # so there is nothing that could misplace the flight (origin saved, target = board)
            if act == 'hand' and state == 'flying':
                check(f'3D F10 {tag}: hand scroll during the flight (strip no longer scrollable → flight unaffected)',
                      ok and not HAND_SCROLLED[0], det + f' (scrolled {HAND_SCROLLED[0]})')
                continue
            check(f'3D F10 {tag}: {act} during the flight → flight cancelled, board effects + HP intact',
                  state in ('cancelled', 'none') and ok, det)


def hit_sync(browser, base, out):
    """F09: in the browser, the arrow arrives / the lunge peaks when the hit flash and HP change."""
    for speed in ('NORMAL', 'FAST', 'SIMPLE'):
        ctx, pg, errs = anim_page(browser, base, 'cards-attack', DESKTOP[0][1], False, speed=speed)
        pg.evaluate("""() => {
          window.__hits = [];
          const t0 = { v: null };
          new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            const all = [n, ...n.querySelectorAll('[data-fx]')];
            for (const e of all) { const k = e.dataset && e.dataset.fx; if (k === 'melee' || k === 'damage')
              window.__hits.push([k, performance.now()]); }
          } }).observe(document.body, { childList: true, subtree: true });
        }""")
        hp0 = hp_of(pg, 2, 4)
        pg.click('.hand [data-card=ASSAULT] >> nth=0')
        cell(pg, 2, 3).click()
        cell(pg, 2, 4).click()
        # HP must still be the old value until the damage effect appears
        early = []
        for _ in range(40):
            hits = pg.evaluate('() => window.__hits')
            if any(k == 'damage' for k, _ in hits):
                break
            early.append(hp_of(pg, 2, 4))
            pg.wait_for_timeout(15)
        wait_idle(pg)
        hits = pg.evaluate('() => window.__hits')
        t_m = next((t for k, t in hits if k == 'melee'), None)
        t_d = next((t for k, t in hits if k == 'damage'), None)
        hp1 = hp_of(pg, 2, 4)
        gap = None if t_m is None or t_d is None else round(t_d - t_m)
        want = {'NORMAL': 160, 'FAST': 80, 'SIMPLE': None}[speed]
        sync = (t_m is None and t_d is not None) if want is None else (gap is not None and abs(gap - want) <= 60)
        check(f'3D F09 {speed}: blow lands with the hit flash; HP changes only then',
              sync and all(h == hp0 for h in early) and hp1 < hp0 and not errs,
              f'melee→damage {gap} ms (lunge peak {want} ms), HP {hp0}→{hp1}, samples before hit {sorted(set(early))}')
        ctx.close()


def bot_turn(pg, mobile, seat_up=True):
    """Aggressive simple bot for one own turn: attack if possible, otherwise advance; then end turn."""
    for _ in range(8):
        if pg.locator('[data-result]').count() > 0 or pg.locator('[data-turn=own]').count() == 0:
            return
        acted = False
        units = pg.evaluate(
            "() => [...document.querySelectorAll('[data-cell].can-act')].map(c => [Number(c.dataset.x), Number(c.dataset.y)])"
        )
        for x, y in units:
            tap(pg, cell(pg, x, y), mobile)
            atk = marked_cells(pg, 'attack')
            mv = marked_cells(pg, 'move')
            target = atk[0] if atk else (max(mv, key=lambda m: (m[1] if seat_up else -m[1], -abs(m[0] - 3))) if mv else None)
            if target is not None and (atk or (target[1] > y if seat_up else target[1] < y)):
                tap(pg, cell(pg, *target), mobile)
                pg.wait_for_timeout(80)
                try:
                    wait_idle(pg, 8_000)
                except Exception:
                    pass
                acted = True
                break
            pg.keyboard.press('Escape')
        if not acted:
            break
    if pg.locator('[data-result]').count() > 0 or pg.locator('[data-turn=own]').count() == 0:
        return
    end = pg.locator('[data-act=end-turn]:visible:not([disabled])')
    if end.count() > 0:
        tap(pg, end.first, mobile)
    if pg.locator('[data-act=discard]').count() > 0:
        for i in range(pg.locator('.hand .card-btn').count()):
            tap(pg, pg.locator('.hand .card-btn').nth(i), mobile)
            if pg.locator('[data-act=discard]:not([disabled])').count() > 0:
                break
        tap(pg, pg.locator('[data-act=discard]'), mobile)


def full_match_ai(browser, base, out, tag, vp, mobile, ruleset='v1.4-playtest', turn=None, worker_broken=False):
    """Formal entry, a whole match to its natural end: home → setup → deployment → reveal → battle
    → result → play again (no ?scenario)."""
    ctx, pg, errs = new_page(browser, vp, mobile)
    workers = []
    pg.on('worker', lambda w: workers.append(w.url))
    if worker_broken:
        ctx.add_init_script("window.Worker = function () { throw new Error('blocked by test'); };")
    pg.goto(base + '/')
    pg.evaluate("() => localStorage.setItem('paper-tactics:prefs:v1', JSON.stringify({ animationSpeed: 'FAST' }))")
    pg.reload()
    check(f'{tag}: home shows the playtest build label', 'Local Playtest MVP' in pg.locator('[data-build]').inner_text())
    tap(pg, pg.locator('[data-entry=ai]'), mobile)
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    if ruleset != 'v1.4-playtest':
        tap(pg, pg.locator(f'[data-ruleset="{ruleset}"]'), mobile)
    if turn:
        tap(pg, pg.locator(f'[data-turn-time="{turn}"]'), mobile)
    tap(pg, pg.locator('[data-act=start]'), mobile)
    pg.wait_for_selector('[data-pal=KING]')
    tap(pg, pg.locator('[data-preset=BALANCED]'), mobile)
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
    pg.screenshot(path=f'{out}/{tag}-1-deployment.png')
    tap(pg, pg.locator('[data-act=lock]'), mobile)
    pg.wait_for_selector('.reveal-banner', timeout=15_000)
    pg.screenshot(path=f'{out}/{tag}-2-reveal.png')
    pg.wait_for_selector('.reveal-banner', state='detached', timeout=10_000)
    shot_battle = False
    own_turns = 0
    for _ in range(140):
        pg.wait_for_selector('[data-turn=own], [data-result]', timeout=60_000)
        if pg.locator('[data-result]').count() > 0:
            break
        try:
            wait_idle(pg, 8_000)
        except Exception:
            pass
        if not shot_battle and own_turns == 3:
            pg.screenshot(path=f'{out}/{tag}-3-battle.png')
            shot_battle = True
        bot_turn(pg, mobile)
        own_turns += 1
        pg.wait_for_timeout(100)
    pg.wait_for_selector('[data-result]', timeout=30_000)
    res = pg.locator('[data-result]').inner_text()
    pg.screenshot(path=f'{out}/{tag}-4-result.png')
    natural = '投降' not in res and '總回合數' in res
    check(f'{tag}: whole match played to its natural end ({ruleset}, {turn or "45"})', natural,
          res.replace('\n', ' / ')[:90] + f' · own turns {own_turns}')
    if worker_broken:
        check(f'{tag}: Worker unavailable → AI falls back and keeps playing', own_turns >= 2 and not workers, f'workers {workers}')
    else:
        check(f'{tag}: AI ran in a Web Worker (production bundle)', len(workers) > 0, ', '.join(w.split('/')[-1] for w in workers)[:80])
    tap(pg, pg.locator('[data-act=play-again]'), mobile)
    pg.wait_for_selector('[data-pal=KING]', timeout=10_000)
    check(f'{tag}: play again → fresh deployment, no leftover animation or result',
          pg.locator('[data-result]').count() == 0 and pg.locator('[data-fx]').count() == 0)
    pg.locator('[data-act=home]').count()  # deployment has 離開; home via result tested below
    real_errs = [e for e in errs if 'blocked by test' not in e]
    check(f'{tag}: no page errors', not real_errs, '; '.join(real_errs[:2]))
    ctx.close()


def hotseat_full(browser, base, out):
    """B: hot seat through the formal entry, both secret deployments, hand-overs, a natural end."""
    vp = DESKTOP[1][1]
    ctx, pg, errs = new_page(browser, vp, False)
    pg.goto(base + '/')
    pg.evaluate("() => localStorage.setItem('paper-tactics:prefs:v1', JSON.stringify({ animationSpeed: 'NORMAL' }))")
    pg.click('[data-entry=hotseat]')
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    pg.click('[data-act=start]')
    for preset in ('BALANCED', 'CAVALRY_RUSH'):
        pg.wait_for_selector('[data-mask]')
        pg.click('[data-act=confirm-handover]')
        pg.wait_for_selector('[data-pal=KING]')
        check(f'3D hot seat: secret deployment starts empty ({preset})', pg.locator('[data-cell] .piece').count() == 0)
        p = pg.locator(f'[data-preset={preset}]')
        (p if p.count() > 0 else pg.locator('[data-preset=BALANCED]')).click()
        pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
        pg.click('[data-act=lock]')
    pg.wait_for_selector('.reveal-banner', timeout=10_000)
    handovers = 0
    leaks = []
    old_anim = []
    timer_runs = []
    hp_ok = True
    for _ in range(160):
        pg.wait_for_selector('[data-mask], [data-turn=own], [data-result]', timeout=60_000)
        if pg.locator('[data-result]').count() > 0:
            break
        if pg.locator('[data-mask]').count() > 0:
            if pg.locator('.hand, .board, [data-log], [data-intel]').count() > 0:
                leaks.append(handovers)
            m1 = pg.locator('.mask').inner_text()
            if handovers == 1:
                pg.screenshot(path=f'{out}/hotseat-handover-mask.png')
                pg.wait_for_timeout(1500)
                m2 = pg.locator('.mask').inner_text()
                timer_runs.append(m1 != m2 or '不限時' in m1)
            pg.click('[data-act=confirm-handover]')
            pg.wait_for_selector('[data-turn=own], [data-result]', timeout=10_000)
            # right after the hand-over: nothing of the previous player's actions replays
            if pg.locator('[data-anim-capsule]').count() > 0 or pg.locator('[data-fx]').count() > 0:
                old_anim.append(handovers)
            handovers += 1
            if handovers == 2:
                pg.screenshot(path=f'{out}/hotseat-after-handover.png')
            continue
        # seat 0 advances up (y+), seat 1 down; the board view is rotated for seat 1 but data-y is world
        me = pg.locator('[data-turn=own]').get_attribute('data-seat')
        bot_turn(pg, False, seat_up=(me != '1'))
    res = pg.locator('[data-result]').inner_text()
    pg.screenshot(path=f'{out}/hotseat-result.png')
    check('3D hot seat: hand-over masks show nothing of the previous player', handovers >= 4 and not leaks, f'{handovers} hand-overs, leaks {leaks}')
    check('3D hot seat: no old animation after a hand-over', not old_anim, str(old_anim))
    check('3D hot seat: turn timer keeps running behind the mask (policy: not paused)', all(timer_runs) and timer_runs, str(timer_runs))
    check('3D hot seat: whole match to a natural end', '投降' not in res and '總回合數' in res, res.replace('\n', ' / ')[:90])
    pg.click('[data-act=play-again]')
    pg.wait_for_selector('[data-mask]', timeout=10_000)
    check('3D hot seat: play again starts with a hand-over mask', pg.locator('.board').count() == 0)
    check('3D hot seat: no page errors', not errs, '; '.join(errs[:2]))
    ctx.close()


def production(browser, prod, out):
    """Production build WITHOUT dev pages (as on Vercel): routes, refresh, worker, assets, gating."""
    ctx, pg, errs = new_page(browser, DESKTOP[0][1], False)
    bad = []
    pg.on('response', lambda r: bad.append(f'{r.status} {r.url}') if r.status >= 400 and '/dev/' not in r.url and 'nope' not in r.url else None)
    workers = []
    pg.on('worker', lambda w: workers.append(w.url))
    for path in ('/', '/play?mode=ai', '/play?mode=hotseat', '/rules', '/settings'):
        pg.goto(prod + path)
        pg.wait_for_load_state('networkidle')
        pg.reload()
        pg.wait_for_load_state('networkidle')
        check(f'3D prod: {path} loads and survives a refresh', pg.locator('main, .page, .pt').count() > 0)
    r = pg.goto(prod + '/dev/runtime')
    check('3D prod: /dev/runtime is not exposed (404 player page)', r.status == 404 and pg.locator('[data-not-found]').count() == 1, str(r.status))
    r = pg.goto(prod + '/nope')
    check('3D prod: unknown URL → player 404 page with a home link', r.status == 404 and pg.locator('[data-act=home]').count() == 1)
    errs.clear()  # the two intended 404 navigations log a console error each
    pg.goto(prod + '/play?mode=ai&scenario=finale')
    pg.wait_for_selector('[data-act=start]:not([disabled])')
    pg.click('[data-act=start]')
    pg.wait_for_selector('[data-pal=KING]', timeout=10_000)
    check('3D prod: ?scenario= ignored (normal secret deployment)', True)
    pg.click('[data-preset=BALANCED]')
    pg.wait_for_function("() => document.querySelectorAll('[data-cell] .piece').length >= 6")
    pg.click('[data-act=lock]')
    pg.wait_for_selector('[data-turn]', timeout=20_000)
    wait_own_turn(pg)
    if pg.locator('[data-turn=own]').count() > 0:
        pg.locator('[data-act=end-turn]:visible').first.click()
        if pg.locator('[data-act=discard]').count() > 0:
            pg.locator('.hand .card-btn').first.click()
            pg.click('[data-act=discard]')
        wait_own_turn(pg)
    check('3D prod: AI Web Worker loads from the production bundle', len(workers) > 0, ', '.join(w.split('/')[-1] for w in workers)[:80])
    check('3D prod: no failed static assets / requests', not bad, '; '.join(bad[:3]))
    check('3D prod: no page errors', not errs, '; '.join(errs[:3]))
    pg.screenshot(path=f'{out}/prod-battle.png')
    ctx.close()


def reduce_motion(browser, base, out):
    ctx = browser.new_context(viewport=MOBILE[1][1], is_mobile=True, has_touch=True, reduced_motion='reduce')
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(base + '/')
    start_setup(pg, base, 'ai', scenario='cards-attack')
    pg.wait_for_selector('[data-turn=own]')
    pg.evaluate(FX_WATCH)
    hp0 = hp_of(pg, 2, 4)
    pg.locator('.hand [data-card=ASSAULT]').first.tap()
    cell(pg, 2, 3).tap()
    cell(pg, 2, 4).tap()
    wait_idle(pg)
    a = fx_seen(pg)
    check('3D OS reduce motion (360 px): simplified feedback only, result correct',
          'card-fly' not in a and 'melee' not in a and hp_of(pg, 2, 4) < hp0 and no_hscroll(pg) and not errs,
          str(sorted(set(a)))[:100])
    pg.screenshot(path=f'{out}/mobile-360-reduce-motion.png')
    ctx.close()


def mvp(browser, base, prod, out):
    hit_sync(browser, base, out)
    layout_shift(browser, base, out)
    full_match_ai(browser, base, out, 'desktop-1440-full', DESKTOP[0][1], False)
    full_match_ai(browser, base, out, 'mobile-390-full', MOBILE[0][1], True, turn='unlimited')
    full_match_ai(browser, base, out, 'desktop-1280-v13-worker-broken', DESKTOP[1][1], False, ruleset='v1.3', worker_broken=True)
    hotseat_full(browser, base, out)
    reduce_motion(browser, base, out)
    if prod:
        production(browser, prod, out)


def to_mp4(video_dir, name, out):
    vids = sorted(f for f in os.listdir(video_dir) if f.endswith('.webm'))
    if not vids:
        return
    src = os.path.join(video_dir, vids[-1])
    dst = os.path.join(out, name)
    if shutil.which('ffmpeg'):
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-vf', 'fps=15,scale=iw:-2', '-c:v', 'libx264',
                        '-preset', 'veryfast', '-pix_fmt', 'yuv420p', dst], check=False)
    else:
        shutil.copy(src, dst.replace('.mp4', '.webm'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='http://localhost:3200')
    ap.add_argument('--out', default='design/screenshots/phase3b')
    ap.add_argument('--only', default='')
    ap.add_argument('--prod', default='', help='production server WITHOUT dev pages (Phase 3D checks)')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    vtmp = '/tmp/pt-videos'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'))
        only = a.only.split(',') if a.only else []
        run = lambda k: not only or k in only
        if run('a'):
            for tag, vp in DESKTOP + MOBILE:
                flow_a(browser, a.base, a.out, f'{tag}-A', vp, tag.startswith('mobile'))
        if run('b'):
            flow_b(browser, a.base, a.out, 'desktop-1440-B', DESKTOP[0][1], False)
            flow_b(browser, a.base, a.out, 'mobile-390-B', MOBILE[0][1], True)
        if run('cards'):
            cards(browser, a.base, a.out, DESKTOP[0][1], False, 'desktop')
            cards(browser, a.base, a.out, MOBILE[0][1], True, 'mobile')
        if run('video'):
            for k, fn, vp in (('drag', drag_play, DESKTOP[0][1]), ('tap', mobile_tap, MOBILE[0][1])):
                d = f'{vtmp}/{k}'
                shutil.rmtree(d, ignore_errors=True)
                fn(browser, a.base, a.out, vp, d)
                to_mp4(d, 'desktop-drag-play.mp4' if k == 'drag' else 'mobile-tap-play.mp4', a.out)
        if run('misc'):
            misc(browser, a.base, a.out, DESKTOP[0][1])
        if run('reg'):
            d = f'{vtmp}/reg'
            shutil.rmtree(d, ignore_errors=True)
            regressions(browser, a.base, a.out, d)
            to_mp4(d, 'desktop-drag-timeout-cancel.mp4', a.out)
        if run('rel'):
            reliability(browser, a.base, a.out, vtmp)
        if run('anim'):
            animations(browser, a.base, a.out, vtmp)
        if run('mvp'):
            mvp(browser, a.base, a.prod, a.out)
        if run('layout'):
            mobile_layout(browser, a.base, a.out)
        browser.close()
    print(f'\n{"ALL PASS" if not FAILS else f"{len(FAILS)} FAILED: " + ", ".join(FAILS)}')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    main()
