import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
// Run once. Never print the key or replace an existing operator credential.
mkdirSync('.secrets', { recursive: true });
const path = '.secrets/pilot.json';
if (!existsSync(path)) writeFileSync(path, JSON.stringify({ ADMIN_API_KEY: 'platform-' + crypto.randomUUID() + crypto.randomUUID() }, null, 2), { mode: 0o600 });
console.log('Operator secret ready in .secrets/pilot.json (ignored by Git).');
