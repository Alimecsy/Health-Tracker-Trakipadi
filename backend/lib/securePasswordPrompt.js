const fs = require('fs');
const { execFileSync } = require('child_process');

/**
 * Hidden password entry for operator CLIs.
 *
 * Interactive (TTY) rules are strict:
 * - The original terminal state is captured and echo suppression must
 *   succeed BEFORE the prompt is shown or anything is read. If terminal
 *   control is unavailable or fails (`stty` missing/failing), the prompt
 *   aborts — no secret is ever read with echo on.
 * - The original terminal state is restored on normal completion, on
 *   error, and on SIGINT/SIGTERM/SIGHUP (the signal is re-raised after
 *   restoration so the process still terminates by that signal).
 *
 * Non-interactive stdin (piped input) is read line-wise without terminal
 * control; there is no terminal echo to leak into.
 */

class PasswordPromptError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'PasswordPromptError';
    this.code = code;
  }
}

const TERMINAL_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

function runStty(args, { capture = false } = {}) {
  return execFileSync('stty', args, {
    encoding: 'utf8',
    stdio: capture ? [0, 'pipe', 'inherit'] : 'inherit',
  });
}

function readLineFromFd() {
  const chunks = [];
  const buffer = Buffer.alloc(1);
  for (;;) {
    const bytesRead = fs.readSync(0, buffer, 0, 1, null);
    if (bytesRead === 0) break; // EOF
    const byte = buffer[0];
    if (byte === 10) break; // \n
    chunks.push(byte);
  }
  return Buffer.from(chunks).toString('utf8').replace(/\r$/, '');
}

function readLineInteractive() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;

    const cleanup = () => {
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdin.removeListener('error', onError);
      if (typeof process.stdin.pause === 'function') process.stdin.pause();
    };
    const finish = (settle, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      settle(value);
    };
    const onData = (chunk) => {
      chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      const newline = text.indexOf('\n');
      if (newline >= 0) {
        finish(resolve, text.slice(0, newline).replace(/\r$/, ''));
      }
    };
    const onEnd = () => {
      finish(resolve, Buffer.concat(chunks).toString('utf8').replace(/\r$/, ''));
    };
    const onError = (error) => finish(reject, error);

    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
    if (typeof process.stdin.resume === 'function') process.stdin.resume();
  });
}

async function promptSecret(label) {
  if (!process.stdin.isTTY) {
    return readLineFromFd();
  }

  let savedState;
  try {
    savedState = runStty(['-g'], { capture: true }).trim();
    if (!savedState) throw new Error('empty terminal state');
    runStty(['-echo']);
  } catch {
    throw new PasswordPromptError(
      'Interactive password entry is unavailable because terminal echo could not be disabled. Refusing to continue.',
      'echo_suppression_unavailable'
    );
  }

  let restored = false;
  const restoreTerminal = () => {
    if (restored) return;
    restored = true;
    try {
      runStty([savedState]);
    } catch {
      try {
        runStty(['echo']);
      } catch {
        // Best effort: the recorded state restore above is the primary path.
      }
    }
  };

  const onSignal = (signal) => {
    restoreTerminal();
    for (const name of TERMINAL_SIGNALS) process.removeListener(name, onSignal);
    process.kill(process.pid, signal);
  };
  for (const name of TERMINAL_SIGNALS) process.on(name, onSignal);
  const onExit = () => restoreTerminal();
  process.once('exit', onExit);

  try {
    process.stderr.write(label);
    return await readLineInteractive();
  } finally {
    for (const name of TERMINAL_SIGNALS) process.removeListener(name, onSignal);
    process.removeListener('exit', onExit);
    restoreTerminal();
    process.stderr.write('\n');
  }
}

module.exports = { promptSecret, PasswordPromptError };
