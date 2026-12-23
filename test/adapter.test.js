import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, readFile, readdir, symlink, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename, parse } from 'node:path'
import { DataLadAdapter as RealAdapter } from '../src/datalad/adapter.js'
import { skipUnlessSymlinks } from './helpers-symlink.js'

// These tests pin each command's own git and datalad calls with a fake runner. The analysis gate in front of them
// is tested with real git in analysis-guard-real-git.test.js.
class DataLadAdapter extends RealAdapter {
  constructor(options) {
    super({ analysisGate: async () => null, sendCheck: async () => null, runWatch: async () => async () => null, ...options })
  }
}

class FakeRunner {
  constructor() {
    this.responses = new Map()
    this.calls = []
  }

  set(command, args, response) {
    this.responses.set(this.#key(command, args), response)
  }

  async run(command, args = [], options = {}) {
    this.calls.push({ command, args, options })
    const mocked = this.responses.get(this.#key(command, args))
    if (mocked) {
      return {
        command,
        args,
        exitCode: 0,
        stdout: '',
        stderr: '',
        failed: false,
        ...mocked
      }
    }

    return {
      command,
      args,
      exitCode: 127,
      stdout: '',
      stderr: `unmocked command: ${command}`,
      failed: true
    }
  }

  #key(command, args) {
    return `${command}::${args.join(' ')}`
  }
}

test('checkEnvironment reports missing tools', async () => {
  const runner = new FakeRunner()
  runner.set('python3', ['--version'], {
    exitCode: 0,
    stdout: 'Python 3.11.0\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['--version'], {
    exitCode: 127,
    stdout: '',
    stderr: 'command not found: datalad',
    failed: true
  })
  runner.set('git', ['annex', 'version'], {
    exitCode: 127,
    stdout: '',
    stderr: 'git: annex is not a git command',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const diagnostics = await adapter.checkEnvironment()

  assert.equal(diagnostics.supported, false)
  assert.equal(diagnostics.python.available, true)
  assert.equal(diagnostics.datalad.available, false)
  assert.equal(diagnostics.gitAnnex.available, false)
  assert.deepEqual(
    diagnostics.issues.map((issue) => issue.code).sort(),
    ['DATALAD_MISSING', 'GIT_ANNEX_MISSING']
  )
  assert.equal(diagnostics.report.severity, 'warning')
  assert.equal(diagnostics.report.recoverySteps.length, 2)
})

test('checkEnvironment builds info report when all required tools are available', async () => {
  const runner = new FakeRunner()
  runner.set('python3', ['--version'], {
    exitCode: 0,
    stdout: 'Python 3.12.2\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['--version'], {
    exitCode: 0,
    stdout: 'datalad 1.1.4\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['annex', 'version'], {
    exitCode: 0,
    stdout: 'git-annex version: 10.20240129\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const diagnostics = await adapter.checkEnvironment()

  assert.equal(diagnostics.supported, true)
  assert.equal(diagnostics.report.severity, 'info')
  assert.equal(diagnostics.report.recoverySteps.length, 0)
})

test('checkEnvironment falls back to python when python3 is unavailable', async () => {
  const runner = new FakeRunner()
  runner.set('python3', ['--version'], {
    exitCode: 127,
    stdout: '',
    stderr: 'command not found: python3',
    failed: true
  })
  runner.set('python', ['--version'], {
    exitCode: 0,
    stdout: 'Python 3.10.14\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['--version'], {
    exitCode: 0,
    stdout: 'datalad 1.1.4\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['annex', 'version'], {
    exitCode: 0,
    stdout: 'git-annex version: 10.20240129\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const diagnostics = await adapter.checkEnvironment()

  assert.equal(diagnostics.supported, true)
  assert.equal(diagnostics.python.available, true)
  assert.equal(diagnostics.python.version, 'Python 3.10.14')
  assert.equal(diagnostics.report.recoverySteps.length, 0)
})

test('detectProject returns git classification when no datalad metadata exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-git-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['-C', root, 'status', '--dataset', '.', '--json'], {
    exitCode: 1,
    stdout: '',
    stderr: 'NoDatasetFound: no dataset found at this location',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const project = await adapter.detectProject(root)

  assert.equal(project.classification, 'git')
})

test('detectProject returns superdataset when datalad metadata and subdatasets exist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-super-'))
  await mkdir(join(root, '.datalad'), { recursive: true })
  await writeFile(join(root, '.datalad', 'config'), '[datalad]\n')
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "inputs"]\n\tpath = inputs\n\turl = ../inputs.git\n'
  )

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['-C', root, 'status', '--dataset', '.', '--json'], {
    exitCode: 0,
    stdout: '{"status": "ok"}\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['-C', root, 'subdatasets', '--result-renderer', 'disabled'], {
    exitCode: 0,
    stdout: 'inputs\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const project = await adapter.detectProject(root)

  assert.equal(project.classification, 'superdataset')
})

test('detectProject never starts datalad: opening a project is decided from .datalad/config and .gitmodules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-nodatalad-'))
  await mkdir(join(root, '.datalad'), { recursive: true })
  await writeFile(join(root, '.datalad', 'config'), '[datalad]\n')
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { exitCode: 0, stdout: 'true\n', stderr: '', failed: false })

  const project = await new DataLadAdapter({ runner }).detectProject(root)

  assert.equal(project.classification, 'dataset')
  assert.deepEqual(runner.calls.filter((call) => call.command === 'datalad'), [])
})

test('detectProject: a plain git repository without .datalad/config is classified git', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-plaingit-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { exitCode: 0, stdout: 'true\n', stderr: '', failed: false })

  const project = await new DataLadAdapter({ runner }).detectProject(root)

  assert.equal(project.classification, 'git')
  assert.deepEqual(runner.calls.filter((call) => call.command === 'datalad'), [])
})

test('listDatasets returns root dataset and nested subdatasets from .gitmodules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-list-datasets-'))
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "inputs"]\n\tpath = inputs\n\turl = ../inputs.git\n' +
      '[submodule "derivatives"]\n\tpath = derivatives/fmriprep\n\turl = ../derivatives.git\n'
  )

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const datasets = await adapter.listDatasets(root)

  assert.equal(datasets.length, 3)
  assert.deepEqual(
    datasets.map((dataset) => dataset.relativePath),
    ['.', 'inputs', 'derivatives/fmriprep']
  )
})

test('listDatasets returns only root dataset when no .gitmodules exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-list-root-only-'))

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const datasets = await adapter.listDatasets(root)

  assert.equal(datasets.length, 1)
  assert.equal(datasets[0].relativePath, '.')
})

test('listDatasets ignores .gitmodules entries that escape the project directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-list-datasets-traversal-'))
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "evil-relative"]\n\tpath = ../../../../etc\n\turl = ../evil.git\n' +
      '[submodule "evil-absolute"]\n\tpath = /etc\n\turl = ../evil2.git\n' +
      '[submodule "legit"]\n\tpath = inputs\n\turl = ../inputs.git\n'
  )

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const datasets = await adapter.listDatasets(root)

  assert.deepEqual(
    datasets.map((dataset) => dataset.relativePath),
    ['.', 'inputs']
  )
})

test('listDatasets recurses into subdatasets to find nested-within-nested datasets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-list-datasets-deep-'))
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "sub"]\n\tpath = sub\n\turl = ../sub.git\n'
  )

  const subPath = join(root, 'sub')
  await mkdir(subPath, { recursive: true })
  await writeFile(
    join(subPath, '.gitmodules'),
    '[submodule "subsub"]\n\tpath = subsub\n\turl = ../subsub.git\n'
  )

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const datasets = await adapter.listDatasets(root)

  assert.deepEqual(
    datasets.map((dataset) => dataset.relativePath),
    ['.', 'sub', 'sub/subsub']
  )
  assert.equal(datasets[2].path, join(root, 'sub', 'subsub'))
})

test('ignoreOsNoiseFiles writes OS noise patterns to .git/info/exclude for the root dataset', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-os-noise-'))

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--git-dir'], {
    exitCode: 0,
    stdout: '.git\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const results = await adapter.ignoreOsNoiseFiles(root)

  assert.deepEqual(results, [{ datasetPath: root, added: true }])
  const content = await readFile(join(root, '.git', 'info', 'exclude'), 'utf8')
  assert.match(content, /^\.DS_Store$/m)
  assert.match(content, /^\._\*$/m)
  assert.match(content, /^Thumbs\.db$/m)
  assert.match(content, /^desktop\.ini$/m)
  assert.match(content, /^~\$\*$/m) // Office lock files
})

test('ignoreOsNoiseFiles is idempotent and preserves pre-existing custom exclude entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-os-noise-idempotent-'))
  await mkdir(join(root, '.git', 'info'), { recursive: true })
  await writeFile(join(root, '.git', 'info', 'exclude'), 'my-custom-pattern\n', 'utf8')

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--git-dir'], {
    exitCode: 0,
    stdout: '.git\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const first = await adapter.ignoreOsNoiseFiles(root)
  assert.deepEqual(first, [{ datasetPath: root, added: true }])

  const second = await adapter.ignoreOsNoiseFiles(root)
  assert.deepEqual(second, [{ datasetPath: root, added: false }])

  const content = await readFile(join(root, '.git', 'info', 'exclude'), 'utf8')
  assert.match(content, /^my-custom-pattern$/m)
  const dsStoreOccurrences = content.split('\n').filter((line) => line.trim() === '.DS_Store').length
  assert.equal(dsStoreOccurrences, 1)
})

test('ignoreOsNoiseFiles resolves a submodule dataset whose --git-dir is an absolute path outside its own folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-os-noise-submodule-'))
  await writeFile(join(root, '.gitmodules'), '[submodule "child"]\n\tpath = child\n\turl = ../child.git\n')
  const childPath = join(root, 'child')
  await mkdir(childPath, { recursive: true })
  const realGitDir = join(root, '.git', 'modules', 'child')

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--git-dir'], {
    exitCode: 0,
    stdout: '.git\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', childPath, 'rev-parse', '--git-dir'], {
    exitCode: 0,
    stdout: `${realGitDir}\n`,
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const results = await adapter.ignoreOsNoiseFiles(root)

  assert.deepEqual(results, [
    { datasetPath: root, added: true },
    { datasetPath: childPath, added: true }
  ])
  const content = await readFile(join(realGitDir, 'info', 'exclude'), 'utf8')
  assert.match(content, /^\.DS_Store$/m)
})

test('ignoreOsNoiseFiles returns an empty array for a nonexistent project without throwing', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const results = await adapter.ignoreOsNoiseFiles('/tmp/this-folder-does-not-exist-dlad-test')

  assert.deepEqual(results, [])
})

test('listBranches returns current branch and local branch names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-list-branches-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'branch', '--format=%(refname:short)'], {
    exitCode: 0,
    stdout: 'feature-z\nmain\nfeature-a\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'branch', '--show-current'], {
    exitCode: 0,
    stdout: 'main\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const branches = await adapter.listBranches(root)

  assert.equal(branches.currentBranch, 'main')
  assert.equal(branches.detachedHead, false)
  assert.deepEqual(branches.branches, ['feature-a', 'feature-z', 'main'])
})

test('runCommand routes save through curated datalad invocation', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=checkpoint', '--', 'results.csv'], {
    exitCode: 0,
    stdout: 'save ok\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('save', {
    projectPath: '/tmp/project',
    message: 'checkpoint',
    paths: ['results.csv']
  })

  assert.equal(result.ok, true)
  assert.equal(runner.calls.filter((call) => call.command === 'datalad').length, 1)
  assert.deepEqual(runner.calls.at(-1).args, ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=checkpoint', '--', 'results.csv'])
  assert.deepEqual(result.warnings, [])
})

test('runCommand builds a safe save invocation even when the message looks like a CLI flag', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=--amend'], {
    exitCode: 0,
    stdout: 'save ok\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('save', {
    projectPath: '/tmp/project',
    message: '--amend'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls.at(-1).args, ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=--amend'])
})

test('runCommand routes createBranch through curated git invocation', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'checkout', '-b', 'feature/new-ui'], {
    exitCode: 0,
    stdout: 'Switched to a new branch feature/new-ui\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createBranch', {
    projectPath: '/tmp/project',
    branchName: 'feature/new-ui'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'checkout', '-b', 'feature/new-ui'])
})

test('runCommand routes switchBranch through curated git invocation', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'checkout', 'main', '--'], {
    exitCode: 0,
    stdout: 'Switched to branch main\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('switchBranch', {
    projectPath: '/tmp/project',
    branchName: 'main'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'checkout', 'main', '--'])
})

test('runCommand returns non-fatal clone advisories from stderr output', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['install', '-r', '-s', 'https://example.org/ds.git', '--', '/tmp/ds'], {
    exitCode: 0,
    stdout: 'install(ok): /tmp/ds (dataset)\n',
    stderr:
      '[INFO] Remote origin not usable by git-annex; setting annex-ignore\n' +
      '[INFO] https://example.org/ds.git/config download failed: Not Found\n' +
      '[INFO] access to 1 dataset sibling s3-BACKUP not auto-enabled\n',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('cloneInstall', {
    source: 'https://example.org/ds.git',
    targetPath: '/tmp/ds'
  })

  assert.equal(result.ok, true)
  assert.equal(result.warnings.length, 3)
  assert.deepEqual(
    result.warnings.map((warning) => warning.code),
    ['ORIGIN_NOT_ANNEX_REMOTE', 'REMOTE_CONFIG_NOT_FOUND', 'SIBLING_NOT_AUTO_ENABLED']
  )
})

test('runCommand maps publish failure to researcher-facing remote message', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'push', '-r'], {
    exitCode: 1,
    stdout: '',
    stderr: 'No configured push target for this dataset',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('push', { projectPath: '/tmp/project' })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'REMOTE_MISSING')
})

test('runCommand rejects invalid request shape before shell execution', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(
    adapter.runCommand('save', {
      projectPath: '/tmp/project',
      message: 'msg',
      paths: 'results.csv'
    }),
    /paths must be an array/
  )

  assert.equal(runner.calls.length, 0)
})

test('runCommand rejects branch names that would be parsed as flags', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(
    adapter.runCommand('createBranch', {
      projectPath: '/tmp/project',
      branchName: '--orphan'
    }),
    /branchName cannot start with -/
  )

  assert.equal(runner.calls.length, 0)
})

test('getLastCommit returns latest commit metadata for git projects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-last-commit-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'log', '-1', '--format=%ct%x00%h%x00%s%x00%B', '--invert-grep', '--grep=^git-annex adjusted branch$'], {
    exitCode: 0,
    stdout: '1716200000\u0000a1b2c3d\u0000checkpoint\u0000checkpoint\n\nwith details\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const commit = await adapter.getLastCommit(root)

  assert.equal(commit.hasCommit, true)
  assert.equal(commit.timestamp, 1716200000)
  assert.equal(commit.commitHash, 'a1b2c3d')
  assert.equal(commit.subject, 'checkpoint')
  assert.equal(commit.message, 'checkpoint\n\nwith details')
})

test('getLastCommit returns no-commits when repository has no history yet', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-last-empty-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'log', '-1', '--format=%ct%x00%h%x00%s%x00%B', '--invert-grep', '--grep=^git-annex adjusted branch$'], {
    exitCode: 128,
    stdout: '',
    stderr: 'fatal: your current branch main does not have any commits yet',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const commit = await adapter.getLastCommit(root)

  assert.equal(commit.hasCommit, false)
  assert.equal(commit.reason, 'no-commits')
})

test('getWorkingTreeStatus returns clean state when no changes exist', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-status-clean-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all'], {
    exitCode: 0,
    stdout: '',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const status = await adapter.getWorkingTreeStatus(root)

  assert.equal(status.clean, true)
  assert.equal(status.totalChanged, 0)
  assert.equal(status.stagedCount, 0)
  assert.equal(status.unstagedCount, 0)
  assert.equal(status.untrackedCount, 0)
  assert.equal(status.conflictCount, 0)
  assert.deepEqual(status.files, [])
})

test('getWorkingTreeStatus parses staged, unstaged, untracked, and conflict changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-status-mixed-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all'], {
    exitCode: 0,
    stdout: 'M  notes.md\n M analysis.py\n?? raw/new.csv\nUU conflict.txt\nR  old.txt -> renamed.txt\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const status = await adapter.getWorkingTreeStatus(root)

  assert.equal(status.clean, false)
  assert.equal(status.totalChanged, 5)
  assert.equal(status.stagedCount, 3)
  assert.equal(status.unstagedCount, 2)
  assert.equal(status.untrackedCount, 1)
  assert.equal(status.conflictCount, 1)

  const renamed = status.files.find((entry) => entry.path === 'renamed.txt')
  assert.equal(renamed?.status, 'renamed')
  assert.equal(renamed?.staged, true)

  const conflict = status.files.find((entry) => entry.path === 'conflict.txt')
  assert.equal(conflict?.conflicted, true)
  assert.equal(conflict?.status, 'conflict')
})

test('getWorkingTreeStatus normalizes Windows separators from porcelain output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-status-windows-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all'], {
    exitCode: 0,
    stdout: 'R  inputs\\old.csv -> inputs\\renamed.csv\n?? raw\\new.csv\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const status = await adapter.getWorkingTreeStatus(root)

  assert.deepEqual(
    status.files.map((entry) => entry.path),
    ['inputs/renamed.csv', 'raw/new.csv']
  )
})

test('getWorkingTreeStatus exposes nested file changes for modified submodules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-status-submodule-'))
  const subPath = join(root, 'sub-053')
  await mkdir(subPath, { recursive: true })
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "sub-053"]\n\tpath = sub-053\n\turl = ../sub-053.git\n'
  )

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all'], {
    exitCode: 0,
    stdout: ' M sub-053\n',
    stderr: '',
    failed: false
  })
  runner.set(
    'git',
    ['-C', subPath, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all'],
    {
      exitCode: 0,
      stdout: ' M data/results.csv\n?? data/new-file.txt\n',
      stderr: '',
      failed: false
    }
  )

  const adapter = new DataLadAdapter({ runner })
  const status = await adapter.getWorkingTreeStatus(root)

  const submodule = status.files.find((entry) => entry.path === 'sub-053')
  assert.equal(submodule?.isSubmodule, true)
  assert.deepEqual(
    submodule?.nestedFiles.map((entry) => entry.path),
    ['sub-053/data/new-file.txt', 'sub-053/data/results.csv']
  )
  assert.equal(submodule?.nestedFiles.find((entry) => entry.path === 'sub-053/data/results.csv')?.status, 'modified')
})

test('readGitignore reports missing file without error', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-gitignore-missing-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.readGitignore(root, '.')

  assert.equal(result.exists, false)
  assert.equal(result.content, '')
})

test('addIgnorePatterns creates a new .gitignore and skips already-present patterns', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-gitignore-add-'))
  const subPath = join(root, 'sub-053')
  await mkdir(subPath, { recursive: true })
  await writeFile(join(subPath, '.gitignore'), '.DS_Store\n')

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const results = await adapter.addIgnorePatterns(root, ['.', 'sub-053'], ['.DS_Store', 'Thumbs.db'])

  const rootResult = results.find((entry) => entry.relativeDatasetPath === '.')
  assert.deepEqual(rootResult.addedPatterns, ['.DS_Store', 'Thumbs.db'])
  assert.equal(await readFile(join(root, '.gitignore'), 'utf8'), '.DS_Store\nThumbs.db\n')

  const subResult = results.find((entry) => entry.relativeDatasetPath === 'sub-053')
  assert.deepEqual(subResult.addedPatterns, ['Thumbs.db'])
  assert.equal(await readFile(join(subPath, '.gitignore'), 'utf8'), '.DS_Store\nThumbs.db\n')
})

test('clearRepositoryLock removes a leftover .git/index.lock file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-lock-'))
  await mkdir(join(root, '.git'), { recursive: true })
  await writeFile(join(root, '.git', 'index.lock'), '')

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.clearRepositoryLock(root)

  assert.equal(result.removed, true)
  await assert.rejects(readFile(join(root, '.git', 'index.lock')))
})

test('clearRepositoryLock is a no-op when there is no lock file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-lock-none-'))
  await mkdir(join(root, '.git'), { recursive: true })

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.clearRepositoryLock(root)

  assert.equal(result.removed, false)
})

test('listRecentCommits returns commit metadata in log order', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-history-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'log', '-n', '2', '--format=%ct%x00%h%x00%an%x00%s%x00%D', '--invert-grep', '--grep=^git-annex adjusted branch$'], {
    exitCode: 0,
    stdout: '1716200000\u0000a1b2c3d\u0000Ada Lovelace\u0000Save figures\n1716100000\u0000d4e5f6g\u0000Grace Hopper\u0000Initial import\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const history = await adapter.listRecentCommits(root, { limit: 2 })

  assert.equal(history.commits.length, 2)
  assert.deepEqual(history.commits[0], {
    timestamp: 1716200000,
    commitHash: 'a1b2c3d',
    author: 'Ada Lovelace',
    subject: 'Save figures',
    tags: []
  })
})

test('listRecentCommits returns empty list when repository has no commits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-history-empty-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'log', '-n', '20', '--format=%ct%x00%h%x00%an%x00%s%x00%D', '--invert-grep', '--grep=^git-annex adjusted branch$'], {
    exitCode: 128,
    stdout: '',
    stderr: 'fatal: your current branch main has no commits yet',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const history = await adapter.listRecentCommits(root)

  assert.deepEqual(history.commits, [])
})

test('getProjectHealth reports ahead/behind and missing annex content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-health-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], {
    exitCode: 0,
    stdout: 'origin/main\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-list', '--left-right', '--count', 'origin/main...HEAD'], {
    exitCode: 0,
    stdout: '2\t1\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'remote', 'get-url', 'origin'], {
    exitCode: 0,
    stdout: 'git@example.org:lab/study.git\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in', 'here'], {
    exitCode: 0,
    stdout: 'rawdata/scan1.nii.gz\nrawdata/scan2.nii.gz\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const health = await adapter.getProjectHealth(root)

  assert.equal(health.hasUpstream, true)
  assert.equal(health.upstream, 'origin/main')
  assert.equal(health.behind, 2)
  assert.equal(health.ahead, 1)
  assert.equal(health.remoteUrl, 'git@example.org:lab/study.git')
  assert.equal(health.annexSupported, true)
  assert.equal(health.missingContentCount, 2)
})

test('getProjectHealth tolerates a remote URL lookup failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-health-noremoteurl-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], {
    exitCode: 0,
    stdout: 'origin/main\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'remote', 'get-url', 'origin'], {
    exitCode: 1,
    stdout: '',
    stderr: "fatal: No such remote 'origin'",
    failed: true
  })
  runner.set('git', ['-C', root, 'rev-list', '--left-right', '--count', 'origin/main...HEAD'], {
    exitCode: 0,
    stdout: '0\t0\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in', 'here'], {
    exitCode: 1,
    stdout: '',
    stderr: 'git-annex is not initialized in this repository',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const health = await adapter.getProjectHealth(root)

  assert.equal(health.hasUpstream, true)
  assert.equal(health.upstream, 'origin/main')
  assert.equal(health.remoteUrl, null)
})

test('getProjectHealth degrades gracefully without an upstream or git-annex', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-health-bare-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], {
    exitCode: 128,
    stdout: '',
    stderr: 'fatal: no upstream configured for branch main',
    failed: true
  })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in', 'here'], {
    exitCode: 1,
    stdout: '',
    stderr: 'git-annex is not initialized in this repository',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const health = await adapter.getProjectHealth(root)

  assert.equal(health.hasUpstream, false)
  assert.equal(health.ahead, null)
  assert.equal(health.behind, null)
  assert.equal(health.annexSupported, false)
  assert.equal(health.missingContentCount, null)
})

test('runCommand routes get without explicit paths to datalad get on the whole dataset', async () => {
  const runner = new FakeRunner()
  // a bare `datalad get` is rejected by DataLad 1.6 ("Neither dataset nor target path(s) provided")
  runner.set('datalad', ['-C', '/tmp/project', 'get', '-d', '.', '-r', '.'], {
    exitCode: 0,
    stdout: 'get ok\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('get', { projectPath: '/tmp/project' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'get', '-d', '.', '-r', '.'])
})

test('runCommand fetches updates through datalad update, without letting it merge', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'config', '--get-regexp', '^remote\\..*\\.url$'], { exitCode: 1, failed: true }) // no server
  runner.set('datalad', ['-C', '/tmp/project', 'update'], {
    exitCode: 0,
    stdout: 'update ok\n',
    stderr: '',
    failed: false
  })

  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--show-toplevel', '--show-prefix'], { stdout: '/tmp/project\n\n' })
  runner.set('git', ['-C', '/tmp', 'rev-parse', '--show-toplevel', '--show-prefix'], { exitCode: 128, failed: true })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('update', { projectPath: '/tmp/project' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls.find((call) => call.command === 'datalad').args, ['-C', '/tmp/project', 'update'])
})

test('runCommand fetches the direct nested folders of a closed project too, so what comes in can be read', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'config', '--get-regexp', '^remote\\..*\\.url$'], { exitCode: 1, failed: true }) // no server
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--show-toplevel', '--show-prefix'], { stdout: '/tmp/project\n\n' })
  runner.set('git', ['-C', '/tmp', 'rev-parse', '--show-toplevel', '--show-prefix'], { exitCode: 128, failed: true })
  runner.set('git', ['-C', '/tmp/project', 'show', 'HEAD:project.json'], { stdout: JSON.stringify({ RawData: { Status: 'closed' } }) })
  runner.set('datalad', ['-C', '/tmp/project', 'update', '-r', '-R', '1'], { stdout: 'update ok\n' })

  const adapter = new DataLadAdapter({ runner, analysisGate: async () => null })
  const result = await adapter.runCommand('update', { projectPath: '/tmp/project' })

  assert.equal(result.ok, true, result.stderr)
  assert.deepEqual(runner.calls.find((call) => call.command === 'datalad').args, ['-C', '/tmp/project', 'update', '-r', '-R', '1'])
})

test('runCommand routes disconnectRemote through datalad siblings remove', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['siblings', 'remove', '-d', '/tmp/project', '-s', 'origin'], {
    exitCode: 0,
    stdout: '.: origin(?) [git]\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('disconnectRemote', { projectPath: '/tmp/project', remoteName: 'origin' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['siblings', 'remove', '-d', '/tmp/project', '-s', 'origin'])
  assert.deepEqual(runner.calls[0].options, { cwd: '/tmp/project' })
})

test('runCommand rejects a disconnectRemote remoteName that looks like a CLI flag', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(
    adapter.runCommand('disconnectRemote', { projectPath: '/tmp/project', remoteName: '--all' }),
    /remoteName cannot start with -/
  )

  assert.equal(runner.calls.length, 0)
})

test('runCommand does not add a generic advisory when clone stderr only has [INFO] lines', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['install', '-r', '-s', 'https://example.org/ds.git', '--', '/tmp/ds'], {
    exitCode: 0,
    stdout: 'install(ok): /tmp/ds (dataset)\n',
    stderr: 'some other unrecognized clone output\n',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('cloneInstall', {
    source: 'https://example.org/ds.git',
    targetPath: '/tmp/ds'
  })

  assert.equal(result.warnings.length, 1)
  assert.equal(result.warnings[0].code, 'CLONE_STDERR_OUTPUT')
})

test('runCommand suppresses the generic clone advisory when stderr is only routine [INFO] logging', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['install', '-r', '-s', 'https://example.org/ds.git', '--', '/tmp/ds'], {
    exitCode: 0,
    stdout: 'install(ok): /tmp/ds (dataset)\n',
    stderr: '[INFO] some other informational clone output\n',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('cloneInstall', {
    source: 'https://example.org/ds.git',
    targetPath: '/tmp/ds'
  })

  assert.equal(result.warnings.length, 0)
})

test('runCommand adds a generic advisory when clone stderr has non-INFO output that matches no known pattern', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['install', '-r', '-s', 'https://example.org/ds.git', '--', '/tmp/ds'], {
    exitCode: 0,
    stdout: 'install(ok): /tmp/ds (dataset)\n',
    stderr: 'some unexpected warning output\n',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('cloneInstall', {
    source: 'https://example.org/ds.git',
    targetPath: '/tmp/ds'
  })

  assert.equal(result.warnings.length, 1)
  assert.equal(result.warnings[0].code, 'CLONE_STDERR_OUTPUT')
})

test('runCommand builds a datalad create call for createProject', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '--', '/tmp/new-proj'], {
    exitCode: 0,
    stdout: 'create(ok): /tmp/new-proj (dataset)\n',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', { targetPath: '/tmp/new-proj' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '--', '/tmp/new-proj'])
})

test('createProject starts the project on main, whatever the machine\'s git default is', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })
  await adapter.runCommand('createProject', { targetPath: '/tmp/new-proj' })

  const env = runner.calls[0].options.env
  assert.equal(env.GIT_CONFIG_COUNT, '1')
  assert.equal(env.GIT_CONFIG_KEY_0, 'init.defaultBranch')
  assert.equal(env.GIT_CONFIG_VALUE_0, 'main')
})

test('runCommand maps createProject failure to researcher-facing non-empty-folder message', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '--', '/tmp/existing'], {
    exitCode: 1,
    // datalad reports this as a create(error) result line on stdout, not stderr.
    stdout: 'create(error): /tmp/existing (dataset) [will not create a dataset in a non-empty directory, ' +
      'use `--force` option to ignore]\n',
    stderr: '',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', { targetPath: '/tmp/existing' })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'TARGET_NOT_EMPTY')
})

test('runCommand builds createProject with a config procedure', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '-c', 'text2git', '--', '/tmp/bids-proj'], {
    exitCode: 0,
    stdout: 'create(ok)\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', { targetPath: '/tmp/bids-proj', procedure: 'text2git' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '-c', 'text2git', '--', '/tmp/bids-proj'])
})

test('runCommand builds createProject with procedure and force for adopting existing content', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '-c', 'text2git', '--force', '--', '/tmp/existing-bids'], {
    exitCode: 0,
    stdout: 'create(ok)\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', {
    targetPath: '/tmp/existing-bids',
    procedure: 'text2git',
    force: true
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '-c', 'text2git', '--force', '--', '/tmp/existing-bids'])
})

test('runCommand createProject is unchanged when procedure/force are omitted', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '--', '/tmp/plain-proj'], {
    exitCode: 0,
    stdout: 'create(ok)\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', { targetPath: '/tmp/plain-proj' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '--', '/tmp/plain-proj'])
})

test('runCommand rejects a createProject procedure value that looks like a CLI flag', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(
    adapter.runCommand('createProject', { targetPath: '/tmp/proj', procedure: '--evil' }),
    /procedure cannot start with -/
  )

  assert.equal(runner.calls.length, 0)
})

test('runCommand routes createSubdataset through curated datalad invocation', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '-d', '/tmp/proj', '-c', 'text2git', '--force', '--', 'sub-01'], {
    exitCode: 0,
    stdout: 'create(ok)\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createSubdataset', {
    projectPath: '/tmp/proj',
    relativePath: 'sub-01',
    procedure: 'text2git',
    force: true
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '-d', '/tmp/proj', '-c', 'text2git', '--force', '--', 'sub-01'])
  assert.deepEqual(runner.calls[0].options, { cwd: '/tmp/proj' })
})

test('runCommand createSubdataset omits force/procedure when not provided', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '-d', '/tmp/proj', '--', 'rawdata'], {
    exitCode: 0,
    stdout: 'create(ok)\n',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createSubdataset', {
    projectPath: '/tmp/proj',
    relativePath: 'rawdata'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['create', '-d', '/tmp/proj', '--', 'rawdata'])
})

test('runCommand createSubdataset rejects a path-traversal relativePath', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(
    adapter.runCommand('createSubdataset', { projectPath: '/tmp/proj', relativePath: '../outside' }),
    /Invalid subdataset path/
  )

  assert.equal(runner.calls.length, 0)
})

test('createProject non-empty-directory error maps to FORCE_CREATE_FAILED when --force was used', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['create', '-c', 'text2git', '--force', '--', '/tmp/x'], {
    exitCode: 1,
    stdout: 'create(error): /tmp/x (dataset) [will not create a dataset in a non-empty directory, ' +
      'use `--force` option to ignore]\n',
    stderr: '',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createProject', {
    targetPath: '/tmp/x',
    procedure: 'text2git',
    force: true
  })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'FORCE_CREATE_FAILED')
})

test('detectProject flags isBids when dataset_description.json is present at the root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-detect-'))
  await writeFile(join(root, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['-C', root, 'status', '--dataset', '.', '--json'], {
    exitCode: 1,
    stdout: '',
    stderr: 'NoDatasetFound: no dataset found at this location',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const project = await adapter.detectProject(root)

  assert.equal(project.isBids, true)
  assert.match(project.bidsReason, /dataset_description\.json/)
})

test('detectProject: a description without BIDSVersion, or a lone project.json of another program, is not BIDS', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-not-'))
  await writeFile(join(root, 'dataset_description.json'), '{"Name":"x"}')
  await writeFile(join(root, 'project.json'), '{"name":"web app"}')
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  assert.equal((await new DataLadAdapter({ runner }).detectProject(root)).isBids, false)
})

test('detectProject: a project.json that names PRISM.Version makes a PRISM project, with or without a description', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-prism-lone-'))
  await writeFile(join(root, 'project.json'), '{"PRISM":{"Version":"1"}}')
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  assert.equal((await new DataLadAdapter({ runner }).detectProject(root)).isBids, true)
})

test('detectProject reports isBids false for a plain git project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-absent-'))

  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0,
    stdout: 'true\n',
    stderr: '',
    failed: false
  })
  runner.set('datalad', ['-C', root, 'status', '--dataset', '.', '--json'], {
    exitCode: 1,
    stdout: '',
    stderr: 'NoDatasetFound: no dataset found at this location',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const project = await adapter.detectProject(root)

  assert.equal(project.isBids, false)
  assert.equal(project.bidsReason, null)
})

// The page reads these and nothing else (project-path.js).
test('inspectBidsCandidate answers with exactly what the page reads', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-candidate-'))
  await writeFile(join(root, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')
  await mkdir(join(root, 'sub-01'))
  const found = await adapter.inspectBidsCandidate(root)
  assert.deepEqual(Object.keys(found).sort(), ['exists', 'folderPath', 'isDirectory', 'isEmpty', 'isRepository', 'study', 'subjects'])
  assert.deepEqual([found.study, found.subjects], ['bids', 1])
  const missing = await adapter.inspectBidsCandidate(join(root, 'nope'))
  assert.deepEqual(Object.keys(missing).sort(), ['exists', 'folderPath', 'isDirectory', 'isEmpty'])
})

test('inspectBidsCandidate says whether the folder exists and is empty', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const root = await mkdtemp(join(tmpdir(), 'dlad-exists-'))

  assert.deepEqual(
    (({ exists, isEmpty }) => ({ exists, isEmpty }))(await adapter.inspectBidsCandidate(root)),
    { exists: true, isEmpty: true }
  )
  await writeFile(join(root, 'notes.txt'), 'x')
  assert.equal((await adapter.inspectBidsCandidate(root)).isEmpty, false)
  const missing = await adapter.inspectBidsCandidate(join(root, 'nope'))
  assert.deepEqual({ exists: missing.exists, isEmpty: missing.isEmpty }, { exists: false, isEmpty: true })
})

test('ensureBidsMarker writes a placeholder dataset_description.json when none exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-marker-'))
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })

  const result = await adapter.ensureBidsMarker(root)

  assert.equal(result.created, true)
  const written = JSON.parse(await readFile(join(root, 'dataset_description.json'), 'utf8'))
  assert.equal(written.Name, basename(root))
  assert.equal(written.BIDSVersion, '1.8.0')
})

test('ensureBidsMarker leaves a description that names a BIDS version, or cannot be read, byte for byte', async () => {
  for (const text of ['{"Name":"Original","BIDSVersion":"1.9.0"}', '{ broken', '[1]']) {
    const root = await mkdtemp(join(tmpdir(), 'dlad-bids-marker-keep-'))
    await writeFile(join(root, 'dataset_description.json'), text)
    const result = await new DataLadAdapter({ runner: new FakeRunner() }).ensureBidsMarker(root)
    assert.equal(result.created, false, text)
    assert.equal(await readFile(join(root, 'dataset_description.json'), 'utf8'), text)
  }
})

// "This is a BIDS study", ticked for a folder whose description names no version: without it the tick would do nothing.
test('ensureBidsMarker adds the missing BIDSVersion and keeps the rest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-bids-marker-add-'))
  await writeFile(join(root, 'dataset_description.json'), '\uFEFF{"Name":"Original","Authors":["Ä"]}')
  await new DataLadAdapter({ runner: new FakeRunner() }).ensureBidsMarker(root)
  const written = JSON.parse(await readFile(join(root, 'dataset_description.json'), 'utf8'))
  assert.deepEqual(written, { Name: 'Original', Authors: ['Ä'], BIDSVersion: '1.8.0' })
})

test('findUnnestedBidsCandidates returns un-registered sub-*/rawdata/derivatives/sourcedata folders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-unnested-'))
  await mkdir(join(root, 'sub-01'))
  await mkdir(join(root, 'sub-02'))
  await mkdir(join(root, 'rawdata'))
  await mkdir(join(root, 'derivatives'))
  await mkdir(join(root, 'sourcedata'))
  await mkdir(join(root, 'code')) // not a BIDS-like name, should be ignored
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "sub-01"]\n\tpath = sub-01\n\turl = ./sub-01\n'
  )

  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const candidates = await adapter.findUnnestedBidsCandidates(root)

  assert.deepEqual(new Set(candidates), new Set(['sub-02', 'rawdata', 'sourcedata']))
})

test('findUnnestedBidsCandidates returns an empty array once everything is nested', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-fully-nested-'))
  await mkdir(join(root, 'sub-01'))
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "sub-01"]\n\tpath = sub-01\n\turl = ./sub-01\n'
  )

  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const candidates = await adapter.findUnnestedBidsCandidates(root)

  assert.deepEqual(candidates, [])
})

test('findUnnestedBidsCandidates returns an empty array for a nonexistent folder without throwing', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  const candidates = await adapter.findUnnestedBidsCandidates('/tmp/this-folder-does-not-exist-dlad-test')

  assert.deepEqual(candidates, [])
})

test('runCommand routes createBranchAt to git checkout -b with a start point', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0, stdout: 'true\n', stderr: '', failed: false
  })
  runner.set('git', ['-C', '/tmp/project', 'checkout', '-b', 'restore/2024-01-15', 'abc1234'], {
    exitCode: 0,
    stdout: "Switched to a new branch 'restore/2024-01-15'\n",
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('createBranchAt', {
    projectPath: '/tmp/project',
    branchName: 'restore/2024-01-15',
    startPoint: 'abc1234'
  })

  assert.equal(result.ok, true)
  const branchCall = runner.calls.find((c) => c.args.includes('checkout'))
  assert.deepEqual(branchCall.args, ['-C', '/tmp/project', 'checkout', '-b', 'restore/2024-01-15', 'abc1234'])
})

test('runCommand rejects createBranchAt with an invalid startPoint format', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0, stdout: 'true\n', stderr: '', failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  await assert.rejects(
    () => adapter.runCommand('createBranchAt', {
      projectPath: '/tmp/project',
      branchName: 'restore/test',
      startPoint: 'not-a-hash!'
    }),
    /invalid start point format/i
  )
})

test('getCommitDetails returns parsed metadata and stat for a valid commit', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0, stdout: 'true\n', stderr: '', failed: false
  })
  runner.set('git', [
    '-C', '/tmp/project',
    'log', '-1',
    '--format=%ct%x00%H%x00%P%x00%an%x00%s%x00%B',
    'abc1234'
  ], {
    exitCode: 0,
    stdout: '1700000000\0abcdef1234567890\0fedcba0987654321 1111111\0Alice\0Add results\0Full body here\n',
    stderr: '',
    failed: false
  })
  runner.set('git', [
    '-C', '/tmp/project',
    'diff-tree', '--no-commit-id', '-r', '--stat', '--root',
    'abc1234'
  ], {
    exitCode: 0,
    stdout: ' results.csv | 5 +++++\n 1 file changed, 5 insertions(+)\n',
    stderr: '',
    failed: false
  })
  runner.set('git', [
    '-C', '/tmp/project',
    'diff-tree', '--no-commit-id', '-r', '--name-only', '-z', '--root',
    'abc1234'
  ], {
    exitCode: 0,
    stdout: 'results.csv\0data/raw.tsv\0my file.csv\0',
    stderr: '',
    failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const details = await adapter.getCommitDetails('/tmp/project', 'abc1234')

  assert.equal(details.subject, 'Add results')
  assert.equal(details.author, 'Alice')
  assert.equal(details.parentHash, 'fedcba0987654321', 'the first parent, for Undo this change')
  assert.equal(details.timestamp, 1_700_000_000)
  assert.ok(details.stat.includes('results.csv'))
  assert.deepEqual(details.changedFiles, ['results.csv', 'data/raw.tsv', 'my file.csv'])
})

test('getCommitDetails rejects an invalid commit hash format', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], {
    exitCode: 0, stdout: 'true\n', stderr: '', failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  await assert.rejects(
    () => adapter.getCommitDetails('/tmp/project', 'not!a!hash'),
    /invalid commit hash format/i
  )
})
test('runCommand routes restoreFileFromCommit to git restore with a source commit', async () => {
  const runner = new FakeRunner()
  runner.set('git', [
    '-C', '/tmp/project',
    'restore', '--source=abc1234', '--worktree',
    '--', 'results.csv', 'data/raw.tsv'
  ], {
    exitCode: 0, stdout: '', stderr: '', failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('restoreFileFromCommit', {
    projectPath: '/tmp/project',
    commitHash: 'abc1234',
    paths: ['results.csv', 'data/raw.tsv']
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, [
    '-C', '/tmp/project',
    'restore', '--source=abc1234', '--worktree',
    '--', 'results.csv', 'data/raw.tsv'
  ])
})

test('runCommand rejects restoreFileFromCommit with an invalid commit hash', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })

  await assert.rejects(
    () => adapter.runCommand('restoreFileFromCommit', {
      projectPath: '/tmp/project',
      commitHash: 'not-a-hash!',
      paths: ['results.csv']
    }),
    /invalid commit hash format/i
  )
})

test('runCommand rejects restoreFileFromCommit without paths', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })

  await assert.rejects(
    () => adapter.runCommand('restoreFileFromCommit', {
      projectPath: '/tmp/project',
      commitHash: 'abc1234',
      paths: []
    }),
    /paths must be a non-empty array/i
  )
})

test('runCommand maps restoreFileFromCommit pathspec failure to a friendly message', async () => {
  const runner = new FakeRunner()
  runner.set('git', [
    '-C', '/tmp/project',
    'restore', '--source=abc1234', '--worktree',
    '--', 'missing.csv'
  ], {
    exitCode: 1,
    stdout: '',
    stderr: "error: pathspec 'missing.csv' did not match any file(s) known to git\n",
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('restoreFileFromCommit', {
    projectPath: '/tmp/project',
    commitHash: 'abc1234',
    paths: ['missing.csv']
  })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'FILE_NOT_IN_SAVE_POINT')
})

test('runCommand maps restoreFileFromCommit unknown-revision failure to save-point-not-found', async () => {
  const runner = new FakeRunner()
  runner.set('git', [
    '-C', '/tmp/project',
    'restore', '--source=dead1234', '--worktree',
    '--', 'results.csv'
  ], {
    exitCode: 1,
    stdout: '',
    stderr: "fatal: could not resolve dead1234\n",
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('restoreFileFromCommit', {
    projectPath: '/tmp/project',
    commitHash: 'dead1234',
    paths: ['results.csv']
  })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'INVALID_START_POINT')
})

test('runCommand routes discardChanges to git restore from HEAD across index and worktree', async () => {
  const runner = new FakeRunner()
  runner.set('git', [
    '-C', '/tmp/project',
    'restore', '--source=HEAD', '--staged', '--worktree',
    '--', 'notes.txt'
  ], {
    exitCode: 0, stdout: '', stderr: '', failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('discardChanges', {
    projectPath: '/tmp/project',
    paths: ['notes.txt']
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, [
    '-C', '/tmp/project',
    'restore', '--source=HEAD', '--staged', '--worktree',
    '--', 'notes.txt'
  ])
})

test('runCommand rejects discardChanges without paths', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })

  await assert.rejects(
    () => adapter.runCommand('discardChanges', { projectPath: '/tmp/project' }),
    /missing required field paths/i
  )
})

test('runCommand maps discardChanges pathspec failure to never-saved message', async () => {
  const runner = new FakeRunner()
  runner.set('git', [
    '-C', '/tmp/project',
    'restore', '--source=HEAD', '--staged', '--worktree',
    '--', 'brand-new.txt'
  ], {
    exitCode: 1,
    stdout: '',
    stderr: "error: pathspec 'brand-new.txt' did not match any file(s) known to git\n",
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('discardChanges', {
    projectPath: '/tmp/project',
    paths: ['brand-new.txt']
  })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'FILE_NOT_TRACKED')
})

test('runCommand routes unlock to datalad unlock with explicit paths', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'unlock', '--', 'big-file.dat'], {
    exitCode: 0, stdout: 'unlock(ok): big-file.dat\n', stderr: '', failed: false
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('unlock', {
    projectPath: '/tmp/project',
    paths: ['big-file.dat']
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'unlock', '--', 'big-file.dat'])
})

test('runCommand rejects unlock without paths', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })

  await assert.rejects(
    () => adapter.runCommand('unlock', { projectPath: '/tmp/project' }),
    /missing required field paths/i
  )
})

test('runCommand maps unlock failure to content-not-local message when content is missing', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'unlock', '--', 'big-file.dat'], {
    exitCode: 1,
    stdout: 'unlock(error): big-file.dat (content not present)\n',
    stderr: '',
    failed: true
  })

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('unlock', {
    projectPath: '/tmp/project',
    paths: ['big-file.dat']
  })

  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'CONTENT_NOT_LOCAL')
})

test('git-annex recovery step tells Windows users Git for Windows is needed too', async () => {
  const { formatEnvironmentDiagnostics } = await import('../src/datalad/diagnostics.js')
  const report = formatEnvironmentDiagnostics({
    python: { available: true }, datalad: { available: true }, gitAnnex: { available: false },
    supported: false, issues: [{ code: 'GIT_ANNEX_MISSING' }]
  })
  assert.match(report.recoverySteps[0], /Git for Windows/)
})

test('runCommand hands signal and onOutput to the runner and maps a cancelled run to CANCELLED', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=checkpoint'], {
    exitCode: 130,
    failed: true,
    cancelled: true
  })
  const signal = new AbortController().signal
  const onOutput = () => {}

  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand(
    'save',
    { projectPath: '/tmp/project', message: 'checkpoint' },
    { signal, onOutput }
  )

  assert.equal(runner.calls.at(-1).options.signal, signal)
  assert.equal(runner.calls.at(-1).options.onOutput, onOutput)
  assert.equal(result.ok, false)
  assert.equal(result.cancelled, true)
  assert.equal(result.userError.code, 'CANCELLED')
})

test('runCommand still works when no runOptions are given', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=checkpoint'], { stdout: 'ok\n' })

  const result = await new DataLadAdapter({ runner }).runCommand('save', {
    projectPath: '/tmp/project',
    message: 'checkpoint'
  })

  assert.equal(result.ok, true)
  assert.equal(runner.calls[0].options.signal, undefined)
})

test('checkEnvironment flags a datalad launcher pointing at an uninstalled Python', async () => {
  const runner = new FakeRunner()
  runner.set('python3', ['--version'], { exitCode: 0, stdout: 'Python 3.13.1\n', stderr: '', failed: false })
  runner.set('datalad', ['--version'], {
    exitCode: 1,
    stdout: '',
    stderr: 'Fatal error in launcher: Unable to create process using \'"C:\\Py314\\python.exe" datalad.exe\': The system cannot find the file specified.',
    failed: true
  })
  runner.set('git', ['annex', 'version'], { exitCode: 0, stdout: 'git-annex version: 10\n', stderr: '', failed: false })

  const diagnostics = await new DataLadAdapter({ runner }).checkEnvironment()

  assert.deepEqual(diagnostics.issues.map((i) => i.code), ['DATALAD_BROKEN_LAUNCHER'])
  assert.deepEqual(diagnostics.report.recoverySteps, [
    'DataLad was installed with a Python that no longer exists. Reinstall it with: python3 -m pip install --force-reinstall --no-deps datalad'
  ])
})

test('checkEnvironment treats a macOS bad-interpreter failure as a broken launcher', async () => {
  const runner = new FakeRunner()
  runner.set('python3', ['--version'], { exitCode: 0, stdout: 'Python 3.12.2\n', stderr: '', failed: false })
  runner.set('datalad', ['--version'], {
    exitCode: 126,
    stdout: '',
    stderr: 'zsh: /usr/local/bin/datalad: bad interpreter: /old/python3: no such file or directory',
    failed: true
  })
  runner.set('git', ['annex', 'version'], { exitCode: 0, stdout: 'git-annex version: 10\n', stderr: '', failed: false })

  const diagnostics = await new DataLadAdapter({ runner }).checkEnvironment()

  assert.equal(diagnostics.issues[0].code, 'DATALAD_BROKEN_LAUNCHER')
})

function gitProjectRunner(root) {
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  return runner
}

test('gitignore handlers reject a dataset path that escapes the project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-gi-escape-'))
  const adapter = new DataLadAdapter({ runner: gitProjectRunner(root) })

  await assert.rejects(adapter.readGitignore(root, '../../etc'), /Invalid dataset path/)
  await assert.rejects(adapter.addIgnorePatterns(root, ['../outside'], ['x']), /Invalid dataset path/)
  await assert.rejects(adapter.readGitignore(root, '/etc'), /Invalid dataset path/)
})

test('gitignore handlers refuse a .gitignore that is a symlink', { skip: skipUnlessSymlinks }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-gi-link-'))
  const target = join(root, 'victim')
  await writeFile(target, 'keep\n')
  await symlink(target, join(root, '.gitignore'))
  const adapter = new DataLadAdapter({ runner: gitProjectRunner(root) })

  await assert.rejects(adapter.addIgnorePatterns(root, ['.'], ['*.log']), /not a regular file/)
  await assert.rejects(adapter.readGitignore(root, '.'), /not a regular file/)
  assert.equal(await readFile(target, 'utf8'), 'keep\n')
})

test('gitignore handlers refuse a dataset folder that is a symlink leaving the project', { skip: skipUnlessSymlinks }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'dlad-gi-dir-'))
  const root = join(base, 'project')
  const outside = join(base, 'outside')
  await mkdir(root)
  await mkdir(outside)
  await symlink(outside, join(root, 'sub-link'))
  const adapter = new DataLadAdapter({ runner: gitProjectRunner(root) })

  await assert.rejects(adapter.addIgnorePatterns(root, ['sub-link'], ['*.log']), /outside the project/)
  await assert.rejects(adapter.readGitignore(root, 'sub-link'), /outside the project/)
  await assert.rejects(readFile(join(outside, '.gitignore')), /ENOENT/)
})

const gitDirRunner = (root) => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { exitCode: 0, stdout: 'true\n', stderr: '', failed: false })
  runner.set('git', ['-C', root, 'rev-parse', '--git-dir'], { exitCode: 0, stdout: '.git\n', stderr: '', failed: false })
  return runner
}

test('ignoreOsNoiseFiles never writes through a symlinked info/exclude', { skip: process.platform === 'win32' && 'symlinks need privileges' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-os-noise-link-'))
  const outside = join(await mkdtemp(join(tmpdir(), 'dlad-outside-')), 'target.txt')
  await writeFile(outside, 'original\n')
  await mkdir(join(root, '.git', 'info'), { recursive: true })
  await symlink(outside, join(root, '.git', 'info', 'exclude'))

  const results = await new DataLadAdapter({ runner: gitDirRunner(root) }).ignoreOsNoiseFiles(root)

  assert.deepEqual(results, [{ datasetPath: root, added: false }])
  assert.equal(await readFile(outside, 'utf8'), 'original\n')
})

test('ignoreOsNoiseFiles never writes through a symlinked info folder', { skip: process.platform === 'win32' && 'symlinks need privileges' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-os-noise-linkdir-'))
  const outsideDir = await mkdtemp(join(tmpdir(), 'dlad-outside-'))
  await mkdir(join(root, '.git'), { recursive: true })
  await symlink(outsideDir, join(root, '.git', 'info'))

  await new DataLadAdapter({ runner: gitDirRunner(root) }).ignoreOsNoiseFiles(root)

  assert.deepEqual(await readdir(outsideDir), [])
})

test('runCommand routes drop for selected paths through datalad drop', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'drop', '--what', 'filecontent', '--', 'sub-01/anat.nii.gz'], { stdout: 'drop(ok): sub-01/anat.nii.gz (file)\n' })

  const result = await new DataLadAdapter({ runner }).runCommand('drop', {
    projectPath: '/tmp/project',
    paths: ['sub-01/anat.nii.gz']
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'drop', '--what', 'filecontent', '--', 'sub-01/anat.nii.gz'])
})

test('runCommand drops the whole dataset content when no paths are given', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'drop', '--what', 'filecontent'], { stdout: 'drop(ok): . (directory)\n' })

  const result = await new DataLadAdapter({ runner }).runCommand('drop', { projectPath: '/tmp/project' })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, ['-C', '/tmp/project', 'drop', '--what', 'filecontent'])
})

test('runCommand creates an annotated version tag at a save point', async () => {
  const runner = new FakeRunner()
  const args = ['-C', '/tmp/project', 'tag', '-a', '--message=paper submission', 'v1.0', 'abc1234']
  runner.set('git', args, {})

  const result = await new DataLadAdapter({ runner }).runCommand('createTag', {
    projectPath: '/tmp/project',
    tagName: 'v1.0',
    message: 'paper submission',
    commitHash: 'abc1234'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, args)
})

test('runCommand rejects version names git or a shell could misread', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  for (const tagName of ['-f', 'v 1', 'a/b', 'v1..2', 'v1.lock', 'versión', '.hidden']) {
    await assert.rejects(
      adapter.runCommand('createTag', { projectPath: '/tmp/p', tagName, message: 'm', commitHash: 'abc1234' }),
      /version name|cannot start with -/i,
      tagName
    )
  }
})

test('listRecentCommits returns the version tags on each commit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-tags-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'log', '-n', '20', '--format=%ct%x00%h%x00%an%x00%s%x00%D', '--invert-grep', '--grep=^git-annex adjusted branch$'], {
    stdout:
      '1700000100\u0000bbb2222\u0000Ana\u0000final\u0000HEAD -> main, tag: v1.0, tag: submitted, origin/main\n' +
      '1700000000\u0000aaa1111\u0000Ana\u0000first\u0000\n'
  })

  const history = await new DataLadAdapter({ runner }).listRecentCommits(root)

  assert.deepEqual(history.commits.map((c) => c.tags), [['v1.0', 'submitted'], []])
})

test('runCommand pushes only the named version tags to the named remote (datalad push does not push tags)', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'push', 'origin', 'refs/tags/v1.0', 'refs/tags/final'], {})

  const result = await new DataLadAdapter({ runner }).runCommand('pushTags', {
    projectPath: '/tmp/project', remoteName: 'origin', tagNames: ['v1.0', 'final']
  })

  assert.equal(result.ok, true)
})

test('pushTags needs at least one tag and refuses names that are not plain version names', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  await assert.rejects(adapter.runCommand('pushTags', { projectPath: '/p', remoteName: 'origin', tagNames: [] }), /tagNames/)
  for (const tagName of ['--delete', ':refs/heads/main', 'a b', '+v1']) {
    await assert.rejects(
      adapter.runCommand('pushTags', { projectPath: '/p', remoteName: 'origin', tagNames: [tagName] }),
      /version name/i,
      tagName
    )
  }
})

test('listOwnTags returns only annotated tags made under the current git identity', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/p', 'config', 'user.email'], { stdout: 'ana@x.org\n' })
  runner.set('git', ['-C', '/p', 'for-each-ref', '--format=%(refname:short)%00%(taggeremail)', 'refs/tags'], {
    stdout: 'v1.0\u0000<ana@x.org>\ntheirs\u0000<bob@x.org>\nlight\u0000\nodd name\u0000<ana@x.org>\n'
  })

  assert.deepEqual(await new DataLadAdapter({ runner }).listOwnTags('/p'), ['v1.0'])
})

test('listOwnTags returns nothing when no git identity is set', async () => {
  const runner = new FakeRunner() // config unmocked => fails
  assert.deepEqual(await new DataLadAdapter({ runner }).listOwnTags('/p'), [])
})

test('pushTags refuses a remote name that looks like a flag', async () => {
  await assert.rejects(
    new DataLadAdapter({ runner: new FakeRunner() }).runCommand('pushTags', { projectPath: '/tmp/p', remoteName: '--mirror', tagNames: ['v1'] }),
    /cannot start with -/
  )
})

test('runCommand verifies stored data with a full git-annex checksum pass', async () => {
  const runner = new FakeRunner()
  // --in=here: only files whose content is on this computer (others have nothing to check)
  runner.set('git', ['-C', '/tmp/project', 'annex', 'fsck', '--json', '--in=here'], { stdout: '' })

  const result = await new DataLadAdapter({ runner }).runCommand('verify', { projectPath: '/tmp/project' })

  assert.equal(result.ok, true)
})

test('runCommand adds a remote as a DataLad sibling', async () => {
  const runner = new FakeRunner()
  const args = ['siblings', 'add', '-d', '/tmp/project', '-s', 'backup', '--url', '/Volumes/USB/study']
  runner.set('datalad', args, {})

  const result = await new DataLadAdapter({ runner }).runCommand('addRemote', {
    projectPath: '/tmp/project', remoteName: 'backup', url: '/Volumes/USB/study'
  })

  assert.equal(result.ok, true)
  assert.deepEqual(runner.calls[0].args, args)
})

test('disconnectRemote rejects unsafe remote names before anything runs, and accepts real ones', async () => {
  for (const remoteName of ['-x', '--force', 'my remote', 'a/b', 'x..y', 'origin.lock', '']) {
    const runner = new FakeRunner()
    await assert.rejects(new DataLadAdapter({ runner }).runCommand('disconnectRemote', { projectPath: '/tmp/p', remoteName }), /remote ?name|cannot start with -/i, remoteName)
    assert.equal(runner.calls.length, 0, `${remoteName} ran nothing`)
  }
  for (const remoteName of ['origin', 'backup', 's3-PUBLIC']) {
    const runner = new FakeRunner()
    await new DataLadAdapter({ runner }).runCommand('disconnectRemote', { projectPath: '/tmp/p', remoteName })
    assert.ok(JSON.stringify(runner.calls).includes(remoteName))
  }
})

test('addRemote rejects unsafe remote names', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  for (const remoteName of ['my remote', 'a/b', 'x..y', 'origin.lock']) {
    await assert.rejects(
      adapter.runCommand('addRemote', { projectPath: '/tmp/p', remoteName, url: 'https://x/y' }),
      /remote name/i,
      remoteName
    )
  }
})

test('push can target one named remote', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'push', '-r', '--to', 'backup'], {})

  const result = await new DataLadAdapter({ runner }).runCommand('push', { projectPath: '/tmp/project', remoteName: 'backup' })

  assert.equal(result.ok, true)
})

test('prepareFolderRemote creates an annex-ready bare repository so the first Publish carries data', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['init', '--bare', '--', '/Volumes/USB/study'], {})
  // explicit --git-dir: the runner sets safe.bareRepository=explicit, which refuses `-C <bare repo>`
  runner.set('git', ['--git-dir', '/Volumes/USB/study', 'annex', 'init', 'Worldline Desktop backup'], {})

  assert.deepEqual(await new DataLadAdapter({ runner }).prepareFolderRemote('/Volumes/USB/study'), {
    ok: true, folderPath: '/Volumes/USB/study'
  })
  assert.equal(runner.calls.length, 2)
})

test('prepareFolderRemote stops at the first failing step', async () => {
  const runner = new FakeRunner() // git init unmocked => fails
  await assert.rejects(new DataLadAdapter({ runner }).prepareFolderRemote('/x'), /Could not prepare/)
  assert.equal(runner.calls.length, 1)
})

test('trackRemote points the current branch at the remote', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/p', 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'main\n' })
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main'], {})

  assert.deepEqual(await new DataLadAdapter({ runner }).trackRemote('/p', 'backup'), { ok: true, upstream: 'backup/main' })
  assert.equal(runner.calls.length, 4) // show-current, set-upstream, git check, then the yes answer is tried (unmocked here, ignored)
})

test('trackRemote also sets the upstream on the base branch of an adjusted branch, where DataLad looks for its push target', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'adjusted/main(unlocked)\n' })
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main'], {}) // the checked-out adjusted branch (the app's status)
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main', 'main'], {}) // the base branch (datalad push)

  assert.deepEqual(await new DataLadAdapter({ runner }).trackRemote('/p', 'backup'), { ok: true, upstream: 'backup/main' })
  assert.equal(runner.calls.length, 4)
})

test('trackRemote reports a failed upstream on the base branch, naming the remote branch', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'adjusted/main(unlocked)\n' })
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main'], {})
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main', 'main'], { exitCode: 1, failed: true, stderr: 'the requested upstream branch does not exist\n' })

  await assert.rejects(new DataLadAdapter({ runner }).trackRemote('/p', 'backup'), /Could not connect the branch to backup\/main: the requested upstream branch does not exist/)
})

test('trackRemote refuses an unsafe remote name', async () => {
  await assert.rejects(new DataLadAdapter({ runner: new FakeRunner() }).trackRemote('/p', '-x'), /remote name/i)
})

test('pushTags and push only accept a configured-remote-style name, never a path or URL', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  for (const remoteName of ['/Volumes/stick/evil.git', 'https://x/y', 'a b', '../x']) {
    await assert.rejects(adapter.runCommand('pushTags', { projectPath: '/tmp/p', remoteName, tagNames: ['v1'] }), /remote name/i, remoteName)
    await assert.rejects(adapter.runCommand('push', { projectPath: '/tmp/p', remoteName }), /remote name/i, remoteName)
  }
})

test('assertNewRemoteName refuses unsafe names and names the project already has', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/p', 'remote'], { stdout: 'origin\nbackup\n' })
  const adapter = new DataLadAdapter({ runner })

  await assert.rejects(adapter.assertNewRemoteName('/p', 'my backup'), /remote name/i)
  await assert.rejects(adapter.assertNewRemoteName('/p', 'origin'), /already/i)
  await adapter.assertNewRemoteName('/p', 'usb')
})

test('isPreparedFolderRemote is true only for a bare repository the app already set up for git-annex', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dlad-prepared-'))
  const runner = new FakeRunner()
  runner.set('git', ['--git-dir', folder, 'rev-parse', '--is-bare-repository'], { stdout: 'true\n' })
  const adapter = new DataLadAdapter({ runner })

  assert.equal(await adapter.isPreparedFolderRemote(folder), false) // bare, but git-annex was never initialised
  await mkdir(join(folder, 'annex'))
  assert.equal(await adapter.isPreparedFolderRemote(folder), true)
  assert.equal(await new DataLadAdapter({ runner: new FakeRunner() }).isPreparedFolderRemote(folder), false) // not a repository
})

test('runCommand results never carry a URL password or token', async () => {
  const runner = new FakeRunner()
  const url = 'https://u:s3cret@gin.g-node.org/me/x'
  runner.set('datalad', ['install', '-r', '-s', url, '--', '/tmp/target'], {
    exitCode: 1,
    failed: true,
    stdout: `install(error): /tmp/target (dataset) [cannot clone ${url}]\n`,
    stderr: `fatal: unable to access '${url}/'\n`
  })

  const result = await new DataLadAdapter({ runner }).runCommand('cloneInstall', { source: url, targetPath: '/tmp/target' })

  const shown = JSON.stringify([result.args, result.stdout, result.stderr, result.userError])
  assert.doesNotMatch(shown, /s3cret/)
  assert.match(result.stdout, /https:\/\/\*\*\*@gin\.g-node\.org/)
  assert.equal(runner.calls[0].args[3], url) // the real command still got the real URL
})

test('getProjectHealth shows a remote URL without its credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-redact-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { stdout: 'origin/main\n' })
  runner.set('git', ['-C', root, 'remote', 'get-url', 'origin'], { stdout: 'https://ghp_TOKEN@github.com/me/x.git\n' })
  runner.set('git', ['-C', root, 'rev-list', '--left-right', '--count', 'origin/main...HEAD'], { stdout: '0\t0\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in', 'here'], { stdout: '' })

  const health = await new DataLadAdapter({ runner }).getProjectHealth(root)

  assert.equal(health.remoteUrl, 'https://***@github.com/me/x.git')
})

test('a version or remote name ending in a dot is refused up front (git rejects it as a ref)', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  await assert.rejects(adapter.runCommand('createTag', { projectPath: '/p', tagName: 'v1.', message: 'm', commitHash: 'abc1234' }), /version name/i)
  await assert.rejects(adapter.runCommand('addRemote', { projectPath: '/p', remoteName: 'backup.', url: 'https://x/y' }), /remote name/i)
})

test('prepareFolderRemote refuses a relative path (git and datalad would resolve it against different folders)', async () => {
  const runner = new FakeRunner()
  await assert.rejects(new DataLadAdapter({ runner }).prepareFolderRemote('usb/study'), /full path/i)
  assert.equal(runner.calls.length, 0)
})

test('prepareFolderRemote removes what git init made when git-annex cannot be set up, so a retry is possible', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dlad-half-'))
  const runner = {
    run: async (_command, args) => {
      if (args[0] === 'init') {
        // what `git init --bare` leaves behind, plus a file that is not part of a bare repository
        for (const name of ['HEAD', 'config', 'description']) await writeFile(join(folder, name), 'x')
        for (const name of ['objects', 'refs', 'hooks', 'info', 'branches']) await mkdir(join(folder, name))
        await writeFile(join(folder, 'not-ours.txt'), 'keep me')
        return { command: 'git', args, exitCode: 0, stdout: '', stderr: '', failed: false }
      }
      return { command: 'git', args, exitCode: 1, stdout: '', stderr: 'annex init failed', failed: true }
    }
  }

  await assert.rejects(new DataLadAdapter({ runner }).prepareFolderRemote(folder), /Could not prepare/)

  assert.deepEqual(await readdir(folder), ['not-ours.txt'], 'only the entries a bare repository has are removed')
})

test('prepareFolderRemote never cleans up a folder that already had content when it started', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dlad-existing-'))
  await writeFile(join(folder, 'HEAD'), 'someone else\'s repository')
  const runner = { run: async (_c, args) => ({ command: 'git', args, exitCode: 1, stdout: '', stderr: 'nope', failed: true }) }

  await assert.rejects(new DataLadAdapter({ runner }).prepareFolderRemote(folder), /Could not prepare/)

  assert.deepEqual(await readdir(folder), ['HEAD'])
})

test('runCommand routes merge to git merge --no-edit with the branch after --', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'symbolic-ref', '-q', 'HEAD'], { stdout: 'refs/heads/main\n' })
  runner.set('git', ['-C', '/tmp/project', 'merge', '--no-edit', '--', 'feature'], { stdout: 'Merge made\n' })
  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('merge', { projectPath: '/tmp/project', branchName: 'feature' })
  assert.equal(result.ok, true)
  assert.ok(runner.calls.some((c) => c.args.join(' ') === '-C /tmp/project merge --no-edit -- feature'))
})

test('runCommand routes finishMerge and abortMerge to git commit --no-edit and git merge --abort', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'commit', '--no-edit'], {})
  runner.set('git', ['-C', '/tmp/project', 'merge', '--abort'], {})
  const adapter = new DataLadAdapter({ runner })
  assert.equal((await adapter.runCommand('finishMerge', { projectPath: '/tmp/project' })).ok, true)
  assert.equal((await adapter.runCommand('abortMerge', { projectPath: '/tmp/project' })).ok, true)
})

function scriptedRunner(script) {
  const calls = []
  return {
    calls,
    async run(command, args = []) {
      calls.push({ command, args })
      const step = script.shift()
      assert.ok(step, `unexpected extra call: ${command} ${args.join(' ')}`)
      return { command, args, exitCode: step.failed ? 1 : 0, stdout: '', stderr: '', failed: false, ...step }
    }
  }
}

test('merge stops with a plain message on a detached HEAD and runs no merge', async () => {
  const runner = scriptedRunner([{ failed: true }]) // git symbolic-ref -q HEAD fails
  const result = await new DataLadAdapter({ runner }).runCommand('merge', { projectPath: '/p', branchName: 'feature' })
  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'DETACHED_HEAD')
  assert.equal(runner.calls.length, 1)
})

test('merge refuses while another merge is open', async () => {
  const runner = scriptedRunner([{ stdout: 'refs/heads/main\n' }, { stdout: 'abc123\n' }]) // MERGE_HEAD exists
  const result = await new DataLadAdapter({ runner }).runCommand('merge', { projectPath: '/p', branchName: 'feature' })
  assert.equal(result.userError.code, 'MERGE_IN_PROGRESS')
  assert.equal(runner.calls.length, 2)
})

test('a merge that stops on conflicts is ok with conflicts: true, whatever language git speaks', async () => {
  const runner = scriptedRunner([
    { stdout: 'refs/heads/main\n' }, // symbolic-ref
    { failed: true }, // MERGE_HEAD absent: nothing open
    { failed: true, stdout: 'KONFLIKT (Inhalt): Merge-Konflikt in a.txt\n' }, // merge exits 1
    { stdout: 'abc123\n' } // MERGE_HEAD now exists
  ])
  const result = await new DataLadAdapter({ runner }).runCommand('merge', { projectPath: '/p', branchName: 'feature' })
  assert.equal(result.ok, true)
  assert.equal(result.conflicts, true)
})

test('a merge that fails without leaving MERGE_HEAD is a real failure', async () => {
  const runner = scriptedRunner([
    { stdout: 'refs/heads/main\n' },
    { failed: true },
    { failed: true, stderr: 'fatal: refusing to merge unrelated histories' },
    { failed: true }
  ])
  const result = await new DataLadAdapter({ runner }).runCommand('merge', { projectPath: '/p', branchName: 'feature' })
  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'MERGE_UNRELATED')
})

const STATUS_ARGS = (p) => ['-C', p, '-c', 'core.quotePath=false', 'status', '--porcelain', '--untracked-files=all']
const TOP_ARGS = (p) => ['-C', p, 'rev-parse', '--show-toplevel', '--show-prefix']
const saveCall = (runner) => runner.calls.find((call) => call.command === 'datalad')

test('save records into the repository top level, so a project opened at a subfolder still saves', async () => {
  const runner = new FakeRunner()
  runner.set('git', TOP_ARGS('/tmp/top/code'), { stdout: '/tmp/top\ncode/\n' })
  runner.set('datalad', ['-C', '/tmp/top/code', 'save', '-d', '/tmp/top', '-r', '--message=m', '--', 't.py'], { stdout: 'ok\n' })
  const result = await new DataLadAdapter({ runner }).runCommand('save', { projectPath: '/tmp/top/code', message: 'm', paths: ['t.py'] })
  assert.equal(result.ok, true)
  assert.equal(runner.calls.some((call) => call.args.includes('status')), false, 'explicit paths need no status read')
})

test('saving everything names the changed top-level entries instead of making DataLad inspect every nested dataset', async () => {
  const runner = new FakeRunner()
  runner.set('git', TOP_ARGS('/tmp/project'), { stdout: '/tmp/project\n\n' })
  runner.set('git', STATUS_ARGS('/tmp/project'), { stdout: ' M sub\n?? new.txt\n D gone.txt\n' })
  await new DataLadAdapter({ runner }).runCommand('save', { projectPath: '/tmp/project', message: 'm' })
  assert.deepEqual(saveCall(runner).args, ['-C', '/tmp/project', 'save', '-d', '/tmp/project', '-r', '--message=m', '--', 'gone.txt', 'new.txt', 'sub'])
})

test('saving everything on a clean project skips the recursive scan', async () => {
  const runner = new FakeRunner()
  runner.set('git', STATUS_ARGS('/tmp/project'), { stdout: '' })
  await new DataLadAdapter({ runner }).runCommand('save', { projectPath: '/tmp/project', message: 'm' })
  assert.deepEqual(saveCall(runner).args, ['-C', '/tmp/project', 'save', '-d', '.', '--message=m'])
})

test('saving everything falls back to a plain recursive save when the list could be wrong or too long', async () => {
  const many = Array.from({ length: 201 }, (_, i) => `?? f${i}.txt`).join('\n') + '\n'
  for (const stdout of [many, 'R  old.txt -> new.txt\n', 'M  staged.txt\n', 'UU conflicted.txt\n']) {
    const runner = new FakeRunner()
    runner.set('git', STATUS_ARGS('/tmp/project'), { stdout })
    await new DataLadAdapter({ runner }).runCommand('save', { projectPath: '/tmp/project', message: 'm' })
    assert.deepEqual(saveCall(runner).args, ['-C', '/tmp/project', 'save', '-d', '.', '-r', '--message=m'], stdout.slice(0, 20))
  }
})

test('saving everything from a subfolder does not list status paths (git reports them relative to the repository root)', async () => {
  const runner = new FakeRunner()
  runner.set('git', TOP_ARGS('/tmp/top/code'), { stdout: '/tmp/top\ncode/\n' })
  runner.set('git', STATUS_ARGS('/tmp/top/code'), { stdout: '?? code/u.py\n' }) // root-relative: wrong as a save path from here
  await new DataLadAdapter({ runner }).runCommand('save', { projectPath: '/tmp/top/code', message: 'm' })
  assert.deepEqual(saveCall(runner).args, ['-C', '/tmp/top/code', 'save', '-d', '/tmp/top', '-r', '--message=m'])
  assert.equal(runner.calls.some((call) => call.args.includes('status')), false)
})

const GIT_OK = { exitCode: 0, stdout: 'true\n', stderr: '', failed: false }
const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']
const diffArgs = (project, against, path) => ['-C', project, 'diff', against, ...DIFF_FLAGS, '-U3', '--', path]
const untrackedArgs = (project, path) => ['-C', project, 'ls-files', '--others', '--exclude-standard', '-z', '--', path]

function diffRunner(project, { untracked = false, diff }) {
  const runner = new FakeRunner()
  runner.set('git', ['-C', project, 'rev-parse', '--is-inside-work-tree'], GIT_OK)
  runner.set('git', untrackedArgs(project, 'a.tsv'), { stdout: untracked ? 'a.tsv\0' : '' })
  if (diff) {
    runner.set('git', diffArgs(project, 'HEAD', 'a.tsv'), diff)
  }
  return runner
}

const HEADER = 'diff --git a/a.tsv b/a.tsv\nindex 111..222 100644\n--- a/a.tsv\n+++ b/a.tsv\n'
const HUNK = '@@ -1,2 +1,2 @@\n id\tage\n-sub-01\t24\n+sub-01\t25\n'

test('getFileDiff returns the patch from the first hunk, with status and counts', async () => {
  const runner = diffRunner('/tmp/project', { diff: { stdout: HEADER + HUNK } })
  const result = await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'text')
  assert.equal(result.status, 'modified')
  assert.equal(result.patch, '@@ -1,2 +1,2 @@\n id\tage\n-sub-01\t24\n+sub-01\t25')
  assert.equal(result.totalLines, 4)
  assert.equal(result.truncated, false)
})

test('every git diff the adapter runs for a file is made harmless and pathspec-safe', async () => {
  const runner = diffRunner('/tmp/project', { diff: { stdout: HEADER + HUNK } })
  await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  const diffCalls = runner.calls.filter((call) => call.args.includes('diff'))
  assert.equal(diffCalls.length, 1)
  for (const flag of DIFF_FLAGS) {
    assert.ok(diffCalls[0].args.includes(flag), flag)
  }
  assert.equal(diffCalls[0].args.at(-2), '--')
  assert.equal(diffCalls[0].args.at(-1), 'a.tsv')
})

test('getFileDiff detects added and deleted files from the header', async () => {
  const added = diffRunner('/tmp/project', { diff: { stdout: 'diff --git a/a.tsv b/a.tsv\nnew file mode 100644\nindex 000..222\n--- /dev/null\n+++ b/a.tsv\n@@ -0,0 +1 @@\n+x\n' } })
  assert.equal((await new DataLadAdapter({ runner: added }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })).status, 'added')
  const deleted = diffRunner('/tmp/project', { diff: { stdout: 'diff --git a/a.tsv b/a.tsv\ndeleted file mode 100644\nindex 111..000\n--- a/a.tsv\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n' } })
  const result = await new DataLadAdapter({ runner: deleted }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.status, 'deleted')
  assert.equal(result.patch, '@@ -1 +0,0 @@\n-x')
})

test('getFileDiff cuts at maxLines and says how many there were', async () => {
  const body = '@@ -1,5 +1,5 @@\n' + Array.from({ length: 9 }, (_, i) => `+l${i}`).join('\n') + '\n'
  const runner = diffRunner('/tmp/project', { diff: { stdout: HEADER + body } })
  const result = await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD', maxLines: 4 })
  assert.equal(result.totalLines, 10)
  assert.equal(result.truncated, true)
  assert.equal(result.patch.split('\n').length, 4)
})

test('getFileDiff clamps maxLines to 1..20000 and defaults to 500', async () => {
  const body = '@@ -1 +1 @@\n' + Array.from({ length: 700 }, (_, i) => `+l${i}`).join('\n') + '\n'
  const runner = diffRunner('/tmp/project', { diff: { stdout: HEADER + body } })
  const adapter = new DataLadAdapter({ runner })
  assert.equal((await adapter.getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })).patch.split('\n').length, 500)
  assert.equal((await adapter.getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD', maxLines: 99999999 })).truncated, false)
  assert.equal((await adapter.getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD', maxLines: -5 })).patch.split('\n').length, 500)
})

test('getFileDiff reports an unchanged file', async () => {
  const runner = diffRunner('/tmp/project', { diff: { stdout: '' } })
  const result = await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'unchanged')
})

test('getFileDiff treats a binary file as a data file with its sizes', async () => {
  const runner = diffRunner('/tmp/project', { diff: { stdout: 'diff --git a/a.tsv b/a.tsv\nindex 111..222 100644\nBinary files a/a.tsv and b/a.tsv differ\n' } })
  runner.set('git', ['-C', '/tmp/project', 'cat-file', '-s', 'HEAD:a.tsv'], { stdout: '2048\n' })
  const result = await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.equal(result.oldSize, 2048)
  assert.equal(result.newSize, null) // /tmp/project/a.tsv does not exist in this test
})

test('getFileDiff reads sizes of a locked annexed file from the key in its link target', async () => {
  const link = [
    'diff --git a/a.tsv b/a.tsv', 'index 111..222 120000', '--- a/a.tsv', '+++ b/a.tsv', '@@ -1 +1 @@',
    '-../.git/annex/objects/aa/bb/MD5E-s1000--abc.nii.gz/MD5E-s1000--abc.nii.gz',
    '\\ No newline at end of file',
    '+../.git/annex/objects/cc/dd/MD5E-s2500--def.nii.gz/MD5E-s2500--def.nii.gz',
    '\\ No newline at end of file', ''
  ].join('\n')
  const runner = diffRunner('/tmp/project', { diff: { stdout: link } })
  const result = await new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.equal(result.oldSize, 1000)
  assert.equal(result.newSize, 2500)
  assert.equal(result.patch, '')
})

test('getFileDiff refuses hostile paths and hashes before running git', async () => {
  const runner = new FakeRunner()
  const adapter = new DataLadAdapter({ runner })
  for (const path of ['', '../secret', 'a/../../b', '/etc/passwd', 'C:\\x', 'a\0b', undefined, 7]) {
    await assert.rejects(() => adapter.getFileDiff('/tmp/project', { path, against: 'HEAD' }), /invalid file path/i, String(path))
  }
  for (const against of ['--output=/tmp/x', 'HEAD~1', 'not!a!hash', '', undefined]) {
    await assert.rejects(() => adapter.getFileDiff('/tmp/project', { path: 'a.tsv', against }), /invalid commit hash/i, String(against))
  }
  assert.equal(runner.calls.length, 0)
})

test('getFileDiff against HEAD with no saves yet says there is nothing to compare', async () => {
  const runner = diffRunner('/tmp/project', { diff: { failed: true, exitCode: 128, stderr: "fatal: bad revision 'HEAD'\n" } })
  await assert.rejects(
    () => new DataLadAdapter({ runner }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' }),
    /no saves yet/i
  )
})

test('getFileDiff shows an untracked text file as all-added lines', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  await writeFile(join(dir, 'a.tsv'), 'id\tage\nsub-01\t24\n')
  const runner = diffRunner(dir, { untracked: true })
  const result = await new DataLadAdapter({ runner }).getFileDiff(dir, { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'text')
  assert.equal(result.status, 'added')
  assert.equal(result.patch, '@@ -0,0 +1,2 @@\n+id\tage\n+sub-01\t24')
  assert.equal(runner.calls.filter((call) => call.args.includes('diff')).length, 0)
})

test('getFileDiff calls an untracked binary file a data file, with its size', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  await writeFile(join(dir, 'a.tsv'), Buffer.from([1, 2, 0, 3, 4]))
  const result = await new DataLadAdapter({ runner: diffRunner(dir, { untracked: true }) }).getFileDiff(dir, { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.equal(result.newSize, 5)
})

test('getFileDiff cuts a large untracked text file and flags it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  await writeFile(join(dir, 'a.tsv'), Array.from({ length: 800 }, (_, i) => `row${i}`).join('\n') + '\n')
  const result = await new DataLadAdapter({ runner: diffRunner(dir, { untracked: true }) }).getFileDiff(dir, { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.truncated, true)
  assert.equal(result.patch.split('\n').length, 500)
  assert.equal(result.totalLines, 801)
})

test('getFileDiff never follows a symlink out of the project for an untracked file', { skip: skipUnlessSymlinks }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  const outside = await mkdtemp(join(tmpdir(), 'diff-outside-'))
  await writeFile(join(outside, 'secret.txt'), 'top secret\n')
  await symlink(join(outside, 'secret.txt'), join(dir, 'a.tsv'))
  const result = await new DataLadAdapter({ runner: diffRunner(dir, { untracked: true }) }).getFileDiff(dir, { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.doesNotMatch(JSON.stringify(result), /top secret/)
})

test('getFileDiff does not read through a symlinked folder that leaves the project', { skip: skipUnlessSymlinks }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  const outside = await mkdtemp(join(tmpdir(), 'diff-outside-'))
  await writeFile(join(outside, 'secret.txt'), 'top secret\n')
  await symlink(outside, join(dir, 'linked'), 'dir')
  const runner = new FakeRunner()
  runner.set('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], GIT_OK)
  runner.set('git', untrackedArgs(dir, 'linked/secret.txt'), { stdout: 'linked/secret.txt\0' })
  const result = await new DataLadAdapter({ runner }).getFileDiff(dir, { path: 'linked/secret.txt', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.doesNotMatch(JSON.stringify(result), /top secret/)
})

test('listChangesSince lists files that differ from a save with exact names and statuses', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], GIT_OK)
  runner.set('git', ['-C', '/tmp/project', 'diff', 'abc1234', '--name-status', '-z', ...DIFF_FLAGS, '--'], {
    stdout: 'M\0data/participants.tsv\0A\0my file.csv\0D\0old.txt\0T\0link\0'
  })
  const changes = await new DataLadAdapter({ runner }).listChangesSince('/tmp/project', 'abc1234')
  assert.deepEqual(changes, [
    { status: 'modified', path: 'data/participants.tsv' },
    { status: 'added', path: 'my file.csv' },
    { status: 'deleted', path: 'old.txt' },
    { status: 'modified', path: 'link' }
  ])
})

test('listChangesSince returns an empty list when nothing differs and refuses a bad hash', async () => {
  const runner = new FakeRunner()
  runner.set('git', ['-C', '/tmp/project', 'rev-parse', '--is-inside-work-tree'], GIT_OK)
  runner.set('git', ['-C', '/tmp/project', 'diff', 'abc1234', '--name-status', '-z', ...DIFF_FLAGS, '--'], { stdout: '' })
  const adapter = new DataLadAdapter({ runner })
  assert.deepEqual(await adapter.listChangesSince('/tmp/project', 'abc1234'), [])
  await assert.rejects(() => adapter.listChangesSince('/tmp/project', '--output=x'), /invalid commit hash/i)
})

test('getFileDiff shows an unlocked annexed file (pointer text in git) as a data file with sizes', async () => {
  const pointer = [
    'diff --git a/a.tsv b/a.tsv', 'index 111..222 100644', '--- a/a.tsv', '+++ b/a.tsv', '@@ -1 +1 @@',
    '-/annex/objects/SHA256E-s4--aaaa.tsv', '+/annex/objects/SHA256E-s9--bbbb.tsv', ''
  ].join('\n')
  const result = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: pointer } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.equal(result.status, 'modified')
  assert.equal(result.oldSize, 4)
  assert.equal(result.newSize, 9)
  assert.equal(result.patch, '')
})

test('getFileDiff reports a locked file that was unlocked and edited as modified, with both sizes', async () => {
  const typeChange = [
    'diff --git a/a.tsv b/a.tsv', 'deleted file mode 120000', 'index 111..000', '--- a/a.tsv', '+++ /dev/null', '@@ -1 +0,0 @@',
    '-../.git/annex/objects/aa/bb/SHA256E-s2900--abc.tsv/SHA256E-s2900--abc.tsv', '\\ No newline at end of file',
    'diff --git a/a.tsv b/a.tsv', 'new file mode 100644', 'index 000..222', '--- /dev/null', '+++ b/a.tsv', '@@ -0,0 +1 @@',
    '+/annex/objects/SHA256E-s3100--def.tsv', ''
  ].join('\n')
  const result = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: typeChange } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'binary')
  assert.equal(result.status, 'modified')
  assert.equal(result.oldSize, 2900)
  assert.equal(result.newSize, 3100)
})

test('getFileDiff does not mistake an ordinary text file for annexed data', async () => {
  const text = 'diff --git a/a.tsv b/a.tsv\nindex 111..222 100644\n--- a/a.tsv\n+++ b/a.tsv\n@@ -1 +1 @@\n-120000\n+/annex/objects/ is a folder\n'
  const result = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: text } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'text')
})

test('getFileDiff does not count "No newline at end of file" markers in the line totals or the patch', async () => {
  const body = '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n'
  const result = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: HEADER + body } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.totalLines, 3)
  assert.equal(result.patch, '@@ -1 +1 @@\n-a\n+b')
})

test('getFileDiff says "permissions only" for a mode change and "empty file" for an empty new or deleted file', async () => {
  const mode = 'diff --git a/a.tsv b/a.tsv\nold mode 100644\nnew mode 100755\n'
  const modeResult = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: mode } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.deepEqual([modeResult.kind, modeResult.note], ['note', 'Only the file permissions changed.'])
  const empty = 'diff --git a/a.tsv b/a.tsv\nnew file mode 100644\nindex 0000000..e69de29\n'
  const emptyResult = await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: empty } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })
  assert.deepEqual([emptyResult.kind, emptyResult.status, emptyResult.note], ['note', 'added', 'This is an empty file.'])
  const gone = 'diff --git a/a.tsv b/a.tsv\ndeleted file mode 100644\nindex e69de29..0000000\n'
  assert.equal((await new DataLadAdapter({ runner: diffRunner('/tmp/project', { diff: { stdout: gone } }) }).getFileDiff('/tmp/project', { path: 'a.tsv', against: 'HEAD' })).note, 'The file was empty and is now deleted.')
})

test('getFileDiff marks an untracked file longer than 1 MiB as cut by size, not by lines', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'diff-untracked-'))
  await writeFile(join(dir, 'a.tsv'), 'x'.repeat(1024 * 1024 + 10)) // a single huge line
  const result = await new DataLadAdapter({ runner: diffRunner(dir, { untracked: true }) }).getFileDiff(dir, { path: 'a.tsv', against: 'HEAD' })
  assert.equal(result.kind, 'text')
  assert.equal(result.byteLimited, true)
  assert.equal(result.truncated, false)
})

test('isInsideFolder is true below the folder, false beside or above it, and works for a drive or filesystem root', async () => {
  const { isInsideFolder } = await import('../src/datalad/adapter.js')
  const root = parse(process.cwd()).root
  assert.equal(isInsideFolder(root, join(root, 'a', 'b.txt')), true)
  assert.equal(isInsideFolder(join(root, 'a'), join(root, 'a', 'b.txt')), true)
  assert.equal(isInsideFolder(join(root, 'a'), join(root, 'ab', 'b.txt')), false)
  assert.equal(isInsideFolder(join(root, 'a'), join(root, 'b.txt')), false)
  assert.equal(isInsideFolder(join(root, 'a'), join(root, 'a')), false)
})

// A repository with nothing stored in git itself, for the tests that look at annexed files.
function noGitFiles(runner, ...repos) {
  for (const repo of repos) {
    runner.set('git', ['-C', repo, 'ls-files', '-z', '--stage'], {})
    runner.set('git', ['-C', repo, 'ls-files', '-z', '--deleted'], {})
    runner.set('git', ['-C', repo, 'grep', '--cached', '-I', '-z', '-l', '-e', '^/annex/objects/'], { exitCode: 1, failed: true })
  }
}

test('listDataFiles lists annexed files of the root and each subdataset with presence and size, and skips repos without annex', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-data-files-'))
  await writeFile(
    join(root, '.gitmodules'),
    '[submodule "a"]\n\tpath = sub-01\n\turl = ../a\n[submodule "b"]\n\tpath = sub-02\n\turl = ../b\n'
  )
  const runner = new FakeRunner()
  const ok = (stdout) => ({ stdout })
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], ok('true\n'))
  const sub = join(root, 'sub-01')
  const fmt = '--format=${file}\\t${bytesize}\\n'
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], ok('u1\n'))
  runner.set('git', ['-C', root, 'annex', 'find', '--in=here', fmt], ok('big.dat\t2048\nnäme.txt\t5\n'))
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in=here', fmt], ok(''))
  runner.set('git', ['-C', sub, 'config', '--get', 'annex.uuid'], ok('u2\n'))
  runner.set('git', ['-C', sub, 'annex', 'find', '--in=here', fmt], ok(''))
  runner.set('git', ['-C', sub, 'annex', 'find', '--not', '--in=here', fmt], ok('func/run1.nii\t\n'))
  runner.set('git', ['-C', join(root, 'sub-02'), 'config', '--get', 'annex.uuid'], { exitCode: 1, failed: true }) // unset -> skipped

  noGitFiles(runner, root, sub, join(root, 'sub-02'))
  const files = await new DataLadAdapter({ runner }).listDataFiles(root)

  assert.deepEqual(files, [
    { path: 'big.dat', present: true, bytes: 2048 },
    { path: 'näme.txt', present: true, bytes: 5 },
    { path: 'sub-01/func/run1.nii', present: false, bytes: null }
  ])
  assert.equal(runner.calls.filter((c) => c.args.includes('find')).length, 4)
})

// Runner for many subdatasets: counts repos in flight, finishes later repos first.
async function manyReposRunner(count) {
  const root = await mkdtemp(join(tmpdir(), 'dlad-data-many-'))
  let modules = ''
  for (let i = 0; i < count; i++) modules += `[submodule "s${i}"]\n\tpath = s${i}\n\turl = ../s${i}\n`
  await writeFile(join(root, '.gitmodules'), modules)
  const state = { inFlight: new Set(), max: 0 }
  const runner = {
    async run(command, args = []) {
      const repo = args[1]
      const ok = (stdout = '') => ({ command, args, exitCode: 0, stdout, stderr: '', failed: false })
      if (args.includes('--is-inside-work-tree')) return ok('true\n')
      if (args.includes('annex.uuid')) {
        state.inFlight.add(repo)
        state.max = Math.max(state.max, state.inFlight.size)
        const n = Number(/s(\d+)$/.exec(repo)?.[1] ?? 0)
        await new Promise((resolve) => setTimeout(resolve, (count - n) * 3)) // later repos finish first
        return ok('u\n')
      }
      if (args.includes('annex')) {
        const done = () => state.inFlight.delete(repo)
        if (args.includes('--not')) { done(); return ok('') }
        return ok(`f.dat\t1\n`)
      }
      return ok()
    }
  }
  return { root, runner, state }
}

test('listDataFiles works on several repos at once, never more than 8, and keeps the order', async () => {
  const { root, runner, state } = await manyReposRunner(20)
  const files = await new DataLadAdapter({ runner }).listDataFiles(root)
  assert.ok(state.max > 1, 'repos should run concurrently')
  assert.ok(state.max <= 8, `at most 8 at once, saw ${state.max}`)
  assert.deepEqual(files.map((f) => f.path), ['f.dat', ...Array.from({ length: 20 }, (_, i) => `s${i}/f.dat`)])
})

test('listDataFiles keeps a tab inside a file name', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-data-tab-'))
  const runner = new FakeRunner()
  const fmt = '--format=${file}\\t${bytesize}\\n'
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { stdout: 'u\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--in=here', fmt], { stdout: 'a\tb.dat\t7\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in=here', fmt], { stdout: '' })
  noGitFiles(runner, root)
  assert.deepEqual(await new DataLadAdapter({ runner }).listDataFiles(root), [{ path: 'a\tb.dat', present: true, bytes: 7 }])
})

test('listDataFiles throws a plain error when git annex find fails, but skips a repo with annex.uuid unset', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-data-fail-'))
  const runner = new FakeRunner()
  const fmt = '--format=${file}\\t${bytesize}\\n'
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { stdout: 'u\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--in=here', fmt], { stdout: 'a.dat\t1\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--not', '--in=here', fmt], { exitCode: 1, failed: true })
  noGitFiles(runner, root)
  await assert.rejects(new DataLadAdapter({ runner }).listDataFiles(root), /could not list the data files/i)

  const unset = new FakeRunner()
  unset.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  unset.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { exitCode: 1, failed: true })
  noGitFiles(unset, root)
  assert.deepEqual(await new DataLadAdapter({ runner: unset }).listDataFiles(root), [])

  const broken = new FakeRunner() // uuid check fails for another reason (exit 128)
  broken.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  broken.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { exitCode: 128, failed: true })
  await assert.rejects(new DataLadAdapter({ runner: broken }).listDataFiles(root), /could not list the data files/i)
})

test('installSubdatasets is gone: it is not a curated command', async () => {
  await assert.rejects(new DataLadAdapter({ runner: new FakeRunner() }).runCommand('installSubdatasets', { projectPath: '/tmp/project', paths: ['sub-a'] }), /Unsupported command/)
})

for (const commandName of ['get', 'drop']) {
  test(`${commandName} refuses paths outside the project`, async () => {
    const adapter = new DataLadAdapter({ runner: new FakeRunner() })
    for (const p of ['../x', '/etc/passwd', 'C:\\x', 'a/../../b', 'a\0b']) {
      await assert.rejects(adapter.runCommand(commandName, { projectPath: '/tmp/project', paths: [p] }), /inside the project/, JSON.stringify(p))
    }
  })

  test(`${commandName} accepts project-relative paths`, async () => {
    for (const p of ['sub-01/ses-1/func/a.nii.gz', 'sübjekt/ä.txt']) {
      const runner = new FakeRunner()
      runner.set('datalad', ['-C', '/tmp/project', commandName, ...(commandName === 'drop' ? ['--what', 'filecontent'] : []), '--', p], {})
      const result = await new DataLadAdapter({ runner }).runCommand(commandName, { projectPath: '/tmp/project', paths: [p] })
      assert.equal(result.ok, true, p)
    }
  })
}

test('drop uses --what filecontent and never --reckless', async () => {
  const runner = new FakeRunner()
  runner.set('datalad', ['-C', '/tmp/project', 'drop', '--what', 'filecontent', '--', 'a.bin'], {})
  await new DataLadAdapter({ runner }).runCommand('drop', { projectPath: '/tmp/project', paths: ['a.bin'] })
  assert.ok(!runner.calls[0].args.includes('--reckless'))
  assert.ok(runner.calls[0].args.includes('filecontent'))
})

test('dropReckless builds the reckless command', async () => {
  const runner = new FakeRunner()
  const args = ['-C', '/tmp/project', 'drop', '--what', 'filecontent', '--reckless', 'kill', '--', 'a.bin', 'b/c.bin']
  runner.set('datalad', args, {})
  await new DataLadAdapter({ runner }).runCommand('dropReckless', { projectPath: '/tmp/project', paths: ['a.bin', 'b/c.bin'] })
  assert.deepEqual(runner.calls[0].args, args)
  assert.equal(runner.calls[0].options.cwd, '/tmp/project')
})

test('dropReckless is refused without paths', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  await assert.rejects(adapter.runCommand('dropReckless', { projectPath: '/tmp/project', paths: [] }), /non-empty/)
  await assert.rejects(adapter.runCommand('dropReckless', { projectPath: '/tmp/project' }), /paths/)
})

test('dropReckless refuses ../x', async () => {
  const adapter = new DataLadAdapter({ runner: new FakeRunner() })
  await assert.rejects(adapter.runCommand('dropReckless', { projectPath: '/tmp/project', paths: ['../x'] }), /inside the project/)
})

test('--reckless is built only in the dropReckless case', () => {
  const src = readFileSync(new URL('../src/datalad/adapter.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const hits = [...src.matchAll(/'--reckless'/g)]
  assert.equal(hits.length, 1)
  const start = src.indexOf("case 'dropReckless'")
  assert.ok(start > 0 && hits[0].index > start && hits[0].index < src.indexOf('default:', start))
})

// "Does the place this project came from accept changes?" lives in the project's own git settings.
// It only steers wording and buttons: Publish is always really tried, so a wrong value grants or blocks nothing.
function sourceRunner(root, getOut) {
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  if (getOut) runner.set('git', ['-C', root, 'config', '--local', '--get', 'worldline.sourceAccepts'], getOut)
  return runner
}

test('getSourceAccepts returns only exactly yes or no, from the local settings', async () => {
  for (const [out, expected] of [['yes\n', 'yes'], ['no\n', 'no'], ['maybe\n', null], ['YES\n', null], ['yes; rm -rf /\n', null], ['', null]]) {
    const runner = sourceRunner('/p', { stdout: out })
    assert.equal(await new DataLadAdapter({ runner }).getSourceAccepts('/p'), expected, JSON.stringify(out))
  }
  assert.equal(await new DataLadAdapter({ runner: sourceRunner('/p', { exitCode: 1, failed: true }) }).getSourceAccepts('/p'), null)
})

test('setSourceAccepts writes only yes or no, to the local settings, without a shell', async () => {
  const runner = sourceRunner('/p')
  runner.set('git', ['-C', '/p', 'config', '--local', 'worldline.sourceAccepts', 'no'], {})
  await new DataLadAdapter({ runner }).setSourceAccepts('/p', 'no')
  assert.ok(runner.calls.some((c) => c.args.join(' ') === '-C /p config --local worldline.sourceAccepts no'))
  for (const bad of ['maybe', '', null, undefined, 'yes\nno', '--unset']) {
    await assert.rejects(new DataLadAdapter({ runner }).setSourceAccepts('/p', bad), /yes or no/)
  }
})

test('clearSourceAccepts removes the local setting and tolerates it being absent', async () => {
  const runner = sourceRunner('/p')
  runner.set('git', ['-C', '/p', 'config', '--local', '--unset', 'worldline.sourceAccepts'], { exitCode: 5, failed: true })
  assert.deepEqual(await new DataLadAdapter({ runner }).clearSourceAccepts('/p'), { ok: true })
  assert.ok(runner.calls.some((c) => c.args.includes('--unset')))
})

test('the source-accepts setting needs a git project', async () => {
  const runner = new FakeRunner() // is-inside-work-tree unmocked => fails
  await assert.rejects(new DataLadAdapter({ runner }).setSourceAccepts('/p', 'yes'), /not a git repository/)
})

test('getProjectHealth carries sourceAccepts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-sa-'))
  const runner = sourceRunner(root, { stdout: 'no\n' })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { stdout: 'origin/main\n' })
  runner.set('git', ['-C', root, 'rev-list', '--left-right', '--count', 'origin/main...HEAD'], { stdout: '0\t3\n' })
  const health = await new DataLadAdapter({ runner }).getProjectHealth(root)
  assert.equal(health.sourceAccepts, 'no')
})

test('a remote the app added itself counts as one you can publish to', async () => {
  const runner = sourceRunner('/p')
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'main\n' })
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=backup/main'], {})
  runner.set('git', ['-C', '/p', 'config', '--local', 'worldline.sourceAccepts', 'yes'], {})
  await new DataLadAdapter({ runner }).trackRemote('/p', 'backup')
  assert.ok(runner.calls.some((c) => c.args.join(' ') === '-C /p config --local worldline.sourceAccepts yes'))
})

// macOS: the install script's private Python wins over the system python3 (Apple's is 3.9).
test('checkEnvironment reports the private environment Python when there is one, not the system python3', async () => {
  const runner = new FakeRunner()
  runner.set('/env/bin/python3', ['--version'], { stdout: 'Python 3.12.13\n' })
  runner.set('python3', ['--version'], { stdout: 'Python 3.9.6\n' })
  runner.set('datalad', ['--version'], { stdout: 'datalad 1.8.0\n' })
  runner.set('git', ['annex', 'version'], { stdout: 'git-annex version: 10.20261026\n' })
  const diagnostics = await new DataLadAdapter({ runner, privatePython: '/env/bin/python3' }).checkEnvironment()
  assert.equal(diagnostics.python.version, 'Python 3.12.13')
})

test('getDeletionRisk counts unsaved changes, unsent saves and data that exists only on this computer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-risk-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'status', '--porcelain'], { stdout: ' M a.txt\n?? b.txt\n' })
  runner.set('git', ['-C', root, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { stdout: 'origin/main\n' })
  runner.set('git', ['-C', root, 'rev-list', '--left-right', '--count', 'origin/main...HEAD'], { stdout: '0\t3\n' })
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { stdout: 'abc\n' })
  runner.set('git', ['-C', root, 'annex', 'find', '--in', 'here', '--not', '--copies', '2'], { stdout: 'a.nii\nb.nii\nc.nii\n' })
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.deepEqual(risk, { hasRemote: true, unsavedChanges: 2, unsentSaves: 3, onlyHereCount: 3 })
})

test('getDeletionRisk says so when there is no remote and the annex count is unknown', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-risk-none-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'status', '--porcelain'], { stdout: '' })
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.deepEqual(risk, { hasRemote: false, unsavedChanges: 0, unsentSaves: null, onlyHereCount: null })
})

test('getDeletionRisk does not start git-annex in a plain git project: no annex.uuid means no annexed data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-risk-plain-'))
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'status', '--porcelain'], { stdout: '' })
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { exitCode: 1, failed: true })
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.equal(risk.onlyHereCount, 0)
  assert.equal(runner.calls.some((call) => call.args.includes('annex')), false)
})

async function nestedProject(prefix, { installed = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), prefix))
  await writeFile(join(root, '.gitmodules'), '[submodule "sub-A"]\n\tpath = sub-A\n\turl = ../sub-A.git\n')
  if (installed) {
    await mkdir(join(root, 'sub-A', '.git'), { recursive: true })
  } else {
    await mkdir(join(root, 'sub-A'))
  }
  const runner = new FakeRunner()
  runner.set('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { stdout: 'true\n' })
  runner.set('git', ['-C', root, 'status', '--porcelain'], { stdout: '' })
  runner.set('git', ['-C', root, 'config', '--get', 'annex.uuid'], { exitCode: 1, failed: true })
  return { root, sub: join(root, 'sub-A'), runner }
}

test('getDeletionRisk also counts what is only in the nested datasets (BIDS subjects)', async () => {
  const { root, sub, runner } = await nestedProject('dlad-risk-nested-')
  runner.set('git', ['-C', sub, 'status', '--porcelain'], { stdout: ' M a.txt\n' })
  runner.set('git', ['-C', sub, 'config', '--get', 'annex.uuid'], { stdout: 'abc\n' })
  runner.set('git', ['-C', sub, 'annex', 'find', '--in', 'here', '--not', '--copies', '2'], { stdout: 'x.nii\ny.nii\n' })
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.deepEqual(risk, { hasRemote: false, unsavedChanges: 1, unsentSaves: null, onlyHereCount: 2 })
})

test('getDeletionRisk skips a nested dataset that is not installed (its folder would answer for the parent)', async () => {
  const { root, sub, runner } = await nestedProject('dlad-risk-uninstalled-', { installed: false })
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.deepEqual(risk, { hasRemote: false, unsavedChanges: 0, unsentSaves: null, onlyHereCount: 0 })
  assert.equal(runner.calls.some((call) => call.args[1] === sub), false)
})

test('getDeletionRisk: a nested dataset that cannot be checked makes the answer "unknown", never "none"', async () => {
  const { root, runner } = await nestedProject('dlad-risk-nested-fail-')
  // nothing mocked for sub-A: every command there fails
  const adapter = new DataLadAdapter({ runner })

  const risk = await adapter.getDeletionRisk(root)

  assert.equal(risk.unsavedChanges, null)
  assert.equal(risk.onlyHereCount, null)
})

test('fetchRemote fetches every branch of that one remote, with no hooks, prompts, tags or submodules', async () => {
  const runner = new FakeRunner()
  const fetchArgs = ['-C', '/p', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.askPass=', '-c', 'credential.interactive=false',
    'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--refmap=', '--', 'openneuro', '+refs/heads/*:refs/remotes/openneuro/*']
  runner.set('git', fetchArgs, {})
  const result = await new DataLadAdapter({ runner }).runCommand('fetchRemote', { projectPath: '/p', remoteName: 'openneuro' })
  assert.equal(result.ok, true)
  const call = runner.calls.find((c) => c.args.includes('fetch'))
  assert.deepEqual(call.args, fetchArgs)
  assert.deepEqual(call.options.env, { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' })
  assert.ok(call.options.timeoutMs > 20_000)
})

test('fetchRemote refuses an unsafe remote name before anything runs', async () => {
  const runner = new FakeRunner()
  await assert.rejects(new DataLadAdapter({ runner }).runCommand('fetchRemote', { projectPath: '/p', remoteName: '-x' }), /remote ?name|cannot start with -/i)
  assert.equal(runner.calls.filter((c) => c.args.includes('fetch')).length, 0)
})

// git config --get exits 1 when the branch follows nothing.
const NO_UPSTREAM = { exitCode: 1, failed: true }

test('trackRemote with accepts no remembers "no", after checking the remote has the branch', async () => {
  const runner = sourceRunner('/p')
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'main\n' })
  runner.set('git', ['-C', '/p', 'config', '--get', 'branch.main.merge'], NO_UPSTREAM)
  runner.set('git', ['-C', '/p', 'rev-parse', '--verify', '-q', 'refs/remotes/openneuro/main'], { stdout: 'abc\n' })
  runner.set('git', ['-C', '/p', 'branch', '--set-upstream-to=openneuro/main'], {})
  runner.set('git', ['-C', '/p', 'config', '--local', 'worldline.sourceAccepts', 'no'], {})
  assert.deepEqual(await new DataLadAdapter({ runner }).trackRemote('/p', 'openneuro', { accepts: 'no' }), { ok: true, upstream: 'openneuro/main' })
  const lines = runner.calls.map((c) => c.args.join(' '))
  assert.ok(lines.includes('-C /p config --local worldline.sourceAccepts no'))
  assert.ok(!lines.includes('-C /p config --local worldline.sourceAccepts yes'))
})

test('trackRemote with accepts no refuses in plain words when the remote has no such branch, and never guesses one', async () => {
  const runner = sourceRunner('/p')
  runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'adjusted/main(unlocked)\n' })
  runner.set('git', ['-C', '/p', 'config', '--get', 'branch.adjusted/main(unlocked).merge'], NO_UPSTREAM)
  runner.set('git', ['-C', '/p', 'config', '--get', 'branch.main.merge'], NO_UPSTREAM)
  await assert.rejects(new DataLadAdapter({ runner }).trackRemote('/p', 'openneuro', { accepts: 'no' }), /^Error: openneuro has no branch called main\.$/)
  assert.ok(!runner.calls.some((c) => c.args.some((a) => String(a).startsWith('--set-upstream-to'))))
  assert.ok(!runner.calls.some((c) => c.args.includes('worldline.sourceAccepts')))
})

test('trackRemote with accepts no refuses on an adjusted branch whose base branch already sends somewhere, and when git cannot tell', async () => {
  for (const baseAnswer of [{ stdout: 'refs/heads/main\n' }, { exitCode: 128, failed: true }]) {
    const runner = sourceRunner('/p')
    runner.set('git', ['-C', '/p', 'branch', '--show-current'], { stdout: 'adjusted/main(unlocked)\n' })
    runner.set('git', ['-C', '/p', 'config', '--get', 'branch.adjusted/main(unlocked).merge'], NO_UPSTREAM)
    runner.set('git', ['-C', '/p', 'config', '--get', 'branch.main.merge'], baseAnswer)
    await assert.rejects(new DataLadAdapter({ runner }).trackRemote('/p', 'openneuro', { accepts: 'no' }), /already has a place for its saves/)
    assert.ok(!runner.calls.some((c) => c.args.some((a) => String(a).startsWith('--set-upstream-to'))))
    assert.ok(!runner.calls.some((c) => c.args.includes('worldline.sourceAccepts')))
  }
})

test('trackRemote accepts only yes or no', async () => {
  await assert.rejects(new DataLadAdapter({ runner: new FakeRunner() }).trackRemote('/p', 'backup', { accepts: 'maybe' }), /yes or no/)
})
