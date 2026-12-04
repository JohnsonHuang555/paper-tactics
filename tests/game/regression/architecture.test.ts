import { describe, expect, it } from 'vitest';

/** Static import graph of src/game (relative imports only). */
const sources = import.meta.glob('../../../src/game/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const ROOT = '../../../src/game/';

function normalize(from: string, spec: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const path = parts.join('/');
  return path.endsWith('.ts') ? path : `${path}.ts`;
}

const graph = new Map<string, string[]>();
for (const [file, text] of Object.entries(sources)) {
  const deps: string[] = [];
  for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
    const target = normalize(file, m[1] ?? '');
    deps.push(target in sources ? target : target.replace(/\.ts$/, '/index.ts'));
  }
  graph.set(file, deps);
}
const layerOf = (f: string) => f.slice(ROOT.length).split('/')[0] ?? '';

describe('module architecture', () => {
  it('has no circular imports', () => {
    const state = new Map<string, 'visiting' | 'done'>();
    const cycles: string[] = [];
    const visit = (f: string, stack: string[]) => {
      if (state.get(f) === 'done') return;
      if (state.get(f) === 'visiting') {
        cycles.push([...stack.slice(stack.indexOf(f)), f].join(' → '));
        return;
      }
      state.set(f, 'visiting');
      for (const d of graph.get(f) ?? []) visit(d, [...stack, f]);
      state.set(f, 'done');
    };
    for (const f of graph.keys()) visit(f, []);
    expect(cycles).toEqual([]);
  });

  it('lower layers never import the engine layer or test fixtures', () => {
    const lower = new Set([
      'domain',
      'config',
      'board',
      'movement',
      'combat',
      'random',
      'deployment',
    ]);
    for (const [file, deps] of graph) {
      if (!lower.has(layerOf(file))) continue;
      for (const d of deps) {
        expect(
          ['engine', 'cards', 'turn', 'view', 'match', 'replay', 'ai', 'testing'],
          `${file} → ${d}`,
        ).not.toContain(layerOf(d));
      }
    }
  });

  it('random depends on nothing but itself (no game state, no platform)', () => {
    for (const [file, deps] of graph) {
      if (layerOf(file) !== 'random') continue;
      for (const d of deps) expect(layerOf(d), `${file} → ${d}`).toBe('random');
    }
  });

  it('view (event projection) depends only on domain / config types', () => {
    for (const [file, deps] of graph) {
      if (layerOf(file) !== 'view') continue;
      for (const d of deps)
        expect(['domain', 'config', 'view'], `${file} → ${d}`).toContain(layerOf(d));
    }
  });

  it('cards / turn never import the public drivers (apply / validate / resolve)', () => {
    const drivers = ['engine/apply-action.ts', 'engine/validate-action.ts', 'engine/resolve.ts'];
    for (const [file, deps] of graph) {
      if (!['cards', 'turn'].includes(layerOf(file))) continue;
      for (const d of deps) {
        expect(
          drivers.some((x) => d.endsWith(x)),
          `${file} → ${d}`,
        ).toBe(false);
      }
    }
  });

  it('Phase 1C layering: match never imports replay / ai; replay never imports ai', () => {
    for (const [file, deps] of graph) {
      const layer = layerOf(file);
      for (const d of deps) {
        if (layer === 'match') expect(['replay', 'ai'], `${file} → ${d}`).not.toContain(layerOf(d));
        if (layer === 'replay') expect(layerOf(d), `${file} → ${d}`).not.toBe('ai');
      }
    }
  });

  it('the public index never imports test fixtures', () => {
    for (const d of graph.get(`${ROOT}index.ts`) ?? []) expect(layerOf(d)).not.toBe('testing');
  });
});
