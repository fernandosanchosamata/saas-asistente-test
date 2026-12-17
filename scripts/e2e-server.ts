import { execFileSync, spawn } from 'node:child_process';
const wrangler='node_modules/wrangler/bin/wrangler.js';
// Each run has an isolated DB, including signup rate buckets. Reusing persisted
// buckets across runs incorrectly throttles this local regression test.
const state='.wrangler/e2e-'+crypto.randomUUID();
execFileSync(process.execPath,[wrangler,'d1','migrations','apply','DB','--local','--persist-to',state],{stdio:'inherit'});
execFileSync(process.execPath,['node_modules/tsx/dist/cli.mjs','scripts/seed.ts',state],{stdio:'inherit'});
const child=spawn(process.execPath,[wrangler,'dev','--ip','127.0.0.1','--port','8792','--persist-to',state,'--var','DEV_MODE:1','--var','AI_MODE:mock'],{stdio:'inherit'});
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>{child.kill(signal);process.exit(0)});
child.on('exit',code=>process.exit(code??1));
