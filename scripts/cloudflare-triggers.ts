import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function pilotTarget() {
  const config = readFileSync('wrangler.pilot.toml', 'utf8');
  const account = config.match(/^account_id\s*=\s*"([a-f0-9]{32})"/m)?.[1];
  const name = config.match(/^name\s*=\s*"([a-z0-9-]+)"/m)?.[1];
  const cron = config.match(/^crons\s*=\s*\["([^"]+)"\]/m)?.[1];
  if (!account || name !== 'saas-asistente-pilot' || !cron) throw new Error('Unexpected pilot target');
  return { account, name, cron };
}
export function cloudflareToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  // Local Wrangler OAuth profile, already authorized by `wrangler whoami`.
  // Read in memory only; never log, copy or pass the token as a shell argument.
  const directory = process.env.APPDATA;
  if (!directory) throw new Error('Set CLOUDFLARE_API_TOKEN for CI');
  const file = readFileSync(join(directory, 'xdg.config', '.wrangler', 'config', 'default.toml'), 'utf8');
  const token = file.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];
  if (!token) throw new Error('Run wrangler login or set CLOUDFLARE_API_TOKEN');
  return token;
}
export async function syncPilotTriggers(token: string, fetcher: typeof fetch = fetch) {
  const { account, name, cron } = pilotTarget();
  async function api(path: string, method = 'GET', body?: unknown) {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/${path}`, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
    });
    const result = await response.json() as { success: boolean; result: any };
    if (!response.ok || !result.success) throw new Error(`Cloudflare ${method} ${path}: HTTP ${response.status}`);
    return result.result;
  }
  // Stable documented APIs; workaround for Wrangler 4.165's Worker-scoped URL lookup.
  const accountDomain = await api('subdomain');
  if (!/^[a-z0-9-]+$/.test(accountDomain.subdomain)) throw new Error('Missing workers.dev account subdomain');
  await api(`scripts/${name}/subdomain`, 'POST', { enabled: true, previews_enabled: false });
  await api(`scripts/${name}/schedules`, 'PUT', [{ cron }]);
  const domain = await api(`scripts/${name}/subdomain`), schedules = await api(`scripts/${name}/schedules`);
  if (!domain.enabled || !schedules.schedules?.some((entry: { cron: string }) => entry.cron === cron)) throw new Error('Trigger verification failed');
  return `https://${name}.${accountDomain.subdomain}.workers.dev`;
}
