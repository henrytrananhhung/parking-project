// Builds the three standalone pages: every stylesheet and script inlined, no dependencies, no external references.
//   index.html    -> dist/parking-walkthrough.html
//   sequence.html -> dist/parking-sequence-diagram.html
//   sequence-v2.html -> dist/parking-sequence-diagram-v2.html   (improved state panel; the original page is unchanged)
// Usage (from docs/presentation/interactive):  node tools/inline.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function build(entry, outName) {
  let html = read(entry);
  html = html.replace(/<!-- build:css -->([\s\S]*?)<!-- \/build:css -->/, (_, block) => {
    const files = [...block.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    return `<style>\n${files.map((f) => `/* ${f} */\n${read(f)}`).join('\n')}\n</style>`;
  });
  html = html.replace(/<!-- build:js -->([\s\S]*?)<!-- \/build:js -->/, (_, block) => {
    const files = [...block.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
    // "</script" inside a script would end the tag early.
    return files.map((f) => `<script>/* ${f} */\n${read(f).replace(/<\/script/gi, '<\\/script')}\n</script>`).join('\n');
  });
  if (/<(link|script)[^>]+(href|src)=/.test(html)) throw new Error(`An external reference was left in ${outName}.`);
  mkdirSync(join(root, 'dist'), { recursive: true });
  const out = join(root, 'dist', outName);
  writeFileSync(out, html);
  console.log(`wrote ${out} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KiB)`);
}

build('index.html', 'parking-walkthrough.html');
build('sequence.html', 'parking-sequence-diagram.html');
build('sequence-v2.html', 'parking-sequence-diagram-v2.html');
