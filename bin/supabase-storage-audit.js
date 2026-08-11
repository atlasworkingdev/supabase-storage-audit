#!/usr/bin/env node
import { main } from '../src/cli.js';
import { check } from '../src/check.js';

await main({
  name: 'supabase-storage-audit',
  usage: 'supabase-storage-audit [path] [options]',
  description: 'Checks Supabase Storage buckets and storage.objects policies in your migrations and code.',
  positional: 'path',
  run: (opts) => check(opts.path),
});
