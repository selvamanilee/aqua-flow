/** Every relative link in a Markdown file must lead somewhere, including the heading behind a "#". */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'], { encoding: 'utf8' }).split('\0').filter((f) => f && existsSync(f)); const problems = []; let links = 0;
const slug = (h) => h.replace(/`|\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anchors = (file) => new Set(readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, ''))));
for (const file of files) {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(target)) continue; links++;
    const [path, hash] = target.split('#'); const to = path ? normalize(join(dirname(file), decodeURI(path))) : file;
    if (!existsSync(to)) problems.push(`${file}: ${target} does not exist`); else if (hash && statSync(to).isFile() && to.endsWith('.md') && !anchors(to).has(decodeURI(hash))) problems.push(`${file}: ${target} has no such heading`);
  }
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`${files.length} documents, ${links} links, all lead somewhere`);
