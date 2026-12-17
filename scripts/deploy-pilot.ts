import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cloudflareToken, pilotTarget, syncPilotTriggers } from './cloudflare-triggers';

pilotTarget();
const args = ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', 'wrangler.pilot.toml'];
if (existsSync('.secrets/pilot.json')) args.push('--secrets-file', '.secrets/pilot.json');
const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '');
if (result.error) throw result.error;
if (result.status !== 0) {
  const message = result.stdout + result.stderr;
  if (!message.includes('Uploaded saas-asistente-pilot') || !message.includes('/workers/workers/saas-asistente-pilot') || !message.includes('10007')) process.exit(result.status ?? 1);
  console.log('Code uploaded; finishing workers.dev and cron through the documented script APIs.');
  console.log(await syncPilotTriggers(cloudflareToken()));
}
