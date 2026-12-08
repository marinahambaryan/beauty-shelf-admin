#!/usr/bin/env node
// Makes someone an admin of the console, on the local stack or the hosted project.
//
//   npm run create-admin -- you@example.com            their account must exist (sign up in the app)
//   npm run create-admin -- you@example.com --create   creates the account if it doesn't, with a
//                                                      password you type (or one made for you)
//   npm run create-admin -- --list                     lists the admins
//   npm run create-admin -- you@example.com --remove   stops them being an admin (the account stays)
//
// The project is the one in .env.local (NEXT_PUBLIC_SUPABASE_URL), or SUPABASE_URL if set.
// Adding an admin needs the project's secret key (Dashboard → Project Settings → API keys:
// the secret key, or the legacy service_role key). Give it as SUPABASE_SECRET_KEY, or paste it
// when asked; it is never written to disk. Locally, `npx supabase status` shows it.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const list = args.includes('--list');
const create = args.includes('--create');
const remove = args.includes('--remove');
const email = args.find((a) => !a.startsWith('--'))?.trim().toLowerCase();
if (!list && !email?.includes('@')) {
  console.error('Usage: npm run create-admin -- <email> [--create | --remove]   or   npm run create-admin -- --list');
  process.exit(1);
}

function fromEnvFile(name) {
  try {
    const line = readFileSync('.env.local', 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
    return line?.slice(name.length + 1).trim();
  } catch {
    return undefined;
  }
}

/** Asks a question in the terminal; `hidden` doesn't echo what's typed. */
function ask(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) {
    console.error(`${question.trim()} (no terminal to ask in: set it in the environment instead)`);
    process.exit(1);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => rl.output.write(s.startsWith(question) ? s : '');
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    }),
  );
}

const url = (process.env.SUPABASE_URL || fromEnvFile('NEXT_PUBLIC_SUPABASE_URL') || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(url)) {
  console.error('No project URL: set NEXT_PUBLIC_SUPABASE_URL in .env.local, or SUPABASE_URL.');
  process.exit(1);
}
const where = /127\.0\.0\.1|localhost/.test(url) ? 'the LOCAL stack' : `the hosted project (${new URL(url).hostname})`;
console.log(`Project: ${where}`);

const fromEnv = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const key = (fromEnv || (await ask('Secret key (service role), not shown as you paste: ', { hidden: true }))).replace(/\s+/g, '');
if (!key) {
  console.error('No key was entered. Paste the secret key and press Enter, or run with SUPABASE_SECRET_KEY=... in front.');
  process.exit(1);
}
if (key.startsWith('sb_publishable_')) {
  console.error('That is the publishable key. Use the secret key (or the legacy service_role key) from Project Settings → API keys.');
  process.exit(1);
}
// Show enough to tell which key it read, never the whole key.
console.log(`Using the key ${key.slice(0, 10)}…${key.slice(-4)} (${key.length} characters).`);

async function call(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  // Legacy keys are JWTs and go in Authorization too; new sb_secret_ keys only as apikey.
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${url}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }).catch((e) => {
    console.error(`Couldn't reach ${url}: ${e.message}`);
    process.exit(1);
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (res.status === 401 || res.status === 403) {
    console.error('The project refused the key. Use the secret (service role) key, not the publishable one.');
    process.exit(1);
  }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  return data;
}

/** Every account, a page at a time (the admin API can't look one up by email). */
async function allUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const data = await call(`/auth/v1/admin/users?page=${page}&per_page=1000`);
    const batch = data?.users ?? [];
    users.push(...batch);
    if (batch.length < 1000) return users;
  }
}

try {
  if (list) {
    const admins = await call('/rest/v1/admins?select=user_id,created_at&order=created_at');
    const users = await allUsers();
    const byId = new Map(users.map((u) => [u.id, u.email]));
    if (admins.length === 0) console.log('No admins yet.');
    for (const a of admins) console.log(`${byId.get(a.user_id) ?? a.user_id}  (since ${a.created_at.slice(0, 10)})`);
    process.exit(0);
  }

  let user = (await allUsers()).find((u) => u.email?.toLowerCase() === email);
  if (remove) {
    if (!user) {
      console.error(`No account for ${email}.`);
      process.exit(1);
    }
    const admins = await call('/rest/v1/admins?select=user_id');
    if (!admins.some((a) => a.user_id === user.id)) {
      console.log(`${email} isn't an admin.`);
      process.exit(0);
    }
    if (admins.length === 1) {
      console.error(`${email} is the only admin. Make another one first, so someone can still sign in to the console.`);
      process.exit(1);
    }
    await call(`/rest/v1/admins?user_id=eq.${user.id}`, { method: 'DELETE', prefer: 'return=minimal' });
    console.log(`${email} is no longer an admin. Their app account and shelf stay as they are.`);
    process.exit(0);
  }
  if (!user) {
    if (!create) {
      console.error(`No account for ${email}. Sign up in the app first, or run again with --create.`);
      process.exit(1);
    }
    let password = process.env.ADMIN_PASSWORD || (await ask('Password for the new account (empty: make one): ', { hidden: true }));
    const made = !password;
    if (made) password = randomBytes(12).toString('base64url');
    if (password.length < 8) {
      console.error('Use a password of at least 8 characters.');
      process.exit(1);
    }
    user = await call('/auth/v1/admin/users', { method: 'POST', body: { email, password, email_confirm: true } });
    console.log(`Created the account ${email}.`);
    if (made) console.log(`Its password: ${password}   (shown once; change it after signing in)`);
  }

  const existing = await call(`/rest/v1/admins?select=user_id&user_id=eq.${user.id}`);
  if (existing.length) {
    console.log(`${email} is already an admin.`);
  } else {
    await call('/rest/v1/admins', { method: 'POST', body: { user_id: user.id }, prefer: 'return=minimal' });
    console.log(`${email} is now an admin. Sign in to the console with their app email and password.`);
  }
} catch (e) {
  if (/admins/.test(e.message) && /404|PGRST/.test(e.message)) {
    console.error("The admins table isn't there: apply the migrations first (npx supabase db push in beauty-shelf).");
  } else {
    console.error(e.message);
  }
  process.exit(1);
}
