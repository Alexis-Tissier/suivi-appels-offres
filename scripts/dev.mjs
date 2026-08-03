import { spawn } from 'node:child_process';
import process from 'node:process';

const children = [];
const run = (command, args) => {
  const child = spawn(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  children.push(child);
  child.on('exit', (code) => {
    if (code && code !== 0) shutdown(code);
  });
  return child;
};

function shutdown(code = 0) {
  for (const child of children) {
    if (!child.killed) child.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('exit', () => children.forEach((child) => !child.killed && child.kill()));

run(process.execPath, ['server.mjs']);
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['exec', 'vite']);
