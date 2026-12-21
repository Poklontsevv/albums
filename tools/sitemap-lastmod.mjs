/**
 * lastmod для sitemap.xml.
 *
 * Правило: если исходник страницы не менялся относительно HEAD —
 * оставляем lastmod из sitemap текущей ветки (не бампим «оптом» на дату
 * сборки). При редактировании текста статьи берём текущую дату.
 * Для генерируемых страниц сохраняем привязку к дате коммита.
 *
 * mtime после writeFile всегда «сегодня», поэтому его нельзя использовать.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

export function gitLastmod(root, relFile) {
  if (!relFile) return null;
  try {
    const d = execFileSync('git', ['log', '-1', '--format=%cs', '--', relFile], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

/** Файл отличается от ref (рабочее дерево + индекс) или ещё не в git. */
export function changedSince(root, relFile, ref = 'HEAD') {
  if (!relFile) return true;
  try {
    const diff = execFileSync('git', ['diff', '--name-only', ref, '--', relFile], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (diff) return true;
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', relFile], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return !!untracked;
  } catch {
    return true;
  }
}

export function parseLastmods(xml) {
  const map = new Map();
  for (const m of String(xml).matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)) {
    map.set(m[1], m[2]);
  }
  return map;
}

/** База — текущая ветка, затем origin/main или файл на диске. Форк может отставать. */
export async function loadBaselineLastmods(root) {
  for (const ref of ['HEAD:sitemap.xml', 'origin/main:sitemap.xml']) {
    try {
      const xml = execFileSync('git', ['show', ref], {
        cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const map = parseLastmods(xml);
      if (map.size) return map;
    } catch { /* ref отсутствует */ }
  }
  try {
    return parseLastmods(await readFile(join(root, 'sitemap.xml'), 'utf8'));
  } catch {
    return new Map();
  }
}

/**
 * Неизменённый относительно HEAD → lastmod из той же ветки.
 * Для ещё не закоммиченной правки JSON дата git log относится к старому
 * тексту. HTML при сборке меняется и без правок текста, к нему это не относится.
 */
export function pickLastmod(root, relFile, prevMap, loc) {
  const changed = changedSince(root, relFile);
  if (!changed && loc && prevMap?.has(loc)) return prevMap.get(loc);
  if (changed && /^i18n-guides[\\/][a-z0-9-]+[\\/][\w-]+\.json$/.test(relFile)) return todayUTC();
  return gitLastmod(root, relFile) || todayUTC();
}
