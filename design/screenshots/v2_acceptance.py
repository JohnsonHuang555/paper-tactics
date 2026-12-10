"""V2 / V2.1 acceptance (Gameplay UX Refinement V2 §9 + V2.1 F01–F05) — drives the built prototype with real clicks.

python3 design/screenshots/v2_acceptance.py   (needs Playwright + /usr/bin/google-chrome)
Prints PASS/FAIL per item and exits non-zero on failure.
"""
import asyncio
import sys
from pathlib import Path

from playwright.async_api import async_playwright

URL = (Path(__file__).resolve().parents[1] / 'prototype/dist/paper-tactics-prototype.html').as_uri()
FAILS = []


def check(name, ok, detail=''):
    print(('PASS' if ok else 'FAIL'), name, f'({detail})' if detail else '')
    if not ok:
        FAILS.append(name)


async def idle(pg):
    await pg.wait_for_function(
        "!document.querySelector('.anim-chip') && !document.querySelector('.ai-dot.thinking')",
        timeout=60000,
    )
    await pg.wait_for_timeout(60)


async def ap(pg):
    return int(await pg.locator('[data-hud="ap"] .ap-num').first.inner_text())


async def hand_n(pg):
    return await pg.locator('.hand-list > li').count()


async def cell(pg, x, y):
    return pg.locator(f'.board .cell[data-x="{x}"][data-y="{y}"]')


async def open_s(pg, sid, speed=2):
    await pg.goto(URL + '#/')
    await pg.evaluate(
        "s=>localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:s}))", speed
    )
    await pg.goto(URL + f'#/s/{sid}')
    await pg.reload()
    await pg.wait_for_timeout(250)


async def desktop(b):
    pg = await (await b.new_context(viewport={'width': 1440, 'height': 900})).new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))

    # 1. basic move = two board clicks (select, destination); cavalry 2 cells
    await open_s(pg, 'card-flow')
    a0 = await ap(pg)
    await (await cell(pg, 6, 3)).click()
    n_moves = await pg.locator('.cell.is-move').count()
    await (await cell(pg, 6, 1)).click()  # cavalry 2 cells back (v1.4-playtest)
    await idle(pg)
    moved = await (await cell(pg, 6, 1)).locator('.piece.own').count()
    check('基本移動兩次點擊完成（騎兵 2 格）', moved == 1 and await ap(pg) == a0 - 1, f'可移動格 {n_moves}')

    # 2. basic attack: no confirm, damage tag visible before click
    await open_s(pg, 'card-flow')
    a0 = await ap(pg)
    await (await cell(pg, 6, 3)).click()  # cavalry; archer A1 at (6,4)
    tag = await (await cell(pg, 6, 4)).locator('.m-dmg').inner_text()
    await (await cell(pg, 6, 4)).hover()
    await pg.wait_for_timeout(250)
    aim_op = await (await cell(pg, 6, 4)).locator('.m-aim').evaluate('e=>getComputedStyle(e).opacity')
    await (await cell(pg, 6, 4)).click()
    confirm = await pg.locator('[data-act="attack-confirm"]:visible').count()
    await idle(pg)
    check('基本攻擊無額外確認', confirm == 0 and await ap(pg) == a0 - 1, f'傷害預覽「{tag}」')
    check('攻擊方向線（hover 顯示）', float(aim_op) > 0.5, f'opacity {aim_op}')

    # 3. single-effect card: card → attacker → target = submitted, no mode step
    await open_s(pg, 'card-flow')
    h0, a0 = await hand_n(pg), await ap(pg)
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.click()
    mode_ui = await pg.locator('.mode-opt:visible').count()
    hl = await pg.locator('.cell.is-next').count()
    await pg.locator('.cell.is-next').first.click()
    tgt = pg.locator('.cell.is-attack').first
    await tgt.click()
    await idle(pg)
    check('單一效果卡：直接選目標、最後一下即出牌', mode_ui == 0 and await hand_n(pg) == h0 - 1 and await ap(pg) < a0, f'棋盤標示可用棋子 {hl}')

    # 4. FORTIFY on infantry → two different effects → small in-place chooser
    await open_s(pg, 'card-flow')
    h0 = await hand_n(pg)
    await pg.locator('.hand [data-act="card"]', has_text='堅守陣地').first.click()
    await (await cell(pg, 2, 2)).click()  # own infantry
    pop = await pg.locator('.decl.popover .mode-opt').count()
    still = await hand_n(pg)
    await pg.locator('.decl.popover [data-act="decl-back"]').click()
    back_ok = await pg.locator('.decl.popover').count() == 0 and await hand_n(pg) == h0
    await (await cell(pg, 2, 2)).click()
    await pg.locator('.decl.popover .mode-opt').first.click()
    await idle(pg)
    check('多效果卡：效果不同時顯示小選單、不自動選', pop == 2 and still == h0 and await hand_n(pg) == h0 - 1)
    check('多效果卡可「上一步」返回', back_ok)

    # 5. FORTIFY on an archer → only the generic effect fits → submitted without a menu
    await open_s(pg, 'card-flow')
    h0 = await hand_n(pg)
    await pg.locator('.hand [data-act="card"]', has_text='堅守陣地').first.click()
    await (await cell(pg, 1, 1)).click()  # own archer
    await idle(pg)
    check('只有一種效果符合時直接出牌', await hand_n(pg) == h0 - 1 and await pg.locator('.decl.popover').count() == 0)

    # 6. Esc / empty click cancel; nothing consumed
    await open_s(pg, 'card-flow')
    h0, a0 = await hand_n(pg), await ap(pg)
    await pg.locator('.hand [data-act="card"]', has_text='夾擊').first.click()
    await pg.locator('.cell.is-next').first.click()
    await pg.keyboard.press('Escape')
    esc_ok = await pg.locator('.decl.tray').count() == 0
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.click()
    await (await cell(pg, 0, 3)).click()  # empty cell, no picks yet
    empty_ok = await pg.locator('.decl.tray').count() == 0
    check('Esc／點空白取消，不消耗 AP 與卡牌', esc_ok and empty_ok and await hand_n(pg) == h0 and await ap(pg) == a0)

    # 7. MARCH optional second unit → 「完成出牌」
    await open_s(pg, 'card-flow')
    h0 = await hand_n(pg)
    await pg.locator('.hand [data-act="card"]', has_text='行軍').first.click()
    await (await cell(pg, 2, 2)).click()  # first infantry
    await pg.locator('.cell.is-move').first.click()
    fin = pg.locator('[data-act="decl-finish"]:visible')
    has_fin = await fin.count()
    if has_fin:
        await fin.first.click()
        await idle(pg)
    if await pg.locator('.decl.popover .mode-opt').count():
        await pg.locator('.decl.popover .mode-opt').first.click()
        await idle(pg)
    check('多單位卡：「完成出牌」可提早結束', has_fin > 0 and await hand_n(pg) == h0 - 1)

    # 8. drag a card onto the board (desktop)
    await open_s(pg, 'card-flow')
    src = pg.locator('.hand [data-act="card"]', has_text='破軍').first
    sb = await src.bounding_box()
    tb = await (await cell(pg, 6, 3)).bounding_box()  # cavalry as attacker
    await pg.mouse.move(sb['x'] + sb['width'] / 2, sb['y'] + sb['height'] / 2)
    await pg.mouse.down()
    for i in range(1, 11):
        await pg.mouse.move(
            sb['x'] + sb['width'] / 2 + (tb['x'] + tb['width'] / 2 - sb['x'] - sb['width'] / 2) * i / 10,
            sb['y'] + sb['height'] / 2 + (tb['y'] + tb['height'] / 2 - sb['y'] - sb['height'] / 2) * i / 10,
        )
    await pg.mouse.up()
    await pg.wait_for_timeout(100)
    picked = await (await cell(pg, 6, 3)).locator('.m-pick').count()
    targets = await pg.locator('.cell.is-attack').count()
    check('桌面拖曳卡牌到棋子＝選取', picked == 1 and targets > 0, f'目標 {targets}')

    # 9. conversion at AP 0 via quick button
    await open_s(pg, 'ap-zero')
    h0 = await hand_n(pg)
    conv = pg.locator('[data-act="quick-convert"]:not([disabled])')
    n_conv = await conv.count()
    await conv.first.click()
    await idle(pg)
    used = await pg.locator('[data-act="quick-convert"]:not([disabled])').count()
    check('AP 0 仍可用 0 AP 戰術轉換快捷鈕', n_conv > 0 and await hand_n(pg) == h0 and used == 0)

    # 10. double-click a destination → only one action
    await open_s(pg, 'card-flow')
    a0 = await ap(pg)
    await (await cell(pg, 2, 2)).click()
    await (await cell(pg, 2, 3)).dblclick()
    await idle(pg)
    check('連點不會重複送出', await ap(pg) == a0 - 1)

    # 11. normal speed animation + skip → consistent state
    await open_s(pg, 'card-flow', speed=1)
    await (await cell(pg, 6, 3)).click()
    await (await cell(pg, 6, 4)).click()
    chip = await pg.locator('.anim-chip').count()
    play_el = await pg.locator('.fx-play').count()
    await pg.locator('[data-act="anim-skip"]').click()
    await idle(pg)
    a_gone = await (await cell(pg, 6, 4)).locator('.piece.enemy').count() == 0
    check('動畫可略過且狀態一致', chip == 1 and a_gone)
    await open_s(pg, 'card-flow', speed=1)
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.click()
    await (await cell(pg, 6, 3)).click()
    await (await cell(pg, 6, 4)).click()
    await pg.wait_for_timeout(120)
    play_el = await pg.locator('.fx-castcard').count()
    await idle(pg)
    check('出牌動畫：小卡從手牌飛出（無全螢幕大卡）', play_el == 1)

    # 12. turn time setting
    await pg.goto(URL + '#/setup/ai')
    await pg.locator('[data-act="pref-time"][data-v="none"]').click()
    await pg.locator('[data-act="start"]').click()
    await pg.wait_for_timeout(200)
    await pg.locator('[data-act="dpreset"]').first.click()
    await pg.locator('[data-act="dlock"]').click()
    await pg.wait_for_timeout(5000)
    await idle(pg)
    await pg.wait_for_selector('.battle')
    inf = await pg.locator('.timer.unlimited').count()
    counting = await pg.locator('[data-timer]').count()
    check('不限時顯示 ∞（非 00:00）', inf > 0 and counting == 0)
    await pg.goto(URL + '#/setup/ai')
    default_on = await pg.locator('[data-act="pref-time"][aria-checked="true"]').inner_text()
    check('回合時間選項 不限時/30/45/60/90', await pg.locator('[data-act="pref-time"]').count() == 5, f'目前 {default_on.strip()}')

    # ---- V2.1
    await open_s(pg, 'card-flow')
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.click()
    prompts = await pg.locator('.decl-q:visible, .hint:visible').all_inner_texts()
    check('V2.1 提示只有一行（不重複）', len(prompts) == 1 and prompts[0].strip() == '選擇攻擊者', ' | '.join(p.strip() for p in prompts))
    lifted = await pg.locator('.hand .card.selected').evaluate('e=>getComputedStyle(e).transform')
    playable = await pg.locator('.hand-list li.playable').count()
    check('V2.1 可用卡有可用狀態、選取時浮起', playable >= 4 and lifted not in ('none', ''), f'可用 {playable}')
    await (await cell(pg, 6, 3)).click()
    chips = await (await cell(pg, 6, 4)).locator('.m-est').inner_text()
    check('V2.1 目標旁顯示預計傷害與相剋', '擊殺' in chips and '剋' in chips, chips.replace('\n', ' '))
    await pg.keyboard.press('Escape')
    await pg.locator('.hand [data-act="card"]', has_text='堅守陣地').first.click()
    await (await cell(pg, 2, 2)).click()
    opts = await pg.locator('.decl.popover .mode-big').all_inner_texts()
    check('V2.1 堅守陣地選單清楚標示護盾 +2 / +1', any('+2' in o for o in opts) and any('+1' in o for o in opts), ' / '.join(opts))
    await pg.keyboard.press('Escape')
    # cast animation timing (normal speed): card-flow 破軍 cavalry → archer
    await open_s(pg, 'card-flow', speed=1)
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.click()
    await (await cell(pg, 6, 3)).click()
    t0 = await pg.evaluate('performance.now()')
    await (await cell(pg, 6, 4)).click()
    await pg.wait_for_selector('.fx-castcard', timeout=2000)
    saw = True
    await idle(pg)
    t1 = await pg.evaluate('performance.now()')
    check('V2.1 出牌動畫：卡牌由手牌飛向目標＋印記（非全螢幕）', saw and await pg.locator('.fx-cast-full, .card-reveal').count() == 0, f'破軍整段 {int(t1 - t0 - 60)}ms（正常速度，含攻擊與傷害）')

    check('桌面無 JS 錯誤', not errs, '; '.join(errs[:2]))


async def mobile(b):
    ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    pg = await ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await open_s(pg, 'card-flow')
    await pg.locator('.hand [data-act="card"]', has_text='堅守陣地').first.tap()
    await (await cell(pg, 4, 2)).tap()
    pop = await pg.locator('.mode-opt:visible').count()
    await pg.locator('[data-act="cancel"]:visible').first.tap()
    check('手機：效果選單與取消（不依賴 hover）', pop == 2 and await pg.locator('.decl.popover').count() == 0)
    h0 = await hand_n(pg)
    await pg.locator('.hand [data-act="card"]', has_text='破軍').first.tap()
    bar = await pg.locator('.action-bar.ctx [data-act="cancel"]:visible').count()
    await pg.locator('.cell.is-next').first.tap()
    await pg.locator('.cell.is-attack').first.tap()
    await idle(pg)
    check('手機：點卡→點棋子→點目標完成出牌', await hand_n(pg) == h0 - 1 and bar == 1)
    await (await cell(pg, 2, 2)).tap()
    a0 = await ap(pg)
    await pg.locator('.cell.is-move').first.tap()
    await idle(pg)
    check('手機：基本移動兩次點擊', await ap(pg) == a0 - 1)
    check('手機無 JS 錯誤', not errs, '; '.join(errs[:2]))
    # V2.1 F04: board and hand do not move when a card is selected (390 / 360)
    for w in (390, 360):
        c2 = await b.new_context(viewport={'width': w, 'height': 780}, has_touch=True, is_mobile=True)
        p2 = await c2.new_page()
        await open_s(p2, 'card-flow')
        b0 = await p2.locator('.board').bounding_box()
        h0b = await p2.locator('.hand').bounding_box()
        await p2.locator('.hand [data-act="card"]', has_text='堅守陣地').first.tap()
        b1 = await p2.locator('.board').bounding_box()
        h1b = await p2.locator('.hand').bounding_box()
        await p2.locator('.board .cell[data-x="2"][data-y="2"]').tap()
        b2 = await p2.locator('.board').bounding_box()
        pop = await p2.locator('.m-pop').bounding_box()
        covers_board = pop is not None and pop['y'] < b2['y'] + b2['height']
        same = abs(b0['y'] - b1['y']) < 1 and abs(b0['y'] - b2['y']) < 1 and abs(h0b['height'] - h1b['height']) < 1
        check(f'V2.1 手機 {w}px：選卡時棋盤與手牌不位移、選單不遮棋盤', same and not covers_board, f"board y {b0['y']:.0f}/{b1['y']:.0f}/{b2['y']:.0f}")
        await c2.close()


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        await desktop(b)
        await mobile(b)
        await b.close()
    print('\nALL PASS' if not FAILS else f'\n{len(FAILS)} FAILED: {FAILS}')
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
