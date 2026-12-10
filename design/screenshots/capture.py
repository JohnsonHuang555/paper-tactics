"""Capture review PNGs of the Phase 2 prototype with headless Chrome (Playwright).

    python3 design/screenshots/capture.py [--only name1,name2] [--out DIR]

Each shot: a route (hash), a viewport, and optional steps:
  'click:<css>'   click the first element matching <css>
  'wait:<ms>'     wait
  'eval:<js>'     run JavaScript in the page
"""
import argparse, asyncio, os, pathlib
from PIL import Image
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PROTO = (HERE.parent / 'prototype' / 'dist' / 'paper-tactics-prototype.html').as_uri()
D = (1440, 900)
D2 = (1280, 720)
M = (390, 844)
M2 = (360, 780)

START_AI = ['click:[data-act="start"]', 'wait:400']
DEPLOY_SOME = START_AI + [
    'click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:200',
    'click:[data-act="dcell"][data-x="6"][data-y="1"]', 'wait:150',
]

SHOTS = [
    # name, route, viewport, steps
    ('home', '/', D, []),
    ('setup-ai', '/setup/ai', D, []),
    ('setup-hotseat', '/setup/hotseat', D, []),
    ('deployment-empty', '/setup/ai', D, START_AI + ['click:[data-act="dpick"][data-type="KING"]', 'wait:150']),
    ('deployment', '/setup/ai', D, DEPLOY_SOME),
    ('deployment-waiting', '/setup/ai', D, START_AI + ['click:[data-act="dpreset"][data-id="DEFENSIVE"]', 'wait:150', 'click:[data-act="dlock"]', 'wait:300']),
    ('reveal', '/setup/ai', D, START_AI + ['click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:100', 'click:[data-act="dlock"]', 'wait:2700']),
    ('battle', '/s/midgame', D, []),
    ('battle-1280', '/s/midgame', D2, []),
    ('select-king', '/s/select-king', D, []),
    ('select-infantry', '/s/select-infantry', D, []),
    ('select-archer', '/s/select-archer', D, []),
    ('select-cavalry', '/s/select-cavalry', D, []),
    ('acted', '/s/acted', D, []),
    ('ap-zero', '/s/ap-zero', D, []),
    ('win-attack', '/s/win-attack', D, []),
    ('win-base', '/s/win-base', D, []),
    ('card-detail', '/s/card-hand', D, []),
    ('card-selection', '/s/card-mode', D, []),
    ('card-mode-blocked', '/s/card-mode-blocked', D, []),
    ('pincer', '/s/pincer', D, []),
    ('march', '/s/march', D, []),
    ('reposition', '/s/reposition', D, []),
    ('gallop', '/s/gallop', D, []),
    ('volley', '/s/volley', D, []),
    ('volley-preview', '/s/volley-preview', D, []),
    ('charge', '/s/charge', D, []),
    ('charge-base', '/s/charge-base', D, []),
    ('conversion', '/s/conversion', D, []),
    ('conversion-done', '/s/conversion', D, ['click:[data-act="convert"]', 'wait:300']),
    ('discard', '/s/discard', D, []),
    ('lone-king', '/s/lk-5', D, []),
    ('lone-king-self-enter', '/s/lk-self-enter', D, []),
    ('lone-king-enemy-enter', '/s/lk-enemy-enter', D, []),
    ('lone-king-final', '/s/lk-1', D, []),
    ('lone-king-both', '/s/lk-both', D, []),
    ('lone-king-discard', '/s/lk-discard', D, []),
    ('lone-king-turn-limit', '/s/lk-turnlimit', D, []),
    ('lone-king-exempt', '/s/lk-exempt', D, []),
    ('ai-turn', '/s/ai-turn', D, ['wait:1300']),
    ('hotseat-mask', '/setup/hotseat', D, ['click:[data-act="start"]', 'wait:300', 'click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:100', 'click:[data-act="dlock"]', 'wait:300']),
    ('hotseat-p2-deploy', '/setup/hotseat', D, ['click:[data-act="start"]', 'wait:300', 'click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:100', 'click:[data-act="dlock"]', 'wait:300', 'click:[data-act="unmask"]', 'wait:200']),
    ('result-win-king', '/s/r-king', D, []),
    ('result-win-base', '/s/r-base', D, []),
    ('result-lk-counter', '/s/r-lk-win', D, []),
    ('result-lk-timeout', '/s/r-lk-timeout', D, []),
    ('result-surrender', '/s/r-surrender', D, []),
    ('result-afk', '/s/r-afk', D, []),
    ('result-draw-noprogress', '/s/r-noprogress', D, []),
    ('result-draw-turnlimit', '/s/r-turnlimit', D, []),
    ('surrender-dialog', '/s/midgame', D, ['click:[data-act="surrender"]', 'wait:150']),
    ('rules', '/rules', D, []),
    ('settings', '/rules/settings', D, []),
    ('design-system', '/design-system', D, []),
    ('screen-flow', '/flow', D, []),
    ('review-index', '/review', D, []),
    ('dev-sandbox', '/dev', D, []),
    ('animation-showcase', '/animations', D, []),
    ('anim-card-cast', '/s/volley-preview', D, ['eval:localStorage.setItem("pt-proto-settings", JSON.stringify({speed:1, timerPaused:true}))', 'click:[data-act="decl-finish"]', 'wait:380']),
    ('anim-arrow-impact', '/s/volley-preview', D, ['click:[data-act="decl-finish"]', 'wait:700']),
    ('anim-showcase-lone-king', '/animations', D, ['eval:document.querySelector(\'[data-demo="lk-trigger"]\').scrollIntoView({block:"center"})', 'wait:200', 'click:[data-demo="lk-trigger"] [data-act="demo-play"]', 'wait:900']),
    ('anim-showcase-finale', '/animations', D, ['eval:document.querySelector(\'[data-demo="f-king"]\').scrollIntoView({block:"center"})', 'wait:200', 'click:[data-demo="f-king"] [data-act="demo-play"]', 'wait:900']),
    # ---- V2 gameplay UX refinement
    ('v2-setup-timer', '/setup/ai', D, ['click:[data-act="pref-time"][data-v="none"]', 'wait:100']),
    ('v2-cavalry-2', '/s/cav-2', D, []),
    ('v2-cavalry-zoc-first', '/s/cav-zoc1', D, []),
    ('v2-card-pick', '/s/card-flow', D, ['click:.hand [data-act="card"]:has-text("破軍")', 'wait:150']),
    ('v2-card-target', '/s/card-flow', D, ['click:.hand [data-act="card"]:has-text("破軍")', 'wait:100', 'click:.cell[data-x="6"][data-y="3"]', 'wait:100', 'hover:.cell[data-x="6"][data-y="4"]', 'wait:250']),
    ('v2-basic-attack-preview', '/s/card-flow', D, ['click:.cell[data-x="6"][data-y="3"]', 'wait:100', 'hover:.cell[data-x="6"][data-y="4"]', 'wait:250']),
    ('v2-mode-popover', '/s/card-flow', D, ['click:.hand [data-act="card"]:has-text("堅守陣地")', 'wait:100', 'click:.cell[data-x="2"][data-y="2"]', 'wait:150']),
    ('v2-march-finish', '/s/card-flow', D, ['click:.hand [data-act="card"]:has-text("行軍")', 'wait:100', 'click:.cell[data-x="2"][data-y="2"]', 'wait:100', 'click:.cell.is-move >> nth=0', 'wait:150']),
    ('v2-hover-card', '/s/card-flow', D, ['hover:.hand [data-act="card"]:has-text("萬箭齊發")', 'wait:250']),
    ('v2-quick-convert-ap0', '/s/ap-zero', D, []),
    ('v2-unlimited', '/s/timer-unlimited', D, []),
    ('v2-card-fly', '/s/card-flow', D, ['eval:localStorage.setItem("pt-proto-settings-v2", JSON.stringify({speed:1}))', 'click:.hand [data-act="card"]:has-text("破軍")', 'click:.cell[data-x="6"][data-y="3"]', 'click:.cell[data-x="6"][data-y="4"]', 'wait:260']),
    # ---- mobile
    ('home', '/', M, []),
    ('setup-ai', '/setup/ai', M, []),
    ('deployment', '/setup/ai', M, DEPLOY_SOME),
    ('reveal', '/setup/ai', M, START_AI + ['click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:100', 'click:[data-act="dlock"]', 'wait:2700']),
    ('battle', '/s/midgame', M, []),
    ('battle-360', '/s/midgame', M2, []),
    ('select-archer', '/s/select-archer', M, []),
    ('unit-sheet', '/s/select-cavalry', M, ['click:[data-act="cancel"]', 'wait:100', 'click:[data-act="cell"][data-x="6"][data-y="3"]', 'wait:100', 'click:[data-act="sheet"][data-s="unit"]', 'wait:200']),
    ('card-selection', '/s/card-mode', M, []),
    ('card-detail', '/s/card-hand', M, []),
    ('volley', '/s/volley', M, []),
    ('charge-base', '/s/charge-base', M, []),
    ('conversion', '/s/conversion', M, []),
    ('discard', '/s/discard', M, []),
    ('lone-king', '/s/lk-5', M, []),
    ('lone-king-final', '/s/lk-1', M, []),
    ('lone-king-both', '/s/lk-both', M, []),
    ('ai-turn', '/s/ai-turn', M, ['wait:1300']),
    ('hotseat-mask', '/setup/hotseat', M, ['click:[data-act="start"]', 'wait:300', 'click:[data-act="dpreset"][data-id="BALANCED"]', 'wait:100', 'click:[data-act="dlock"]', 'wait:300']),
    ('log-sheet', '/s/midgame', M, ['click:[data-act="sheet"][data-s="log"]', 'wait:150']),
    ('result', '/s/r-lk-timeout', M, []),
    ('result-win', '/s/r-king', M, []),
    ('rules', '/rules', M, []),
    ('design-system', '/design-system', M, []),
    ('animation-showcase', '/animations', M, []),
    ('v2-cavalry-2', '/s/cav-2', M, []),
    ('v2-card-pick', '/s/card-flow', M, ['click:.hand [data-act="card"]:has-text("破軍")', 'wait:150']),
    ('v2-card-target', '/s/card-flow', M, ['click:.hand [data-act="card"]:has-text("破軍")', 'wait:100', 'click:.cell[data-x="6"][data-y="3"]', 'wait:150']),
    ('v2-mode-popover', '/s/card-flow', M, ['click:.hand [data-act="card"]:has-text("堅守陣地")', 'wait:100', 'click:.cell[data-x="2"][data-y="2"]', 'wait:150']),
    ('v2-unlimited', '/s/timer-unlimited', M, []),
    ('anim-card-cast', '/s/volley-preview', M, ['click:.action-bar [data-act="decl-finish"]', 'wait:380']),
]


async def run(only, out):
    out.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        for name, route, (w, h), steps in SHOTS:
            prefix = 'desktop' if w >= 1000 else 'mobile'
            fname = f'{prefix}-{name}.png'
            if only and fname[:-4] not in only and name not in only:
                continue
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 1000 else 1)
            pg = await ctx.new_page()
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(PROTO + '#' + route)
            await pg.evaluate("localStorage.clear()")
            await pg.wait_for_timeout(500)
            for s in steps:
                k, _, v = s.partition(':')
                if k == 'click':
                    await pg.click(v)
                elif k == 'hover':
                    await pg.hover(v)
                elif k == 'wait':
                    await pg.wait_for_timeout(int(v))
                elif k == 'eval':
                    await pg.evaluate(v)
            await pg.wait_for_timeout(450)
            full = name in ('rules', 'design-system', 'review-index', 'screen-flow', 'settings', 'animation-showcase') or (prefix == 'mobile' and name in ('deployment', 'setup-ai'))
            await pg.screenshot(path=str(out / fname), full_page=full)
            # 256-colour palette: ~3x smaller, visually identical for this flat UI
            Image.open(out / fname).convert('RGB').quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(out / fname, optimize=True)
            print(('ERR ' + '; '.join(errs)) if errs else 'ok ', fname)
            await ctx.close()
        await b.close()


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', default='')
    ap.add_argument('--out', default=str(HERE / 'png'))
    a = ap.parse_args()
    asyncio.run(run(set(x for x in a.only.split(',') if x), pathlib.Path(a.out)))
