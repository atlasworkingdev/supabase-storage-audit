# supabase-storage-audit

[![test](https://github.com/atlasworkingdev/supabase-storage-audit/actions/workflows/test.yml/badge.svg)](https://github.com/atlasworkingdev/supabase-storage-audit/actions/workflows/test.yml)
![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![dependencies](https://img.shields.io/badge/dependencies-0-blue)
[![license](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

Row Level Security gets most of the attention, but files live somewhere else: Supabase Storage. A bucket marked public serves every file to anyone with the URL, whatever your policies say. An upload policy written as `with check (bucket_id = 'avatars')` lets anyone, signed in or not, push files into your project.

`supabase-storage-audit` reads your migrations and code and reports the buckets and storage policies that are too open.

![supabase-storage-audit output](docs/screenshot.png)

## What it checks

| ID | Severity | Problem |
| --- | --- | --- |
| `STO001` | high | A policy lets anyone (no sign-in) upload, replace or delete files |
| `STO002` | high | Any signed-in user can update or delete other users' files |
| `STO003` | medium | Signed-in users can upload anywhere in a bucket, including other users' folders |
| `STO004` | high | A bucket whose name suggests private files (invoices, documents, contracts, KYC...) is public |
| `STO005` | medium / low | A bucket that accepts uploads has no size limit or file type limit |
| `STO006` | low | Signed URLs valid for more than 7 days |

Buckets are read from `insert into storage.buckets` statements and `storage.createBucket()` calls, policies from `create policy ... on storage.objects`. A policy counts as owner-scoped when it uses `auth.uid()` (folder check or `owner_id`).

## Installation

No install needed and no dependencies. You need Node.js 18 or newer.

```bash
npx github:atlasworkingdev/supabase-storage-audit 
```

Or clone it and run it directly:

```bash
git clone https://github.com/atlasworkingdev/supabase-storage-audit.git
node supabase-storage-audit/bin/supabase-storage-audit.js path/to/your/app
```

## Usage

```bash
# from your project root (the folder that contains supabase/)
npx github:atlasworkingdev/supabase-storage-audit
```

Created your buckets in the dashboard? Dump the storage schema first, then run it on that folder:

```bash
supabase db dump --schema storage -f supabase/storage.sql
npx github:atlasworkingdev/supabase-storage-audit
```

Every command also accepts `--json` for machine-readable output and `--fail-on <high|medium|low|none>` to choose when the exit code is 1 (default: `high`). Exit code 2 means a usage error.

## Policies that work

Each user only touches files in a folder named after their user ID (`<user id>/avatar.png`):

```sql
create policy "Users upload their own files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users delete their own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
```

And limits on the bucket itself:

```sql
update storage.buckets
set file_size_limit = 5242880, allowed_mime_types = '{image/png,image/jpeg,image/webp}'
where id = 'avatars';
```

## Limits

It reads SQL and code, it does not connect to your project. Buckets created in the dashboard are only seen once dumped to a file. Sensitive bucket detection is based on the name.

## Development

```bash
npm test
```

The tests use the built-in Node test runner and throwaway projects created at runtime.

## Contact

If it finds something and you'd rather have someone fix it, I'm on X: [@rivesandev](https://x.com/rivesandev).

## License

[MIT](LICENSE)
