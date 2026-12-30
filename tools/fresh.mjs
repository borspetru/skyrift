// For play.bat: is the built game as new as its source? Exit code 0 yes, 1 build it, 2 install packages and build it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(root, ...p);
const time = (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
const newest = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((t, e) => Math.max(t, e.isDirectory() ? newest(path.join(dir, e.name)) : time(path.join(dir, e.name))), 0);

const built = time(at('dist', 'index.html'));
if (built && built >= Math.max(newest(at('src')), time(at('index.html')), time(at('package-lock.json')))) process.exit(0);
const { dependencies, devDependencies } = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'));
const installed = ([name, version]) => { try { return JSON.parse(fs.readFileSync(at('node_modules', name, 'package.json'), 'utf8')).version === version; } catch { return false; } };
process.exit([...Object.entries(dependencies), ['vite', devDependencies.vite]].every(installed) ? 1 : 2);
