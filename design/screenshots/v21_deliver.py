"""Gameplay UX V2.1 deliverables — ONLY the screens / videos affected by the V2.1 review.

    python3 design/screenshots/v21_deliver.py [--out design/screenshots/v2.1]

Writes <out>/png/*.png and <out>/video/*.mp4 (+ .gif). Nothing older is copied in, so a ZIP of
<out> never mixes in superseded designs. Needs Playwright, /usr/bin/google-chrome and ffmpeg.
"""
import argparse, asyncio, os, pathlib, shutil, subprocess, tempfile
from PIL import Image
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PROTO = (HERE.parent / 'prototype' / 'dist' / 'paper-tactics-prototype.html').as_uri()
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
D, M, M2 = (1440, 900), (390, 844), (360, 780)
CARD = lambda name: f'.hand [data-act="card"]:has-text("{name}")'
CELL = lambda x, y: f'.board .cell[data-x="{x}"][data-y="{y}"]'

# name, route, viewport, steps
SHOTS = [
    ('desktop-setup-timer', '/setup/ai', D, []),
    ('desktop-setup-timer-unlimited', '/setup/ai', D, ['click:[data-act="pref-time"][data-v="none"]']),
    ('desktop-setup-hotseat-timer', '/setup/hotseat', D, []),
    ('mobile-setup-timer', '/setup/ai', M, ['full']),
    ('mobile-setup-timer-unlimited', '/setup/ai', M, ['click:[data-act="pref-time"][data-v="none"]', 'full']),
    ('desktop-unlimited-match', '/s/timer-unlimited', D, []),
    ('mobile-unlimited-match', '/s/timer-unlimited', M, []),
    ('desktop-card-select', '/s/card-flow', D, [f'click:{CARD("破軍")}']),
    ('desktop-card-target', '/s/card-flow', D, [f'click:{CARD("破軍")}', f'click:{CELL(6, 3)}', f'hover:{CELL(6, 4)}']),
    ('desktop-card-hover', '/s/card-flow', D, [f'hover:{CARD("萬箭齊發")}']),
    ('desktop-fortify-mode', '/s/card-flow', D, [f'click:{CARD("堅守陣地")}', f'click:{CELL(2, 2)}']),
    ('mobile-card-select', '/s/card-flow', M, [f'click:{CARD("破軍")}']),
    ('mobile-card-target', '/s/card-flow', M, [f'click:{CARD("破軍")}', f'click:{CELL(6, 3)}']),
    ('mobile-fortify-mode', '/s/card-flow', M, [f'click:{CARD("堅守陣地")}', f'click:{CELL(2, 2)}']),
    ('mobile360-card-target', '/s/card-flow', M2, [f'click:{CARD("破軍")}', f'click:{CELL(6, 3)}']),
    ('mobile360-fortify-mode', '/s/card-flow', M2, [f'click:{CARD("堅守陣地")}', f'click:{CELL(2, 2)}']),
    ('desktop-cavalry-a-open', '/s/cav-a-open', D, []),
    ('desktop-cavalry-b-blocked', '/s/cav-b-blocked', D, []),
    ('desktop-cavalry-c-zoc', '/s/cav-c-zoc', D, []),
    ('mobile-cavalry-a-open', '/s/cav-a-open', M, []),
    ('mobile-cavalry-b-blocked', '/s/cav-b-blocked', M, []),
    ('mobile-cavalry-c-zoc', '/s/cav-c-zoc', M, []),
]


async def settings(pg, speed=1):
    await pg.goto(PROTO + '#/')
    await pg.evaluate("s=>localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:s}))", speed)


async def idle(pg):
    await pg.wait_for_function("!document.querySelector('.anim-chip') && !document.querySelector('.ai-dot.thinking')", timeout=60000)
    await pg.wait_for_timeout(450)


async def shots(p, out):
    b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    for name, route, (w, h), steps in SHOTS:
        mobile = w < 1000
        ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if mobile else 1,
                                  has_touch=mobile, is_mobile=mobile)
        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await settings(pg)
        await pg.goto(PROTO + '#' + route)
        await pg.reload()
        await pg.wait_for_timeout(500)
        full = False
        for s in steps:
            k, _, v = s.partition(':')
            if k == 'click':
                await (pg.tap(v) if mobile else pg.click(v))
            elif k == 'hover':
                await pg.hover(v)
            elif k == 'full':
                full = True
            await pg.wait_for_timeout(200)
        await pg.wait_for_timeout(350)
        f = out / f'{name}.png'
        await pg.screenshot(path=str(f), full_page=full)
        Image.open(f).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)
        print('ERR ' + '; '.join(errs) if errs else 'ok ', f.name)
        await ctx.close()
    await b.close()


def ff(*a):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', *a], check=True)


async def video(p, out, tmp, name, size, fn, gif_w=720):
    w, h = size
    mobile = w < 1000
    b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    ctx = await b.new_context(viewport={'width': w, 'height': h}, has_touch=mobile, is_mobile=mobile,
                              record_video_dir=tmp, record_video_size={'width': w, 'height': h})
    pg = await ctx.new_page()
    await fn(pg)
    path = await pg.video.path()
    await ctx.close()
    await b.close()
    mp4 = out / f'{name}.mp4'
    ff('-i', path, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-preset', 'veryfast', str(mp4))
    ff('-i', str(mp4), '-vf', f'fps=15,scale=\'min({gif_w},iw)\':-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none', str(out / f'{name}.gif'))
    print('ok ', mp4.name)


async def videos(p, out):
    tmp = tempfile.mkdtemp()

    async def open_flow(pg, route='/s/card-flow'):
        await settings(pg)
        await pg.goto(PROTO + '#' + route)
        await pg.reload()
        await pg.wait_for_timeout(900)

    async def click_flow(pg):  # desktop: click flow for 3 cards
        await open_flow(pg)
        await pg.click(CARD('破軍')); await pg.wait_for_timeout(700)
        await pg.click(CELL(6, 3)); await pg.wait_for_timeout(600)
        await pg.hover(CELL(6, 4)); await pg.wait_for_timeout(700)
        await pg.click(CELL(6, 4)); await idle(pg)
        await pg.click(CARD('堅守陣地')); await pg.wait_for_timeout(600)
        await pg.click(CELL(2, 2)); await pg.wait_for_timeout(1300)
        await pg.click('.decl.popover .mode-opt >> nth=0'); await idle(pg)
        await pg.wait_for_timeout(600)

    async def tap_flow(pg):  # mobile: tap only
        await open_flow(pg)
        await pg.tap(CARD('破軍')); await pg.wait_for_timeout(800)
        await pg.tap(CELL(6, 3)); await pg.wait_for_timeout(800)
        await pg.tap(CELL(6, 4)); await idle(pg)
        await pg.tap(CARD('堅守陣地')); await pg.wait_for_timeout(700)
        await pg.tap(CELL(2, 2)); await pg.wait_for_timeout(1300)
        await pg.tap('.m-pop .mode-opt >> nth=0'); await idle(pg)
        await pg.wait_for_timeout(600)

    async def drag(pg):
        await open_flow(pg)
        sb = await pg.locator(CARD('破軍')).first.bounding_box()
        tb = await pg.locator(CELL(6, 3)).bounding_box()
        sx, sy = sb['x'] + sb['width'] / 2, sb['y'] + sb['height'] / 2
        tx, ty = tb['x'] + tb['width'] / 2, tb['y'] + tb['height'] / 2
        await pg.mouse.move(sx, sy); await pg.wait_for_timeout(400)
        await pg.mouse.down()
        for i in range(1, 31):
            await pg.mouse.move(sx + (tx - sx) * i / 30, sy + (ty - sy) * i / 30)
            await pg.wait_for_timeout(25)
        await pg.wait_for_timeout(250)
        await pg.mouse.up(); await pg.wait_for_timeout(700)
        await pg.mouse.move(tx, ty + tb['height']); await pg.wait_for_timeout(700)
        await pg.click(CELL(6, 4)); await idle(pg)
        await pg.wait_for_timeout(500)

    async def cast(card, picks):
        async def fn(pg):
            await open_flow(pg)
            await pg.click(CARD(card)); await pg.wait_for_timeout(500)
            for sel in picks:
                if sel == 'finish':
                    if await pg.locator('[data-act="decl-finish"]:visible').count():
                        await pg.click('[data-act="decl-finish"]:visible')
                    continue
                await pg.click(sel); await pg.wait_for_timeout(450)
            await idle(pg)
            await pg.wait_for_timeout(300)
        return fn

    async def unlimited(pg):
        await settings(pg)
        await pg.goto(PROTO + '#/setup/ai'); await pg.reload(); await pg.wait_for_timeout(800)
        await pg.click('[data-act="pref-time"][data-v="none"]'); await pg.wait_for_timeout(900)
        await pg.click('[data-act="start"]'); await pg.wait_for_timeout(700)
        await pg.click('[data-act="dpreset"][data-id="BALANCED"]'); await pg.wait_for_timeout(500)
        await pg.click('[data-act="dlock"]')
        await pg.wait_for_selector('.battle', timeout=20000)
        await pg.wait_for_selector('[data-act="end"]:not([disabled])', timeout=60000)
        await idle(pg)
        await pg.wait_for_timeout(1200)  # ∞ stays; nothing counts down
        own = pg.locator('.cell:has(.piece.own)')
        for i in range(await own.count()):
            await own.nth(i).click(); await pg.wait_for_timeout(150)
            if await pg.locator('.cell.is-move').count():
                await pg.wait_for_timeout(400)
                await pg.locator('.cell.is-move').first.click(); break
        await idle(pg)
        await pg.wait_for_timeout(2500)
        await pg.click('[data-act="end"]'); await idle(pg)
        await pg.wait_for_timeout(1500)

    async def cavalry(pg):
        await settings(pg)
        for sid, dest in (('cav-a-open', (2, 4)), ('cav-b-blocked', (3, 2)), ('cav-c-zoc', (2, 3))):
            await pg.goto(PROTO + f'#/s/{sid}'); await pg.reload(); await pg.wait_for_timeout(2200)
            await pg.click(CELL(*dest)); await idle(pg)
            await pg.wait_for_timeout(900)

    await video(p, out, tmp, 'desktop-card-flow', D, click_flow)
    await video(p, out, tmp, 'mobile-card-flow', M, tap_flow, gif_w=390)
    await video(p, out, tmp, 'desktop-card-drag', D, drag)
    await video(p, out, tmp, 'anim-assault-cast', D, await cast('破軍', [CELL(6, 3), CELL(6, 4)]))
    await video(p, out, tmp, 'anim-arrow-volley-cast', D, await cast('萬箭齊發', ['.cell.is-next >> nth=0', '.cell.is-attack >> nth=0', 'finish']))
    await video(p, out, tmp, 'desktop-unlimited-match', D, unlimited)
    await video(p, out, tmp, 'desktop-cavalry-abc', D, cavalry)
    shutil.rmtree(tmp, ignore_errors=True)


async def main(out: pathlib.Path):
    (out / 'png').mkdir(parents=True, exist_ok=True)
    (out / 'video').mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        await shots(p, out / 'png')
        await videos(p, out / 'video')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(HERE / 'v2.1'))
    asyncio.run(main(pathlib.Path(ap.parse_args().out)))
