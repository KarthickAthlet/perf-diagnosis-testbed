// Testbed only. Keep maps out of the deployed static site.
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
if (existsSync('fixture/app.map')) {
  copyFileSync('fixture/app.map','site/app.js.map');
} else {
  const lines = readFileSync('site/app.js','utf8').split('\n');
  writeFileSync('site/app.js.map', JSON.stringify({
    version: 3, sources: ['../site/app.js'],
    mappings: lines.map((_,i) => i === 0 ? 'AAAA' : 'AACA').join(';'),
  }));
}
