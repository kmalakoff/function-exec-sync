import cp from 'child_process';
import fs from 'fs';
import mkdirp from 'mkdirp-classic';
import { supportsESM } from 'module-compat';
import path from 'path';
import suffix from 'temp-suffix';
import sleep from 'thread-sleep-compat';
import url from 'url';
import { existsSync, tmpdir } from './compat.ts';
import serialize from './serialize-javascript.ts';

const DEFAULT_SLEEP_MS = 100;
const NODES = ['node', 'node.exe', 'node.cmd'];
const isWindows = process.platform === 'win32' || /^(msys|cygwin)$/.test(process.env.OSTYPE ?? '');
// `node -e`, `node -p` and stdin scripts define require and __filename as globals, so a typeof check alone
// sends the ESM build down the CJS branch there; only the CJS build has module-scoped bindings that differ from the globals.
const __dirname = path.dirname(typeof __filename !== 'undefined' && __filename !== global.__filename ? __filename : url.fileURLToPath(import.meta.url));

// Worker paths:
// - ESM worker: can load ESM modules via import() on Node 12+
// - CJS worker: loads CJS modules only, works on Node 0.8+
const esmWorker = path.join(__dirname, '..', 'esm', 'workers', 'run-function.mjs');
const cjsWorker = path.join(__dirname, '..', 'cjs', 'workers', 'run-function.cjs');

import type { ExecWorkerOptions } from './types.ts';
import unlinkSafe from './unlink-safe.ts';

interface NodeJSEnv extends NodeJS.ProcessEnv {
  NODE_OPTIONS?: string;
}

export type * from './types.ts';
export default function functionExecSync(filePath: string, ...args: unknown[]): unknown;
export default function functionExecSync(options: ExecWorkerOptions, filePath: string, ...args: unknown[]): unknown;
export default function functionExecSync(options: ExecWorkerOptions | string, ...rest: unknown[]): unknown {
  let filePath: string | unknown[] | undefined = rest[0] as string | unknown[] | undefined;
  const args: unknown[] = rest.slice(1);
  if (typeof options === 'string') {
    args.unshift(filePath);
    filePath = options;
    options = {} as ExecWorkerOptions;
  }
  if (!filePath) throw new Error('function-exec-sync missing file');
  options = (options || {}) as ExecWorkerOptions;

  const env = { ...(options.env || process.env) } as NodeJSEnv;
  delete env.NODE_OPTIONS;
  const workerData = {
    filePath,
    args,
    callbacks: options.callbacks === undefined ? false : options.callbacks,
    env,
    cwd: options.cwd === undefined ? process.cwd() : options.cwd,
    moduleType: options.moduleType || 'auto',
    interop: options.interop || 'default',
  };

  const name = options.name === undefined ? 'function-exec-sync' : options.name;
  const temp = path.join(tmpdir(), name);
  const input = path.join(temp, suffix('input'));
  const output = path.join(temp, suffix('output'));
  const done = path.join(temp, suffix('done'));

  // store data to a file
  mkdirp.sync(path.dirname(input));
  fs.writeFileSync(input, serialize(workerData), 'utf8');
  unlinkSafe(output);

  // call the function
  const execPath = options.execPath || process.execPath;

  // only node
  if (NODES.indexOf(path.basename(execPath).toLowerCase()) < 0) throw new Error(`Expecting node executable. Received: ${path.basename(execPath)}`);

  // Select worker based on target Node:
  // - Same process (execPath === process.execPath): use ESM worker if current Node supports ESM
  // - Different Node version: use CJS worker for maximum compatibility (target may be old Node)
  const isSameNode = execPath === process.execPath;
  const worker = isSameNode && supportsESM() ? esmWorker : cjsWorker;

  // exec and start polling
  if (!cp.execFileSync) {
    const sleepMS = options.sleep === undefined ? DEFAULT_SLEEP_MS : options.sleep;
    let cmd = `"${execPath}" "${worker}" "${input}" "${output}"`;
    cmd += `${isWindows ? ' & ' : '; '}echo "done" > "${done}"`;
    cp.exec(cmd, { env });
    while (!existsSync(done)) {
      sleep(sleepMS);
    }
  } else {
    cp.execFileSync(execPath, [worker, input, output], { env });
  }
  unlinkSafe(input);
  unlinkSafe(done);

  // get data and clean up
  let res: { error?: Error | { message: string; [key: string]: unknown }; value: unknown };
  try {
    // biome-ignore lint/security/noGlobalEval: Serialize
    res = eval(`(${fs.readFileSync(output, 'utf8')})`);
    unlinkSafe(output);
  } catch (err) {
    throw new Error(`function-exec-sync: Error: ${(err as Error).message}. Function: ${filePath}. Exec path: ${execPath}`);
  }

  // throw error from the worker
  if (res.error) {
    if (res.error instanceof Error) throw res.error;
    const error = new Error(res.error.message);
    for (const key in res.error) (error as unknown as Record<string, unknown>)[key] = (res.error as unknown as Record<string, unknown>)[key];
    throw error;
  }
  // return the result
  return res.value;
}
