// @vitest-environment node
// The per-host DB gate itself (cookie, bypass header, verify) is covered in middlewareMulti.test.ts;
// this file pins the open-asset allowlist the gate uses.
import { describe, it, expect } from 'vitest';
import { isOpenAsset } from './middleware';

describe('isOpenAsset', () => {
  it('lets built assets and the allowlisted public files through', () => {
    for (const p of ['/assets/a.js', '/logo.png', '/brands/team1/logo.png', '/fonts/Hub-191-Regular.otf', '/brand-config.js', '/cdn/brand-assets/x.png']) {
      expect(isOpenAsset(p)).toBe(true);
    }
  });

  it('does not let unknown paths with extensions or prefixes through', () => {
    for (const p of ['/x.png', '/brands/foo', '/_next/x', '/cdn/a.jpg', '/index.html', '/']) {
      expect(isOpenAsset(p)).toBe(false);
    }
  });
});

describe('OPEN_FILES', () => {
  it('every entry exists in frontend/public', async () => {
    const { OPEN_FILES } = await import('./middleware');
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const missing = [...OPEN_FILES].filter((f) => !existsSync(join(__dirname, 'public', f)));
    expect(missing).toEqual([]);
  });
});
