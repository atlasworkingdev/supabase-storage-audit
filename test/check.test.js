import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { check, findBuckets } from '../src/check.js';
import { makeProject } from './helpers.js';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'supabase-storage-audit.js');
const ids = (r) => r.findings.map((f) => `${f.id}:${f.severity}`).sort();

test('reads buckets from SQL tuples and createBucket calls', () => {
  const b = findBuckets([
    { relPath: 'm.sql', content: "insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)\nvalues ('avatars', 'avatars', true, 5242880, '{image/png}'), ('invoices', 'invoices', false, null, null);" },
    { relPath: 'setup.ts', content: "await supabase.storage.createBucket('exports', { public: true });" },
  ]);
  assert.deepEqual([...b.values()].map((x) => `${x.id}:${x.public}:${x.sizeLimit}`), ['avatars:true:5242880', 'invoices:false:null', 'exports:true:null']);
});

test('typical generated setup with open policies and a public documents bucket', () => {
  const p = makeProject({
    'supabase/migrations/20250101_storage.sql': [
      "insert into storage.buckets (id, name, public) values ('documents', 'documents', true);",
      "insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true);",
      "create policy \"Anyone can upload\" on storage.objects for insert with check (bucket_id = 'avatars');",
      "create policy \"Users can delete\" on storage.objects for delete to authenticated using (bucket_id = 'documents');",
      "create policy \"Users upload docs\" on storage.objects for insert to authenticated with check (bucket_id = 'documents');",
      "create policy \"Public read\" on storage.objects for select using (bucket_id = 'avatars');",
    ].join('\n'),
    'src/lib/files.ts': "export const link = (p) => supabase.storage.from('documents').createSignedUrl(p, 60 * 60 * 24 * 365);",
  });
  try {
    assert.deepEqual(ids(check(p.root)), [
      'STO001:high',
      'STO002:high',
      'STO003:medium',
      'STO004:high',
      'STO005:medium',
      'STO005:medium',
      'STO006:low',
    ]);
  } finally {
    p.cleanup();
  }
});

test('owner-scoped policies and limited buckets pass', () => {
  const p = makeProject({
    'supabase/migrations/1_storage.sql': [
      "insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('avatars', 'avatars', true, 2097152, '{image/png,image/jpeg}');",
      "insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false);",
      "create policy \"Own avatar\" on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);",
      "create policy \"Own invoices\" on storage.objects for select to authenticated using (bucket_id = 'invoices' and owner_id = (select auth.uid())::text);",
    ].join('\n'),
    'app/invoice.ts': "await supabase.storage.from('invoices').createSignedUrl(path, 300);",
  });
  try {
    const r = check(p.root);
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.rows.map((x) => `${x.label} ${x.text}`), ['PUBLIC avatars', 'PRIVATE invoices']);
  } finally {
    p.cleanup();
  }
});

test('CLI on a project without storage', () => {
  const p = makeProject({ 'index.js': 'console.log(1)' });
  try {
    const r = spawnSync(process.execPath, [cli, p.root], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /No Supabase Storage setup found/);
  } finally {
    p.cleanup();
  }
});
