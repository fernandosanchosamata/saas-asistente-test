import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

// Explicit URL required: this script writes synthetic pilot data, never source-project data.
const baseUrl = process.argv[2];
if (!baseUrl || !/^https:\/\/saas-asistente-pilot\.[a-z0-9-]+\.workers\.dev$/.test(baseUrl)) throw new Error('Provide the exact saas-asistente-pilot workers.dev URL');
const { ADMIN_API_KEY } = JSON.parse(readFileSync('.secrets/pilot.json', 'utf8'));
const credentialsPath = '.secrets/pilot-access.json';
const credentials: Record<string, any> = existsSync(credentialsPath) ? JSON.parse(readFileSync(credentialsPath, 'utf8')) : { baseUrl, tenants: {} };
const save = () => writeFileSync(credentialsPath, JSON.stringify(credentials, null, 2), { mode: 0o600 });
async function request(path: string, key?: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) {
  const response = await fetch(baseUrl + path, { method, headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json() as any;
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`);
  return { response, data };
}
await request('/ready');
for (const [id, industry] of [['barberia_piloto', 'barbershop'], ['tienda_piloto', 'retail']] as const) {
  if (!credentials.tenants[id]) {
    const created = await request('/api/admin/tenants', ADMIN_API_KEY, 'POST', { tenantId: id, name: industry === 'barbershop' ? 'Barberia piloto' : 'Tienda piloto', industry });
    credentials.tenants[id] = { apiKey: created.data.apiKey, email: `${id}@example.com`, password: 'Pilot-' + crypto.randomUUID() }; save();
  }
  const account = credentials.tenants[id];
  const users = await request('/api/manage/users', account.apiKey);
  const existing = users.data.find((u: any) => u.email === account.email);
  if (!existing) {
    const invitation = await request(`/api/admin/tenants/${id}/users`, ADMIN_API_KEY, 'POST', { email: account.email, role: 'owner' });
    account.activationToken = invitation.data.activationToken; save();
  }
  if (account.activationToken) {
    await request('/auth/activate', undefined, 'POST', { token: account.activationToken, password: account.password });
    delete account.activationToken; save();
  }
  const login = await request('/auth/login', undefined, 'POST', { tenantId: id, email: account.email, password: account.password });
  const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
  assert.match(login.response.headers.get('set-cookie')!, /Secure/);
  const me = await request('/api/me', undefined, 'GET', undefined, { Cookie: cookie }); assert.equal(me.data.tenantId, id);
  const item = industry === 'barbershop' ? { id: 'corte', name: 'Corte piloto', kind: 'service', priceCents: 2500 } : { id: 'cuaderno', name: 'Cuaderno piloto', kind: 'product', priceCents: 1200 };
  await request('/api/offerings', undefined, 'POST', item, { Cookie: cookie, Origin: baseUrl });
  const result = await request('/api/prices', account.apiKey); assert.equal(result.data.items[0].price_cents, item.priceCents);
  await request('/api/chat', undefined, 'POST', { message: 'Precios disponibles' }, { Cookie: cookie, Origin: baseUrl, 'Idempotency-Key': crypto.randomUUID() });
  if (industry === 'retail') {
    const payload = { customer: 'Prueba tecnica', items: [{ offeringId: 'cuaderno', quantity: 2 }] }, idem = crypto.randomUUID();
    const quote = await request('/api/quotations', account.apiKey, 'POST', payload, { 'Idempotency-Key': idem });
    const replay = await request('/api/quotations', account.apiKey, 'POST', payload, { 'Idempotency-Key': idem });
    assert.equal(quote.data.totalCents, 2400); assert.equal(replay.data.id, quote.data.id);
  } else {
    const date = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const slots = await request('/api/availability?offeringId=corte&date=' + date, account.apiKey); assert.ok(slots.data.slots.length);
    const booking = await request('/api/appointments', account.apiKey, 'POST', { offeringId: 'corte', customer: 'Prueba tecnica', startAt: slots.data.slots[0] }, { 'Idempotency-Key': crypto.randomUUID() });
    await request('/api/appointments/' + booking.data.id, account.apiKey, 'DELETE');
  }
  await request('/auth/logout', undefined, 'POST', {}, { Cookie: cookie, Origin: baseUrl });
}
const demo = await fetch(baseUrl + '/api/config', { headers: { Authorization: 'Bearer demo-barber-local-key' } }); assert.equal(demo.status, 401);
console.log('Remote pilot smoke passed: activation/login, cookie security, two industries, appointment cancellation, quotation replay and demo rejection.');
console.log('Credentials saved to .secrets/pilot-access.json; no secrets printed.');
