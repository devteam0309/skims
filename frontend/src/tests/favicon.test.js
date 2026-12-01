// The tab icon pointed at /skims-logo.svg, a file that never existed. Nothing failed: Netlify's
// SPA fallback answers any missing path with index.html (200, text/html), so the browser quietly
// showed no icon at all. These tests make a dangling icon link a test failure instead.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const iconLinks = [...html.matchAll(/<link\s+[^>]*rel="(?:icon|apple-touch-icon)"[^>]*>/g)].map((m) => m[0]);
const hrefOf = (tag) => tag.match(/href="([^"]+)"/)?.[1];

describe('favicon', () => {
  it('declares a tab icon and an Apple touch icon', () => {
    expect(iconLinks.some((t) => t.includes('rel="icon"'))).toBe(true);
    expect(iconLinks.some((t) => t.includes('rel="apple-touch-icon"'))).toBe(true);
  });

  it.each(iconLinks.map((t) => [hrefOf(t)]))('%s exists in public/', (href) => {
    expect(href).toMatch(/^\//);
    expect(existsSync(resolve(root, 'public', href.slice(1)))).toBe(true);
  });

  it('ships /favicon.ico, which browsers request on their own', () => {
    expect(existsSync(resolve(root, 'public', 'favicon.ico'))).toBe(true);
  });
});
