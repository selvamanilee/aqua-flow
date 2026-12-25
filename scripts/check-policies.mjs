/**
 * Rules that no linter knows. Run it with "pnpm check:policies"; it needs nothing installed.
 *  1. No external cache or queue server anywhere (docs/architecture/adr/004): not as a package, not in a configuration, not in a document.
 *  2. No credentials in the repository, and no secret behind a name that is compiled into a browser or phone app.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter((f) => f && f !== 'scripts/check-policies.mjs');
const problems = [];
const SERVERS = /\b(redis|ioredis|valkey|keydb|dragonflydb|memcached?|upstash|bull(?:mq|ish)?|bee-queue|resque|celery|rabbitmq|amqplib|kafkajs)\b/i;
const SECRETS = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY/], ['AWS key', /\bAKIA[0-9A-Z]{16}\b/], ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_\w{50,}/], ['Razorpay live key', /\brzp_live_\w{10,}/], ['Google key', /\bAIza[\w-]{35}\b/],
  ['Slack token', /\bxox[abprs]-[\w-]{10,}/], ['signed token', /\beyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{15,}/], ['database password', /postgres(?:ql)?:\/\/[^:\s/]+:(?!aquaflow@|password@|PASSWORD@|\$|<|…|x+@)[^@\s]{6,}@(?!localhost|127\.0\.0\.1|postgres[:/])/],
];
// A public name for something that must stay on the server.
const PUBLIC_SECRET = /\b(?:NEXT_PUBLIC|EXPO_PUBLIC)_\w*(?:SECRET|PASSWORD|PRIVATE|TOKEN|_KEY)\w*/;

for (const file of files) {
  if (/(^|\/)\.env(\.|$)/.test(file) && !/\.example$/.test(file)) problems.push(`${file}: environment files stay out of the repository`);
  let text; try { const bytes = readFileSync(file); if (bytes.includes(0)) continue; text = bytes.toString('utf8'); } catch { continue; }
  // The lockfile mentions many names as optional extras of other packages. Only what is really installed counts there.
  const lines = file === 'pnpm-lock.yaml' ? text.split('\n').map((l) => (/^ {2}'?(@?[\w./-]+)@\d/.test(l) ? l : '')) : text.split('\n');
  lines.forEach((line, i) => {
    const at = `${file}:${i + 1}`; const server = SERVERS.exec(line);
    if (server) problems.push(`${at}: "${server[1]}" is not allowed. The cache lives in the process and jobs live in PostgreSQL`);
    for (const [name, pattern] of SECRETS) if (pattern.test(line)) problems.push(`${at}: looks like a ${name}`);
    if (PUBLIC_SECRET.test(line)) problems.push(`${at}: ${PUBLIC_SECRET.exec(line)[0]} would be readable by everyone`);
  });
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`${files.length} files checked: no cache or queue server, no credentials`);
