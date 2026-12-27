// Runs all checks against a fresh single-file build and fails if one of them fails: npm run check
// They run on this machine only. GitHub just builds and publishes the game.
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const html = pathToFileURL('dist/zoo-park-warfare.html').href;

const run = (...args) => new Promise(resolve => {
  const start = performance.now();
  execFile(process.execPath, args, (error, stdout, stderr) => {
    console.log(`${error ? 'FAIL' : 'PASS'} ${args[0]} (${Math.round((performance.now() - start) / 1000)} s)`);
    if (error) console.log(stdout + stderr);
    resolve(!error);
  });
});

if (!await run('tools/build-html.mjs')) process.exit(1);
const passed = await Promise.all([
  run('tools/chat-lines.mjs'),
  run('tools/check-audit-fixes.mjs'),
  run('tools/playtest.mjs', '--ci'),
  run('tools/events.mjs', 'gans', html),
]);
process.exitCode = passed.every(Boolean) ? 0 : 1;
