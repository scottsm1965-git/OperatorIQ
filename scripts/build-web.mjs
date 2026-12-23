// Builds the hosted site into public/: the same index.html as the Claude
// version, plus the hosted adapter and the public Supabase settings.
import fs from 'node:fs';

const need = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];
const missing = need.filter(n => !process.env[n]);
if (missing.length && !process.env.OIQ_ALLOW_MISSING_ENV) {
  console.error('Missing environment variables: ' + missing.join(', '));
  process.exit(1);
}
fs.rmSync('public', { recursive: true, force: true });
fs.mkdirSync('public', { recursive: true });

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js';
const html = fs.readFileSync('index.html', 'utf8');
const marker = '<script>new MutationObserver';
if (!html.includes(marker)) throw new Error('Could not find where to add the hosted scripts in index.html');
const inject = `<script src="/config.js"></script>\n<script src="${SUPABASE_JS}"></script>\n<script src="/adapter.js"></script>\n`;
fs.writeFileSync('public/index.html', html.replace(marker, inject + marker));
const build = (process.env.VERCEL_GIT_COMMIT_SHA || String(Date.now())).slice(0, 12);
fs.writeFileSync('public/config.js', 'window.OIQ_CONFIG=' + JSON.stringify({
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
  build
}) + ';\n');
fs.writeFileSync('public/version.json', JSON.stringify({ build }) + '\n');
fs.copyFileSync('hosted/adapter.js', 'public/adapter.js');
fs.copyFileSync('favicon.svg', 'public/favicon.svg');
console.log('Built public/');
