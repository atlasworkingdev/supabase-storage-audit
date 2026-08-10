export const SEVERITY_ORDER = { high: 3, medium: 2, low: 1 };

const useColor = (stream) => (stream.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;

function palette(enabled) {
  const wrapIn = (code) => (text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : String(text));
  return { red: wrapIn('31'), yellow: wrapIn('33'), green: wrapIn('32'), dim: wrapIn('2'), bold: wrapIn('1'), cyan: wrapIn('36') };
}

/** Wraps `text` to `width` columns, prefixing continuation lines with `indent`. */
export function wrap(text, width = 88, indent = '       ') {
  const out = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    if (line && line.length + 1 + word.length > width - indent.length) {
      out.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) out.push(line);
  return out.join(`\n${indent}`);
}

/** Sorts findings and adds a { high, medium, low } summary. */
export function finalize(result) {
  result.findings.sort(
    (a, b) =>
      SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
      String(a.location ?? '').localeCompare(String(b.location ?? '')),
  );
  result.summary = { high: 0, medium: 0, low: 0 };
  for (const f of result.findings) result.summary[f.severity]++;
  return result;
}

/**
 * result: { tool, header: string[], rows?: string[] (pre-colored allowed via c), findings, okMessage, summary }
 */
export function formatText(result, { color = useColor(process.stdout) } = {}) {
  const c = palette(color);
  const badge = { high: c.red('HIGH  '), medium: c.yellow('MEDIUM'), low: c.dim('LOW   ') };
  const lines = [c.bold(result.tool)];
  for (const h of result.header ?? []) lines.push(c.dim(h));
  if (result.rows?.length) {
    for (const r of result.rows) {
      const tone = { ok: c.green, bad: c.red, warn: c.yellow, info: c.dim }[r.tone] ?? ((x) => x);
      lines.push(`  ${tone(r.label.padEnd(8))} ${r.text}${r.note ? ' ' + c.dim(r.note) : ''}`);
    }
  }
  lines.push('');

  if (result.findings.length === 0) {
    lines.push(c.green(result.okMessage ?? 'No issues found.'));
    return lines.join('\n');
  }

  for (const f of result.findings) {
    lines.push(`${badge[f.severity]} ${c.bold(f.title)}`);
    if (f.location) lines.push(`       ${c.cyan(f.location)}`);
    if (f.detail) lines.push(`       ${wrap(f.detail)}`);
    if (f.fix) lines.push(`       ${c.green('Fix:')} ${wrap(f.fix, 83)}`);
    lines.push('');
  }
  const { high, medium, low } = result.summary;
  lines.push(`${c.bold(String(result.findings.length))} issue(s): ${c.red(`${high} high`)}, ${c.yellow(`${medium} medium`)}, ${low} low`);
  return lines.join('\n');
}

export function formatJson(result) {
  return JSON.stringify(result, null, 2);
}
