// Keep account-specific IDs in an ignored config. Wrangler manages authentication.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const cli = resolve('node_modules/wrangler/bin/wrangler.js');
function run(args, capture = false) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}
const cfg = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const db = cfg.d1_databases[0];
const databases = JSON.parse(run(['d1','list','--json'], true));
const match = databases.find(item => item.name === db.database_name);
if (!match?.uuid) {
  throw new Error('Missing database '+db.database_name+'. Check your selected account before creating it.');
}
db.database_id = match.uuid;
cfg.main = resolve(cfg.main);
delete cfg.$schema;
mkdirSync('.wrangler', {recursive:true});
const remote = '.wrangler/remote.json';
writeFileSync(remote, JSON.stringify(cfg, null, 2) + '\n');
const flags = ['--config', remote];
run(['deploy', ...flags, '--dry-run']);
if (process.argv.includes('--dry-run')) process.exit(0);
run(['d1','execute',db.binding, ...flags, '--remote', '--yes', '--file=server/schema.sql']);
run(['deploy', ...flags]);
