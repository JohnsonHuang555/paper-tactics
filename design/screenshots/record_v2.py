"""V2 card-flow videos: real clicks at normal animation speed (desktop + mobile).

    python3 design/screenshots/record_v2.py   → design/screenshots/video/v2-card-flow-{desktop,mobile}.mp4 (+ .gif)
"""
import asyncio, os, pathlib, subprocess, tempfile
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PROTO = (HERE.parent / 'prototype' / 'dist' / 'paper-tactics-prototype.html').as_uri()
OUT = HERE / 'video'


async def idle(pg):
    await pg.wait_for_function("!document.querySelector('.anim-chip')", timeout=30000)
    await pg.wait_for_timeout(500)


async def script(pg, tap):
    act = (lambda loc: loc.tap()) if tap else (lambda loc: loc.click())
    cell = lambda x, y: pg.locator(f'.board .cell[data-x="{x}"][data-y="{y}"]')
    await pg.goto(PROTO + '#/')
    await pg.evaluate("localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:1}))")
    await pg.goto(PROTO + '#/s/card-flow'); await pg.reload(); await pg.wait_for_timeout(900)
    # 1. card → attacker → target (auto submit)
    await act(pg.locator('.hand [data-act="card"]', has_text='破軍').first); await pg.wait_for_timeout(700)
    await act(cell(6, 3)); await pg.wait_for_timeout(700)
    if not tap:
        await cell(6, 4).hover(); await pg.wait_for_timeout(600)
    await act(cell(6, 4)); await idle(pg)
    # 2. fortify on infantry → effect chooser
    await act(pg.locator('.hand [data-act="card"]', has_text='堅守陣地').first); await pg.wait_for_timeout(700)
    await act(cell(2, 2)); await pg.wait_for_timeout(1200)
    await act(pg.locator('.mode-opt').first); await idle(pg)
    # 3. quick conversion (0 AP)
    q = pg.locator('[data-act="quick-convert"]:not([disabled])')
    if await q.count():
        await act(q.first); await idle(pg)
    await pg.wait_for_timeout(800)


async def rec(p, w, h, tap, name, tmp):
    b = await p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
    ctx = await b.new_context(viewport={'width': w, 'height': h}, has_touch=tap, is_mobile=tap,
                              record_video_dir=tmp, record_video_size={'width': w, 'height': h})
    pg = await ctx.new_page()
    await script(pg, tap)
    path = await pg.video.path()
    await ctx.close(); await b.close()
    mp4 = OUT / f'{name}.mp4'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', path, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-preset', 'veryfast', str(mp4)], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(mp4), '-vf', f'fps=12,scale={min(w, 720)}:-1:flags=lanczos', str(OUT / f'{name}.gif')], check=True)
    print('ok', mp4)


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.mkdtemp()
    async with async_playwright() as p:
        await rec(p, 1440, 900, False, 'v2-card-flow-desktop', tmp)
        await rec(p, 390, 844, True, 'v2-card-flow-mobile', tmp)

asyncio.run(main())
