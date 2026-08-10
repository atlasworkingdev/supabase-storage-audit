import { collectFiles, lineAt, CODE_EXTENSIONS } from './walk.js';
import { finalize } from './report.js';

const SENSITIVE = /invoice|receipt|document|private|contract|passport|identity|\bid[-_]?cards?\b|kyc|medical|payslip|bank|statement|cv|resume|attachment|backup|export/i;

/** Removes comments and dollar-quoted bodies, keeps line numbers. */
function clean(sql) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  return sql.replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank).replace(/--[^\n]*/g, blank);
}

function balanced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Buckets declared in SQL (insert into storage.buckets) or code (storage.createBucket). */
export function findBuckets(files) {
  const buckets = new Map();
  for (const f of files) {
    const c = f.relPath.endsWith('.sql') ? clean(f.content) : f.content;
    for (const m of c.matchAll(/insert\s+into\s+storage\.buckets\s*\(([^)]*)\)\s*values\s*/gi)) {
      const cols = m[1].split(',').map((s) => s.trim().replace(/"/g, '').toLowerCase());
      let rest = c.slice(m.index + m[0].length);
      let offset = m.index + m[0].length;
      // one or more tuples: ('a', 'a', true), (...)
      while (rest.trimStart().startsWith('(')) {
        const start = rest.indexOf('(');
        const inner = balanced(rest, start);
        const vals = inner.split(/,(?![^(]*\))/).map((v) => v.trim().replace(/^'|'$/g, ''));
        const row = Object.fromEntries(cols.map((col, i) => [col, vals[i]]));
        const id = row.id ?? row.name;
        if (id) {
          buckets.set(id, {
            id,
            public: /^true$/i.test(row.public ?? ''),
            sizeLimit: row.file_size_limit && !/^null$/i.test(row.file_size_limit) ? row.file_size_limit : null,
            mimeTypes: row.allowed_mime_types && !/^null$/i.test(row.allowed_mime_types) ? row.allowed_mime_types : null,
            location: `${f.relPath}:${lineAt(c, offset + start)}`,
          });
        }
        const consumed = start + inner.length + 2;
        rest = rest.slice(consumed).replace(/^\s*,/, (s) => ' '.repeat(s.length));
        offset += consumed;
      }
    }
    for (const m of c.matchAll(/createBucket\(\s*['"]([\w-]+)['"]\s*(?:,\s*\{([^}]*)\})?/g)) {
      const opts = m[2] ?? '';
      buckets.set(m[1], {
        id: m[1],
        public: /public\s*:\s*true/.test(opts),
        sizeLimit: /fileSizeLimit/.test(opts) ? 'set' : null,
        mimeTypes: /allowedMimeTypes/.test(opts) ? 'set' : null,
        location: `${f.relPath}:${lineAt(c, m.index)}`,
      });
    }
  }
  return buckets;
}

/** Policies on storage.objects. */
export function findPolicies(files) {
  const policies = [];
  for (const f of files.filter((x) => x.relPath.endsWith('.sql'))) {
    const c = clean(f.content);
    for (const m of c.matchAll(/create\s+policy\s+("[^"]+"|\S+)\s+on\s+"?storage"?\s*\.\s*"?objects"?\b([\s\S]*?)(?=;|$)/gi)) {
      const body = m[2];
      const command = (/\bfor\s+(all|select|insert|update|delete)\b/i.exec(body)?.[1] ?? 'all').toLowerCase();
      const toMatch = /\bto\s+([\w\s,"]+?)(?=\s+(?:using|with\s+check)\b|$)/i.exec(body);
      const roles = toMatch ? toMatch[1].split(',').map((r) => r.trim().replace(/"/g, '').toLowerCase()) : ['public'];
      const using = /\busing\s*\(/i.exec(body);
      const check = /\bwith\s+check\s*\(/i.exec(body);
      const expr = [using && balanced(body, using.index + using[0].length - 1), check && balanced(body, check.index + check[0].length - 1)].filter(Boolean).join(' ');
      policies.push({
        name: m[1].replace(/"/g, ''),
        command,
        roles,
        bucket: /bucket_id\s*=\s*'([\w-]+)'/.exec(expr)?.[1] ?? null,
        ownerCheck: /auth\.uid\(\)|auth\.jwt\(\)|owner(_id)?\s*=/.test(expr),
        location: `${f.relPath}:${lineAt(c, m.index)}`,
      });
    }
  }
  return policies;
}

export function check(root) {
  const files = collectFiles(root, { match: [...CODE_EXTENSIONS, '.sql'] });
  const buckets = findBuckets(files);
  const policies = findPolicies(files);
  const findings = [];

  for (const p of policies) {
    const anyone = p.roles.some((r) => r === 'public' || r === 'anon');
    const writes = p.command !== 'select';
    const where = p.bucket ? `bucket "${p.bucket}"` : 'every bucket';
    if (writes && !p.ownerCheck && anyone) {
      findings.push({
        id: 'STO001',
        severity: 'high',
        title: `Policy "${p.name}" lets anyone ${p.command === 'all' ? 'upload, replace and delete' : p.command} files in ${where}`,
        location: p.location,
        detail: 'No sign-in needed: a script can fill your storage, replace images on your site or delete user files.',
        fix: "Restrict it to authenticated users and their own folder: to authenticated with check (bucket_id = '...' and (storage.foldername(name))[1] = (select auth.uid())::text).",
      });
    } else if (writes && !p.ownerCheck && p.roles.includes('authenticated')) {
      const destructive = ['update', 'delete', 'all'].includes(p.command);
      findings.push({
        id: destructive ? 'STO002' : 'STO003',
        severity: destructive ? 'high' : 'medium',
        title: destructive
          ? `Any signed-in user can ${p.command === 'all' ? 'replace or delete' : p.command} other users' files in ${where}`
          : `Signed-in users can upload anywhere in ${where}`,
        location: p.location,
        detail: destructive
          ? 'The policy only checks that someone is logged in, not that the file is theirs.'
          : 'Without a folder check, a user can drop files into another user\'s folder.',
        fix: "Add an owner check: (storage.foldername(name))[1] = (select auth.uid())::text, or owner_id = (select auth.uid())::text.",
      });
    }
  }

  for (const b of buckets.values()) {
    if (b.public && SENSITIVE.test(b.id)) {
      findings.push({
        id: 'STO004',
        severity: 'high',
        title: `Bucket "${b.id}" is public`,
        location: b.location,
        detail: 'Public buckets serve every file to anyone who has or guesses the URL, no policy is checked. The name suggests private documents.',
        fix: `Make it private (update storage.buckets set public = false where id = '${b.id}') and serve files with createSignedUrl.`,
      });
    }
    const uploadable = policies.some((p) => p.command !== 'select' && p.command !== 'delete' && (p.bucket === b.id || !p.bucket));
    if (uploadable && (!b.sizeLimit || !b.mimeTypes)) {
      findings.push({
        id: 'STO005',
        severity: b.public ? 'medium' : 'low',
        title: `Bucket "${b.id}" accepts uploads with no ${[!b.sizeLimit && 'size limit', !b.mimeTypes && 'file type limit'].filter(Boolean).join(' and no ')}`,
        location: b.location,
        detail: b.public
          ? 'A public bucket that takes any file of any size can be used as free hosting for videos, HTML pages or malware, on your bill and your domain.'
          : 'Users can upload huge or unexpected files.',
        fix: "Set file_size_limit (e.g. 5242880 for 5 MB) and allowed_mime_types (e.g. '{image/png,image/jpeg,image/webp}') on the bucket.",
      });
    }
  }

  for (const f of files.filter((x) => !x.relPath.endsWith('.sql'))) {
    for (const m of f.content.matchAll(/createSignedUrls?\([^)]*?(\d[\d_ *]*)\s*\)/g)) {
      const seconds = Function(`return ${m[1].replace(/_/g, '')}`)();
      if (seconds > 7 * 24 * 3600) {
        findings.push({
          id: 'STO006',
          severity: 'low',
          title: `Signed URL valid for ${Math.round(seconds / 86400)} days`,
          location: `${f.relPath}:${lineAt(f.content, m.index)}`,
          detail: 'Anyone the link is forwarded to keeps access for that long.',
          fix: 'Use short expiries (minutes or hours) and create a new signed URL when the file is displayed.',
        });
      }
    }
  }

  return finalize({
    tool: 'supabase-storage-audit',
    header: [`${buckets.size} bucket(s), ${policies.length} storage polic${policies.length === 1 ? 'y' : 'ies'}, ${files.length} files read`],
    rows: [...buckets.values()].map((b) => ({ label: b.public ? 'PUBLIC' : 'PRIVATE', tone: b.public ? 'warn' : 'ok', text: b.id, note: b.location })),
    buckets: [...buckets.values()],
    policies,
    findings,
    okMessage: buckets.size || policies.length ? 'Storage buckets and policies look safe.' : 'No Supabase Storage setup found (no buckets or storage.objects policies).',
  });
}
