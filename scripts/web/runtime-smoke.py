"""Phase 3A browser smoke check of /dev/runtime (formal engine running in the browser).

    npm run dev                                   # another terminal (React Strict Mode on)
    python3 scripts/web/runtime-smoke.py [--base http://localhost:3000]

Needs Playwright for Python and Chrome (CHROME env, default /usr/bin/google-chrome).
Checks the whole lifecycle through the real UI: settings, secret deployment with presets,
reveal, battle with the AI in a Web Worker, 45 s default timer, legal actions, end turn,
surrender → result, reset, 不限時 (∞), hot-seat with v1.3, and zero page errors. Prints
PASS / FAIL per check; exit code 1 on any failure. Not part of CI (needs a browser).
"""
import argparse
import os
import re
import sys

from playwright.sync_api import sync_playwright

FAILS = []


def check(name, ok, detail=''):
    print(('PASS' if ok else 'FAIL'), name, f'({detail})' if detail else '')
    if not ok:
        FAILS.append(name)


def text(pg, tid):
    return pg.get_by_test_id(tid).inner_text().strip()


def wait_phase(pg, phase, timeout=30_000):
    pg.wait_for_function(
        "p => document.querySelector('[data-testid=phase]')?.textContent?.trim() === p", arg=phase, timeout=timeout
    )


def wait_human_turn(pg, timeout=60_000):
    pg.wait_for_function(
        "() => { const a = document.querySelector('[data-testid=awaiting]')?.textContent ?? ''; "
        "const r = document.querySelector('[data-testid=result]'); return r !== null || a.startsWith('玩家'); }",
        timeout=timeout,
    )


def main(base):
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        pg = b.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        pg.on('response', lambda r: errors.append(f'HTTP {r.status} {r.url}') if r.status >= 400 else None)
        pg.goto(base + '/dev/runtime')
        pg.get_by_test_id('runtime-debug').wait_for()
        pg.wait_for_timeout(800)  # Strict Mode: mount → dispose → mount
        check('Debug page renders (dev only banner)', 'DEVELOPMENT ONLY' in pg.inner_text('header'))
        check('default ruleset v1.4-playtest, default turn time 45 s',
              pg.get_by_test_id('ruleset').input_value() == 'v1.4-playtest'
              and pg.get_by_test_id('time-45').get_attribute('aria-pressed') == 'true')

        # ---- PLAYER_VS_AI, 45 s, Web Worker AI
        pg.get_by_test_id('start').click()
        wait_phase(pg, 'DEPLOYMENT')
        check('match created: secret deployment with a 60 s deadline', text(pg, 'timer').startswith('DEPLOYMENT') and '/ 1:00' in text(pg, 'timer'))
        check('Strict Mode left exactly one AI worker', len(pg.context.pages[0].workers) == 1, f'{len(pg.workers)} workers')
        pg.get_by_test_id('preset-BALANCED').click()
        pg.get_by_test_id('lock').click()
        wait_phase(pg, 'BATTLE', timeout=15_000)
        check('reveal → battle under v1.4-playtest', text(pg, 'ruleset-version') == 'v1.4-playtest')
        wait_human_turn(pg)
        t = text(pg, 'timer')
        check('turn timer 45 s by default', t.startswith('TURN') and t.endswith('/ 0:45'), t)
        aiv = re.sub(r'\s+', ' ', text(pg, 'ai-seat-view'))
        check('AI seat via the player API = public view (no hand, no private draws)',
              '"viewer": "SPECTATOR"' in aiv and '"own": null' in aiv and '"privateDraws": 0' in aiv, aiv)
        n = int(text(pg, 'legal-count'))
        check('legal actions listed from the engine', n > 0, f'{n} legal actions')
        # a legal move, then end the turn; let the AI (worker) play its turn
        moves = pg.locator('[data-testid=legal-action][data-type=BASIC_MOVE]')
        if moves.count() > 0:
            moves.first.click()
            pg.wait_for_timeout(300)
            check('legal action accepted', text(pg, 'last-submit').endswith('ACCEPTED'), text(pg, 'last-submit'))
        for _ in range(3):
            wait_human_turn(pg)
            if pg.get_by_test_id('result').count() > 0:
                break
            disc = pg.locator('[data-testid=legal-action][data-type=SELECT_DISCARDS]')
            if disc.count() > 0:
                disc.first.click()
            else:
                pg.get_by_test_id('end-turn').click()
            pg.wait_for_timeout(200)
        wait_human_turn(pg)
        turn = text(pg, 'turn') if pg.get_by_test_id('turn').count() else ''
        check('AI turns played in the worker (turn number advanced)', int(turn.split(' ')[0] or 0) >= 4, turn)
        pg.locator('[data-testid=legal-action][data-type=SURRENDER]').first.click()
        pg.get_by_test_id('result').wait_for(timeout=10_000)
        check('surrender → result shown', '勝' in text(pg, 'result'), text(pg, 'result'))
        check('finished: no timer', text(pg, 'timer') in ('—', '∞ 不限時'), text(pg, 'timer'))

        # ---- reset
        pg.get_by_test_id('reset').click()
        wait_phase(pg, 'DEPLOYMENT')
        check('reset → new match in deployment', text(pg, 'status-value') == 'RUNNING')

        # ---- 不限時
        pg.get_by_test_id('time-none').click()
        pg.get_by_test_id('start').click()
        wait_phase(pg, 'DEPLOYMENT')
        pg.get_by_test_id('preset-DEFENSIVE').click()
        pg.get_by_test_id('lock').click()
        wait_phase(pg, 'BATTLE', timeout=15_000)
        wait_human_turn(pg)
        check('不限時 shows ∞ (no turn deadline)', text(pg, 'timer') == '∞ 不限時', text(pg, 'timer'))

        # ---- hot-seat, v1.3
        pg.get_by_test_id('ruleset').select_option('v1.3')
        pg.get_by_test_id('mode').select_option('HOT_SEAT')
        pg.get_by_test_id('time-30').click()
        pg.get_by_test_id('start').click()
        wait_phase(pg, 'DEPLOYMENT')
        pg.get_by_test_id('preset-CAVALRY_RUSH').click()
        pg.get_by_test_id('lock').click()
        pg.get_by_test_id('switch-viewer').click()
        board_hidden = pg.get_by_test_id('board').inner_text().count('馬') == 0
        check('hot-seat: seat 1 sees nothing of seat 0 during secret deployment', board_hidden)
        pg.get_by_test_id('preset-DEFENSIVE').click()
        pg.get_by_test_id('lock').click()
        wait_phase(pg, 'BATTLE', timeout=15_000)
        check('hot-seat battle under v1.3, 30 s', text(pg, 'ruleset-version') == 'v1.3' and text(pg, 'timer').endswith('/ 0:30'), text(pg, 'timer'))

        # ---- 3A.1: worker crashes after receiving a request → inline fallback, match continues
        pg.get_by_test_id('ai-runner').select_option('WORKER_CRASH')
        pg.wait_for_timeout(500)
        pg.get_by_test_id('ruleset').select_option('v1.4-playtest')
        pg.get_by_test_id('mode').select_option('PLAYER_VS_AI')
        pg.get_by_test_id('time-none').click()
        pg.get_by_test_id('start').click()
        wait_phase(pg, 'DEPLOYMENT')
        pg.get_by_test_id('preset-BALANCED').click()
        pg.get_by_test_id('lock').click()
        wait_phase(pg, 'BATTLE', timeout=15_000)  # the AI (fallback) deployed + locked
        wait_human_turn(pg)
        pg.get_by_test_id('end-turn').click()
        wait_human_turn(pg, timeout=30_000)  # the AI played its turn after the crash
        d = re.sub(r'\s+', ' ', text(pg, 'diagnostics'))
        check('worker crash after receipt: AI keeps playing through the inline fallback (不限時 not stuck)',
              text(pg, 'awaiting').startswith('玩家') and '"rejectedAiActions": 0' in d, text(pg, 'turn'))
        check('crashed worker terminated (no live worker)', len(pg.workers) == 0, f'{len(pg.workers)} workers')
        pg.get_by_test_id('ai-runner').select_option('WORKER')
        pg.wait_for_timeout(500)
        pg.get_by_test_id('mode').select_option('HOT_SEAT')
        pg.get_by_test_id('start').click()
        wait_phase(pg, 'DEPLOYMENT')

        diag = text(pg, 'diagnostics')
        check('dev diagnostics: state validates', '"validationIssues": []' in re.sub(r'\s+', ' ', diag).replace('[ ]', '[]'))
        check('no page / console errors', not errors, '; '.join(errors[:3]))
        b.close()
    print('\nALL PASS' if not FAILS else f'\n{len(FAILS)} FAILED: {FAILS}')
    sys.exit(1 if FAILS else 0)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='http://localhost:3000')
    main(ap.parse_args().base)
