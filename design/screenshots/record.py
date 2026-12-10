"""Record animation videos of the prototype (Playwright video → ffmpeg MP4 / GIF).

    python3 design/screenshots/record.py [--out DIR]

Outputs: showcase-all.mp4 (desktop, every demo in order at 1x), mobile-battle.mp4,
and one GIF per key demo (cropped to its tile).
"""
import argparse, asyncio, os, pathlib, shutil, subprocess, tempfile
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PROTO = (HERE.parent / 'prototype' / 'dist' / 'paper-tactics-prototype.html').as_uri()
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
GIFS = ['cav-2', 'cav-zoc1', 'cav-2-attack', 'atk-king', 'atk-inf', 'atk-archer', 'atk-cav', 'c-assault', 'c-heavy', 'c-pincer', 'c-mobilize', 'c-march',
        'c-gallop', 'c-reposition', 'c-volley', 'c-charge', 'c-fortify', 'shield-full', 'death', 'conversion', 'discard',
        'turn', 'lock', 'reveal', 'lk-trigger', 'lk-final', 'f-king', 'f-base', 'f-pincer-cut', 'f-lk', 'f-draw', 'r-win']


def ff(*args):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', *args], check=True)


async def video(p, w, h, scale, fn, tmp):
    b = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale,
                              record_video_dir=tmp, record_video_size={'width': w, 'height': h})
    pg = await ctx.new_page()
    t0 = await fn(pg)
    path = await pg.video.path()
    await ctx.close()
    await b.close()
    return path, t0


async def run(out: pathlib.Path):
    out.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.mkdtemp()
    async with async_playwright() as p:
        # 1. whole showcase, desktop, normal speed
        async def all_demos(pg):
            await pg.goto(PROTO + '#/animations')
            await pg.evaluate("localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:1}))")
            await pg.reload(); await pg.wait_for_timeout(600)
            await pg.click('[data-act="demo-all"]')
            await pg.wait_for_function("!document.querySelector('.sc-tile.playing')", timeout=5000)
            await pg.wait_for_timeout(400)
            for _ in range(400):
                await pg.wait_for_timeout(500)
                last = await pg.evaluate("document.querySelector('[data-demo=\"r-draw\"]').classList.contains('playing')")
                if last:
                    await pg.wait_for_timeout(2200); break
            return 0
        v, _ = await video(p, 1440, 900, 1, all_demos, tmp)
        ff('-i', v, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-preset', 'veryfast', str(out / 'showcase-all.mp4'))

        # 2. mobile battle: card + attack + end turn + AI turn (normal speed)
        async def mobile(pg):
            await pg.goto(PROTO + '#/s/midgame')
            await pg.evaluate("localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:1, timerPaused:true}))")
            await pg.reload(); await pg.wait_for_timeout(800)
            async def idle():
                await pg.wait_for_function("!document.querySelector('.anim-chip')", timeout=60000); await pg.wait_for_timeout(300)
            # ARROW_VOLLEY: card → mode → archer, target, archer, target → submit
            await pg.locator('.card[data-card]').nth(3).click(); await pg.wait_for_timeout(500)
            await pg.click('[data-act="use"][data-use="EXCLUSIVE"]'); await pg.wait_for_timeout(400)
            for x, y in [(1, 1), (1, 4), (5, 1), (4, 3)]:
                await pg.click(f'.cell[data-x="{x}"][data-y="{y}"]'); await pg.wait_for_timeout(450)
            await pg.locator('[data-act="decl-submit"]:visible').click(); await idle()
            await pg.click('.cell[data-x="6"][data-y="3"]'); await pg.wait_for_timeout(400)
            await pg.click('.cell[data-x="6"][data-y="4"]'); await pg.wait_for_timeout(500)
            await pg.locator('[data-act="attack-confirm"]:visible').click(); await idle()
            await pg.click('[data-act="end"]')
            await pg.wait_for_timeout(1500)
            await pg.wait_for_function("document.querySelector('[data-act=\"end\"]:not([disabled])') || document.querySelector('.result')", timeout=120000)
            await pg.wait_for_timeout(1500)
            return 0
        v, _ = await video(p, 390, 844, 1, mobile, tmp)
        ff('-i', v, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-preset', 'veryfast', str(out / 'mobile-battle.mp4'))

        # 3. per-demo GIFs, cropped to the tile
        for d in GIFS:
            box = {}
            async def one(pg, d=d, box=box):
                await pg.goto(PROTO + '#/animations')
                await pg.evaluate("localStorage.setItem('pt-proto-settings-v2', JSON.stringify({speed:1}))")
                await pg.reload(); await pg.wait_for_timeout(500)
                tile = pg.locator(f'[data-demo="{d}"]')
                await tile.scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
                bb = await tile.bounding_box()
                box.update(bb)
                t0 = await pg.evaluate('performance.now()')
                await tile.locator('[data-act="demo-play"]').click()
                await pg.wait_for_timeout(300)
                await pg.wait_for_function(f"!document.querySelector('[data-demo=\"{d}\"]').classList.contains('playing')", timeout=20000)
                await pg.wait_for_timeout(500)
                return t0
            v, _ = await video(p, 1440, 1000, 1, one, tmp)
            x, y, w, h = (int(box['x']) & ~1, int(box['y']) & ~1, int(box['width']) & ~1, int(min(box['height'], 1000 - box['y'])) & ~1)
            # skip page load (~1.6 s)
            ff('-ss', '1.5', '-i', v, '-vf', f'crop={w}:{h}:{x}:{y},fps=20,scale=360:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none', str(out / f'anim-{d}.gif'))
            print('gif', d)
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=str(HERE / 'video'))
    asyncio.run(run(pathlib.Path(ap.parse_args().out)))
