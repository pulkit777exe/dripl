import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(process.cwd(), 'app/globals.css'), 'utf8');

const reducedMotionBlock = (() => {
  const start = css.indexOf('@media (prefers-reduced-motion');
  if (start === -1) throw new Error('globals.css has no prefers-reduced-motion block');
  const end = css.indexOf('\n}', start);
  return css.slice(start, end === -1 ? css.length : end).replace(/\/\*[\s\S]*?\*\//g, '');
})();

function animatedTransitionClasses(): string[] {
  const names = new Set<string>();
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selector = match[1] ?? '';
    const body = match[2] ?? '';
    if (!/\b(transition|animation)(-property)?\s*:/.test(body)) continue;
    if (selector.includes('@')) continue;
    for (const part of selector.split(',')) {
      const compounds = part.trim().split(/\s+/).filter(Boolean);
      const target = compounds[compounds.length - 1] ?? '';
      for (const nameMatch of target.matchAll(/\.(t-[a-z-]+)/g)) {
        const name = nameMatch[1];
        if (name) names.add(name);
      }
    }
  }
  return [...names].sort();
}

function isCovered(name: string): boolean {
  return new RegExp(`\\.${name}\\b`).test(reducedMotionBlock);
}

describe('reduced-motion coverage', () => {
  it('finds the animated transition classes it expects to exist', () => {
    const animated = animatedTransitionClasses();
    expect(animated.length).toBeGreaterThan(3);
    expect(animated).toContain('t-theme');
    expect(animated).toContain('t-icon');
  });

  it('disables every animated t-* class', () => {
    const missing = animatedTransitionClasses().filter(name => !isCovered(name));
    expect(missing).toEqual([]);
  });

  it('disables motion rather than hiding the final state', () => {
    expect(reducedMotionBlock).toContain('transition: none !important');
    expect(reducedMotionBlock).not.toMatch(/display:\s*none/);
    expect(reducedMotionBlock).not.toMatch(/visibility:\s*hidden/);
  });

  it('resets t-* entries with a shorthand, not a bare property', () => {
    const tEntries = [...reducedMotionBlock.matchAll(/\.(t-[a-z-]+)[^{}]*\{([^}]*)\}/g)];
    expect(tEntries.length).toBeGreaterThan(0);

    for (const entry of tEntries) {
      const body = entry[2] ?? '';
      expect(body).toMatch(/(transition|animation): none !important/);
      expect(body).not.toContain('transition-property: none');
    }
  });
});
