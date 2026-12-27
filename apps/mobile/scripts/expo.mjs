// Runs the Expo command line for this app with telemetry off and offline mode
// on (EXPO_NO_TELEMETRY=1, EXPO_OFFLINE=1): no Expo account, no calls to
// Expo's servers. Used by `npm run mobile` (expo start) and the bundle check
// (expo export). Spawns node directly, no shell.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(app, 'package.json'));
const cli = path.join(path.dirname(require.resolve('expo/package.json')), 'bin', 'cli');

const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], {
  cwd: app,
  stdio: 'inherit',
  env: { ...process.env, EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
});
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
