import { describe, expect, it, vi } from 'vitest';
import { syncPilotTriggers } from '../scripts/cloudflare-triggers';

describe('pilot deployment fallback', () => {
  it('uses only the named pilot and verifies public routing plus its cleanup cron', async () => {
    const responses = [
      { subdomain: 'test-account' }, { enabled: true }, { schedules: [{ cron: '17 4 * * *' }] },
      { enabled: true }, { schedules: [{ cron: '17 4 * * *' }] },
    ];
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ success: true, result: responses.shift() }));
    expect(await syncPilotTriggers('test-token', fetcher)).toBe('https://saas-asistente-pilot.test-account.workers.dev');
    expect(fetcher).toHaveBeenCalledTimes(5);
    const calls = fetcher.mock.calls;
    expect(calls[1][0]).toContain('/scripts/saas-asistente-pilot/subdomain');
    expect(JSON.parse(calls[1][1].body)).toEqual({ enabled: true, previews_enabled: false });
    expect(JSON.parse(calls[2][1].body)).toEqual([{ cron: '17 4 * * *' }]);
  });
  it('stops on API rejection instead of declaring a deployment successful', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ success: false }, { status: 403 }));
    await expect(syncPilotTriggers('test-token', fetcher)).rejects.toThrow('HTTP 403');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
