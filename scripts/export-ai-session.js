'use strict';

/**
 * Exports the agent's run trace into reviewer-readable AI interaction evidence.
 *
 *   node scripts/export-ai-session.js --raw <trajectory.jsonl> [--out ai/sessions]
 *
 * The desktop agent tool used for this build has no "export conversation" button.
 * Its local run trace (one JSON object per assistant/tool turn, in order) is the
 * most complete record available, so this script copies it verbatim and renders a
 * readable transcript next to it. Nothing is added, reordered or summarised; the
 * only transformation is presentation.
 */

const fs = require('node:fs');
const path = require('node:path');

function parseArgs(argv) {
  const out = { raw: null, out: path.join(__dirname, '..', 'ai', 'sessions'), id: 'doubao-agent-2026-12-15' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--raw') out.raw = argv[++i];
    else if (argv[i] === '--out') out.out = argv[++i];
    else if (argv[i] === '--id') out.id = argv[++i];
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!out.raw) throw new Error('--raw <trajectory.jsonl> is required');
  return out;
}

function fence(text, lang = '') {
  const body = String(text ?? '');
  return `\`\`\`${lang}\n${body}\n\`\`\``;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const lines = fs.readFileSync(args.raw, 'utf8').split('\n').filter(Boolean);
  fs.mkdirSync(args.out, { recursive: true });

  const jsonlPath = path.join(args.out, `${args.id}.jsonl`);
  fs.copyFileSync(args.raw, jsonlPath);

  const md = [];
  md.push(`# AI session export — ${args.id}`);
  md.push('');
  md.push(
    'Chronological transcript of the single AI session used to build this submission. ' +
      'Turn order is preserved; tool calls and their full results are included as recorded.',
  );
  md.push('');
  md.push('Provenance: this desktop agent tool does not expose a native conversation export.');
  md.push(
    'The transcript is rendered from the agent\'s own run trace, which records every assistant message, ' +
      'tool call and tool result in order. `' +
      path.basename(jsonlPath) +
      '` is that trace copied byte-for-byte (JSON Lines, one turn per line).',
  );
  md.push('');
  md.push('Known limitation: the trace records no wall-clock timestamps and no model identifier.');
  md.push('The session window in `ai/session-index.csv` is bounded by the workspace creation time and the final commit time.');
  md.push('');
  md.push('---');
  md.push('');

  let assistantTurns = 0;
  let toolTurns = 0;

  lines.forEach((line, index) => {
    const turn = JSON.parse(line);
    const n = index + 1;
    if (turn.role === 'assistant') {
      assistantTurns += 1;
      md.push(`## ${n}. assistant`);
      md.push('');
      if (turn.content) md.push(String(turn.content), '');
      for (const call of turn.tool_calls || []) {
        const fn = call.function || {};
        md.push(`**tool call:** \`${fn.name}\``);
        md.push('');
        md.push(fence(typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments, null, 2), 'json'));
        md.push('');
      }
    } else if (turn.role === 'tool') {
      toolTurns += 1;
      md.push(`## ${n}. tool result`);
      md.push('');
      md.push(fence(turn.content, 'text'));
      md.push('');
    } else {
      md.push(`## ${n}. ${turn.role}`);
      md.push('');
      md.push(String(turn.content ?? ''), '');
    }
  });

  md.push('---');
  md.push('');
  md.push(`Turns: ${lines.length} (assistant ${assistantTurns}, tool ${toolTurns}).`);

  const mdPath = path.join(args.out, `${args.id}.md`);
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`);

  console.log(`Wrote ${mdPath} (${lines.length} turns)`);
  console.log(`Wrote ${jsonlPath} (verbatim trace copy)`);
}

main();
