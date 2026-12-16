import {defineConfig} from 'vite';
import vinext from 'vinext';
import {cloudflare} from '@cloudflare/vite-plugin';
import {fileURLToPath} from 'node:url';
import {sites} from './scripts/vite/sites-vite-plugin.ts';
export default defineConfig({
 resolve:{alias:{'./runtime-local.mjs':fileURLToPath(new URL('./src/server/runtime/runtime-hosted.mjs', import.meta.url))}},
 plugins:[vinext(),sites({mockAuth:false}),cloudflare({
  viteEnvironment:{name:'rsc',childEnvironments:['ssr']},inspectorPort:false,
  config:{main:'./worker/index.js',compatibility_date:'2026-05-15',compatibility_flags:['nodejs_compat'],d1_databases:[{binding:'DB',database_name:'site-creator-d1',database_id:'00000000-0000-4000-8000-000000000000'}]}
 })]
});
