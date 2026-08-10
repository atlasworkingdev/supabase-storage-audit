import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';

export const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.svelte-kit', '.vercel', '.netlify', '.turbo', '.cache',
  'dist', 'build', 'out', 'coverage', 'vendor', '.venv', 'venv', '__pycache__',
]);

export const CODE_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte', '.astro'];

/**
 * Collects files under `root`. `match` is either a list of extensions or a function (relPath) => boolean.
 * Returns [{ relPath, content }], sorted by path.
 */
export function collectFiles(root, { match = CODE_EXTENSIONS, ignoredDirs = IGNORED_DIRS, maxSize = 1024 * 1024 } = {}) {
  const accept = typeof match === 'function' ? match : (rel) => match.includes(extname(rel));
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (!ignoredDirs.has(e.name)) walk(full);
        continue;
      }
      const rel = relative(root, full).split('\\').join('/');
      if (!e.isFile() || !accept(rel, basename(rel))) continue;
      try {
        if (statSync(full).size > maxSize) continue;
        files.push({ relPath: rel, content: readFileSync(full, 'utf8') });
      } catch {
        // unreadable: skip
      }
    }
  };
  walk(root);
  return files.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/** 1-based line number of a character index. */
export function lineAt(content, index) {
  return content.slice(0, index).split('\n').length;
}
