import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir:'./e2e', workers:1, timeout:60000,
 use:{baseURL:'http://127.0.0.1:8792',headless:true},
 webServer:{command:'pnpm exec tsx scripts/e2e-server.ts',url:'http://127.0.0.1:8792/health',reuseExistingServer:false,timeout:120000},
 reporter:'list',
});
