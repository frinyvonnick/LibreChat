import { after, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gitIn } from './snotra-upstream.mts';
import type { Git } from './snotra-upstream.mts';
import {
  conflictedFiles,
  readSdkVersion,
  readWatchState,
  watch,
} from './snotra-upstream-watch.mts';
import type { WatchState } from './snotra-upstream-watch.mts';

const SDK_LOCK = (version: string): string =>
  JSON.stringify({ packages: { 'node_modules/@librechat/agents': { version } } }, null, 2);

/** A throwaway repository with its run helper and a commit helper. */
function repository(root: string): {
  git: Git;
  run: (args: string[]) => string;
  commit: (message: string, files: Record<string, string>) => string;
} {
  const git = gitIn(root);
  const run = (args: string[]): string => {
    const result = git(args);
    assert.ok(result.ok, `git ${args.join(' ')}: ${result.err}`);
    return result.out.trim();
  };
  const commit = (message: string, files: Record<string, string>): string => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
      run(['add', name]);
    }
    run(['commit', '-q', '-m', message]);
    return run(['rev-parse', 'HEAD']);
  };
  return { git, run, commit };
}

/**
 * An upstream repository (the remote, reached by its path: no network) and a
 * fork cloned from it, whose branch snotra-next changes client.js and server.js.
 */
function repositories() {
  const scratch = mkdtempSync(join(tmpdir(), 'snotra-watch-'));
  after(() => rmSync(scratch, { recursive: true, force: true }));
  const upstreamRoot = join(scratch, 'upstream');
  const forkRoot = join(scratch, 'fork');
  mkdirSync(upstreamRoot);
  const upstream = repository(upstreamRoot);
  upstream.run(['init', '-q', '-b', 'main']);
  for (const [key, value] of [
    ['user.name', 'Upstream'],
    ['user.email', 'upstream@example.invalid'],
    ['commit.gpgsign', 'false'],
  ]) {
    upstream.run(['config', key, value]);
  }
  upstream.commit('base', {
    'client.js': 'a\nb\nc\n',
    'server.js': 'a\nb\nc\n',
    'other.js': 'a\n',
    'package-lock.json': SDK_LOCK('4.2.31'),
  });
  const clone = gitIn(scratch)(['clone', '-q', upstreamRoot, forkRoot]);
  assert.ok(clone.ok, clone.err);
  const fork = repository(forkRoot);
  for (const [key, value] of [
    ['user.name', 'Fork'],
    ['user.email', 'fork@example.invalid'],
    ['commit.gpgsign', 'false'],
  ]) {
    fork.run(['config', key, value]);
  }
  fork.run(['checkout', '-q', '-b', 'snotra-next']);
  fork.commit('feat(snotra): x\n\nSnotra-Feature: x', {
    'client.js': 'a\nfork\nc\n',
    'server.js': 'a\nfork\nc\n',
  });
  return { scratch, upstreamRoot, upstream, fork };
}

const options = (upstreamRoot: string) => ({
  upstream: upstreamRoot,
  branch: 'snotra-next',
  commitsPerFile: 10,
});

test('lists the files a merge of upstream main would leave in conflict, without touching the worktree', () => {
  const { upstreamRoot, upstream, fork } = repositories();
  upstream.commit('change client', { 'client.js': 'a\nupstream\nc\n' });
  fork.run(['fetch', '-q', upstreamRoot, '+refs/heads/main:refs/remotes/upstream/main']);
  assert.deepEqual(conflictedFiles(fork.git, 'snotra-next', 'refs/remotes/upstream/main'), [
    'client.js',
  ]);
  assert.equal(fork.run(['status', '--porcelain']), '');
});

test('reads the SDK version the lock file of a commit pins', () => {
  const { fork } = repositories();
  assert.equal(readSdkVersion(fork.git, 'snotra-next'), '4.2.31');
});

test('first night: reports every conflict with the upstream commits that touched it', () => {
  const { upstreamRoot, upstream, fork } = repositories();
  const touched = upstream.commit('🔧 fix: client', { 'client.js': 'a\nupstream\nc\n' });
  upstream.commit('docs: other', { 'other.js': 'b\n' });
  const result = watch(fork.git, options(upstreamRoot), null, '2026-12-23');
  assert.deepEqual(result.state.conflicts, ['client.js']);
  assert.equal(result.state.sdk.upstream, '4.2.31');
  assert.ok(result.report, 'a first night always reports');
  assert.match(result.report, /## Nouveaux fichiers en conflit \(1\)/);
  assert.match(
    result.report,
    new RegExp(`- \`client.js\`\\n  - \`${touched.slice(0, 9)}\` 🔧 fix: client`),
  );
  assert.doesNotMatch(result.report, /docs: other/);
});

test('a night where nothing changes writes no report', () => {
  const { upstreamRoot, upstream, fork } = repositories();
  upstream.commit('fix: client', { 'client.js': 'a\nupstream\nc\n' });
  const first = watch(fork.git, options(upstreamRoot), null, '2026-12-23');
  upstream.commit('docs: other', { 'other.js': 'b\n' });
  const second = watch(fork.git, options(upstreamRoot), first.state, '2026-12-24');
  assert.equal(second.report, null);
  assert.deepEqual(second.state.conflicts, ['client.js']);
  assert.notEqual(second.state.upstream, first.state.upstream);
});

test('a new conflict is named with the upstream commits of the night only; a gone one is said', () => {
  const { upstreamRoot, upstream, fork } = repositories();
  upstream.commit('fix: client', { 'client.js': 'a\nupstream\nc\n' });
  const first = watch(fork.git, options(upstreamRoot), null, '2026-12-23');
  const night = upstream.commit('feat: server', { 'server.js': 'a\nnight\nc\n' });
  fork.commit('fix(snotra): take upstream client\n\nSnotra-Feature: x', {
    'client.js': 'a\nupstream\nc\n',
  });
  const second = watch(fork.git, options(upstreamRoot), first.state, '2026-12-24');
  assert.deepEqual(second.state.conflicts, ['server.js']);
  assert.ok(second.report);
  assert.match(
    second.report,
    new RegExp(`- \`server.js\`\\n  - \`${night.slice(0, 9)}\` feat: server\\n`),
  );
  assert.match(second.report, /## Plus en conflit \(1\)\n\n- `client.js`/);
  assert.doesNotMatch(second.report, /fix: client/);
});

test('a new SDK version pinned by upstream is reported, even without a new conflict', () => {
  const { upstreamRoot, upstream, fork } = repositories();
  const first = watch(fork.git, options(upstreamRoot), null, '2026-12-23');
  assert.deepEqual(first.state.conflicts, []);
  upstream.commit('chore: bump agents', { 'package-lock.json': SDK_LOCK('4.2.40') });
  const second = watch(fork.git, options(upstreamRoot), first.state, '2026-12-24');
  assert.equal(second.state.sdk.upstream, '4.2.40');
  assert.ok(second.report);
  assert.match(
    second.report,
    /`@librechat\/agents` : l’amont épingle 4\.2\.40 \(avant : 4\.2\.31\), la branche 4\.2\.31/,
  );
});

test('a previous state whose upstream commit is unknown here still compares the conflict lists', () => {
  const { upstreamRoot, fork } = repositories();
  const stale: WatchState = {
    upstream: '1234567890123456789012345678901234567890',
    branch: '1234567890123456789012345678901234567890',
    conflicts: ['client.js'],
    sdk: { upstream: '4.2.31', branch: '4.2.31' },
  };
  const result = watch(fork.git, options(upstreamRoot), stale, '2026-12-23');
  assert.deepEqual(result.state.conflicts, []);
  assert.ok(result.report);
  assert.match(result.report, /## Plus en conflit \(1\)/);
});

test('a lock file that exists but cannot be read stops the run instead of reading as no SDK', () => {
  const git: Git = (args) =>
    args[0] === 'cat-file'
      ? { ok: true, out: '', err: '' }
      : { ok: false, out: '', err: 'spawnSync git ENOBUFS' };
  assert.throws(() => readSdkVersion(git, 'snotra-next'), /ENOBUFS/);
});

test('reads a lock file larger than the default output buffer of a child process', () => {
  const { fork } = repositories();
  const padding = 'x'.repeat(2 * 1024 * 1024);
  fork.commit('chore: big lock', {
    'package-lock.json': JSON.stringify({
      padding,
      packages: { 'node_modules/@librechat/agents': { version: '4.2.32' } },
    }),
  });
  assert.equal(readSdkVersion(fork.git, 'snotra-next'), '4.2.32');
});

test('reads the state of the previous night, and names an unreadable one instead of guessing', () => {
  const sha = '1234567890123456789012345678901234567890';
  const good = {
    upstream: sha,
    branch: sha,
    conflicts: ['client.js'],
    sdk: { upstream: '4.2.31', branch: null },
  };
  assert.deepEqual(readWatchState(JSON.stringify(good), 'state.json'), good);
  assert.throws(
    () => readWatchState('{not json', 'state.json'),
    /^Error: état de la veille illisible \(state\.json\) : JSON invalide/,
  );
  for (const bad of [
    { ...good, upstream: 'main' },
    { ...good, branch: undefined },
    { ...good, conflicts: 'client.js' },
    { ...good, conflicts: [1] },
    { ...good, sdk: { upstream: 4 } },
    [],
  ]) {
    assert.throws(
      () => readWatchState(JSON.stringify(bad), 'state.json'),
      /^Error: état de la veille illisible \(state\.json\) : /,
    );
  }
});
