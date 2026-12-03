import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '..', '..');
const version = process.argv[2];

if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  throw new Error('Versionsnummer im Format 10.5.0 angeben.');
}

const target = resolve(project, 'mobile-releases', version);
const files = ['index.html', 'style.css', 'app1.txt', 'app2.txt', 'app3.txt', 'app4.txt', 'app5.txt', 'startup-checkpoint.js', 'reservations.js', 'reservations-ui.txt'];
await mkdir(dirname(target), { recursive: true });
// Releases are immutable: never replace an existing version in place.
await mkdir(target);
if(Number(version.split('.')[0])>10||Number(version.split('.')[1])>=6){
  files.push('modernization/journal.js','modernization/delta-plan.js');
  await mkdir(resolve(target,'modernization'));
  await copyFile(resolve(project,'service-worker.js'),resolve(target,'service-worker.js'));
}
await Promise.all(files.map(file => copyFile(resolve(project, file), resolve(target, file))));
if(files.includes('modernization/journal.js')){
  const assets=Object.fromEntries(await Promise.all(files.map(async file=>[file,createHash('sha256').update(await readFile(resolve(target,file))).digest('hex')])));
  await writeFile(resolve(target,'asset-manifest.json'),JSON.stringify({version,assets},null,2)+'\n');
}
console.log(`Mobile-Release ${version} wurde unter ${target} vorbereitet.`);
