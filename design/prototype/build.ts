/**
 * Builds the single-file prototype: design/prototype/dist/paper-tactics-prototype.html
 *   npx tsx design/prototype/build.ts
 *
 * 1. Checks the prototype's card copy against the real v1.3 ruleset (count, AP).
 * 2. Subsets Noto Serif CJK TC Bold (SIL OFL 1.1) to the CJK characters the UI uses
 *    (needs python3 + fonttools + brotli; otherwise reuses assets/serif-subset.woff2).
 * 3. Bundles src/main.ts (with the real engine from src/game) with esbuild and inlines everything.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { V1_3 } from '../../src/game';
import { CARDS, CARD_ORDER } from './src/text';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, 'src');
const out = join(here, 'dist');
const assets = join(here, 'assets');
mkdirSync(out, { recursive: true });
mkdirSync(assets, { recursive: true });

// ---- 1. copy check (prototype text must not drift from the ruleset)
const issues: string[] = [];
for (const id of CARD_ORDER) {
  const r = V1_3.cards[id];
  if (CARDS[id].count !== r.count)
    issues.push(`${id}: count ${CARDS[id].count} ≠ ruleset ${r.count}`);
  if (CARDS[id].ap !== r.actionPoints)
    issues.push(`${id}: AP ${CARDS[id].ap} ≠ ruleset ${r.actionPoints}`);
}
if (CARD_ORDER.length !== Object.keys(V1_3.cards).length) issues.push('card list incomplete');
if (issues.length > 0) throw new Error(`card copy differs from v1.3:\n${issues.join('\n')}`);

// ---- 2. serif subset
const fontPath = join(assets, 'serif-subset.woff2');
const text = readdirSync(src)
  .map((f) => readFileSync(join(src, f), 'utf8'))
  .join('');
const chars = [...new Set([...text].filter((c) => /[　-鿿＀-￯]/u.test(c)))].sort().join('');
const ttc = '/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc';
try {
  if (existsSync(ttc)) {
    writeFileSync(
      '/tmp/pt-chars.txt',
      `${chars}0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz×→←·・/–—()（）`,
    );
    execFileSync('python3', [
      '-m',
      'fontTools.subset',
      ttc,
      '--font-number=3',
      '--text-file=/tmp/pt-chars.txt',
      '--flavor=woff2',
      `--output-file=${fontPath}`,
      '--layout-features=*',
      '--no-hinting',
    ]);
  }
} catch (e) {
  console.warn('font subset skipped:', (e as Error).message);
}
const font = existsSync(fontPath) ? readFileSync(fontPath).toString('base64') : '';

// ---- 3. bundle
const r = await build({
  entryPoints: [join(src, 'main.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
  legalComments: 'none',
});
const js = r.outputFiles[0]?.text ?? '';
const css = readFileSync(join(src, 'styles.css'), 'utf8');
const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f4efe4">
<title>紙上談兵 Paper Tactics — Phase 2 互動原型</title>
<meta name="claude:search" content="紙上談兵（Paper Tactics）的可操作 UI 原型：7×7 回合制戰棋加卡牌策略遊戲。可以秘密佈陣、與 AI 對戰、本機雙人輪流操作，並瀏覽設計系統與各種對局情境。水墨紙張風格，靛藍圓形棋子對朱紅方形印章。">
<style>
${font !== '' ? `@font-face{font-family:'PT Serif Display';font-weight:700;font-display:swap;src:url(data:font/woff2;base64,${font}) format('woff2')}` : ''}
${css}
</style>
</head>
<body>
<div id="app"></div>
<noscript>這個原型需要 JavaScript。</noscript>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>
`;
writeFileSync(join(out, 'paper-tactics-prototype.html'), html);
console.log(
  `built ${join(out, 'paper-tactics-prototype.html')} — ${(html.length / 1024).toFixed(0)} KB (js ${(js.length / 1024).toFixed(0)} KB, font ${(font.length / 1024).toFixed(0)} KB base64, ${chars.length} CJK glyphs)`,
);
