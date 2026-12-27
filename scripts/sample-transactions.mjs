#!/usr/bin/env node
// Sample transactions for testing (2026-12-26), run by the user:
//
//   node scripts/sample-transactions.mjs           adds 30 samples over the last 10 days
//   node scripts/sample-transactions.mjs --remove  deletes every sample again
//
// It asks for your email (or username) and your password (or 6-digit PIN) in
// this window; the password is not shown while you type, and neither it nor
// the sign-in token is ever printed or saved. It signs in through the API's
// normal sign-in and adds or deletes through the normal sync, so the API
// checks everything as for the apps. Every sample's note starts with
// "[sample]"; --remove deletes only those.
//
// The API address: NAMI_API_URL, else http://127.0.0.1:8787 (start the API
// first: npm run api).
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { HIDDEN_INPUT_MESSAGE, SAMPLE_PREFIX, addSamples, hiddenKeys, loginBody, passwordInput, removeSamples } from './sample-lib.mjs';

const base = (process.env.NAMI_API_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const remove = process.argv.includes('--remove');

/** How the password can be read here: hidden in a terminal, refused where it would show, a line when piped. */
const how = passwordInput(stdin.isTTY, stdout.isTTY, process.env);

/** Piped in: one reader for every line, so two prompts get two lines (a reader per prompt would drop the second). */
let piped = null;
async function nextLine(question) {
  stdout.write(question);
  if (!piped) piped = createInterface({ input: stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
  const r = await piped.next();
  return r.done ? '' : r.value;
}

/** A line typed in this window (the email or username, trimmed). */
async function ask(question) {
  if (how === 'line') return (await nextLine(question)).trim();
  const rl = createInterface({ input: stdin, output: stdout });
  return new Promise((resolve) => rl.question(question, (answer) => (rl.close(), resolve(answer.trim()))));
}

/** The password typed in this window, not shown, and never changed (spaces kept). */
function askHidden(question) {
  if (how === 'line') return nextLine(question); // both piped: no screen to show it on
  return new Promise((resolve) => {
    stdout.write(question);
    let typed = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      const r = hiddenKeys(typed, chunk);
      typed = r.typed;
      if (!r.done && !r.cancel) return;
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stdout.write('\n');
      if (r.cancel) process.exit(130);
      resolve(typed);
    };
    stdin.on('data', onData);
  });
}

/** One API call; errors carry the API's message, never the token. */
function client(token) {
  return async (method, path, body) => {
    let res;
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(`Can't reach NAMI at ${base}. Start the API (npm run api), or set NAMI_API_URL.`);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) throw new Error(data && typeof data.message === 'string' ? data.message : `NAMI answered with an error (${res.status}).`);
    return data;
  };
}

async function main() {
  // The typed password could show here (see passwordInput): stop before asking anything.
  if (how === 'refuse') throw new Error(HIDDEN_INPUT_MESSAGE);
  console.log(remove ? `Delete every NAMI transaction whose note starts with "${SAMPLE_PREFIX}".` : 'Add 30 sample transactions to NAMI (the last 10 days).');
  console.log(`Server: ${base}`);
  const identifier = await ask('Email or username: ');
  const secret = await askHidden('Password or 6-digit PIN (not shown): ');
  if (!identifier || !secret) throw new Error('Both are needed.');
  const signed = await client(null)('POST', '/auth/login', loginBody(identifier, secret));
  const request = client(signed.access_token);
  if (remove) {
    const r = await removeSamples(request, signed.user);
    console.log(r.removed === 0 && r.problems.length === 0 ? 'No sample transactions found.' : `Deleted ${r.removed} sample transaction${r.removed === 1 ? '' : 's'}.`);
    if (r.problems.length) console.log(`${r.problems.length} could not be deleted (changed meanwhile); run --remove again.`);
  } else {
    const r = await addSamples(request, signed.user);
    console.log(`Added ${r.added} sample transactions to "${r.wallet}", from ${r.from} to ${r.to}.`);
    if (r.problems.length) console.log(`${r.problems.length} were not added: ${r.problems[0].message ?? r.problems[0].status}`);
    console.log('Open Transactions and press Ctrl+F5. To delete them again: node scripts/sample-transactions.mjs --remove');
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
