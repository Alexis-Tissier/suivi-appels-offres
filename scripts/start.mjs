import { spawn } from 'node:child_process';
import process from 'node:process';

const build = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { stdio: 'inherit', shell: process.platform === 'win32' });
build.on('exit', (code) => {
  if (code !== 0) process.exit(code || 1);
  const server = spawn(process.execPath, ['server.mjs'], { stdio: 'inherit' });
  server.on('exit', (serverCode) => process.exit(serverCode || 0));
});
