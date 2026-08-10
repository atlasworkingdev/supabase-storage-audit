import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { SEVERITY_ORDER, formatJson, formatText } from './report.js';

/**
 * Small shared CLI runner.
 * spec: { name, usage, positional: 'path' | 'url' | 'urls', flags: { '--x': { key, value?: true, help } }, run: async (opts) => result }
 */
export async function main(spec, argv = process.argv.slice(2)) {
  try {
    const opts = { json: false, failOn: spec.defaultFailOn ?? 'high', _: [] };
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === '-h' || arg === '--help') {
        process.stdout.write(help(spec));
        process.exit(0);
      } else if (arg === '--json') opts.json = true;
      else if (arg === '--fail-on') opts.failOn = argv[++i];
      else if (spec.flags?.[arg]) {
        const f = spec.flags[arg];
        if (f.value) {
          const v = argv[++i];
          if (v === undefined || v.startsWith('--')) throw new Error(`${arg} needs a value`);
          opts[f.key] = f.parse ? f.parse(v) : v;
        } else opts[f.key] = true;
      } else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
      else opts._.push(arg);
    }
    if (!['high', 'medium', 'low', 'none'].includes(opts.failOn)) {
      throw new Error(`--fail-on must be high, medium, low or none (got "${opts.failOn}")`);
    }
    if (spec.positional === 'path') {
      opts.path = resolve(opts._[0] ?? '.');
      if (!existsSync(opts.path) || !statSync(opts.path).isDirectory()) throw new Error(`Not a folder: ${opts._[0] ?? '.'}`);
    } else if (spec.positional === 'url' || spec.positional === 'urls') {
      if (opts._.length === 0) throw new Error(`Missing URL. Try: ${spec.name} https://example.com`);
      for (const u of opts._) if (!/^https?:\/\//.test(u)) throw new Error(`Not a URL: ${u} (it must start with https://)`);
      opts.url = opts._[0];
      opts.urls = opts._;
    }

    const result = await spec.run(opts);
    process.stdout.write((opts.json ? formatJson(result) : formatText(result)) + '\n');
    const threshold = SEVERITY_ORDER[opts.failOn] ?? Infinity;
    process.exit(result.findings.some((f) => SEVERITY_ORDER[f.severity] >= threshold) ? 1 : 0);
  } catch (err) {
    process.stderr.write(`${spec.name}: ${err.message}\n`);
    process.exit(2);
  }
}

function help(spec) {
  const flags = Object.entries(spec.flags ?? {}).map(([k, f]) => `  ${(k + (f.value ? ' <' + (f.metavar ?? 'value') + '>' : '')).padEnd(21)}${f.help}`);
  return [
    `Usage: ${spec.usage}`,
    '',
    spec.description,
    '',
    'Options:',
    ...flags,
    '  --json               Print results as JSON',
    '  --fail-on <level>    Exit 1 when an issue of this level or higher is found',
    `                       (high | medium | low | none, default: ${spec.defaultFailOn ?? 'high'})`,
    '  -h, --help           Show this help',
    '',
  ].join('\n');
}
