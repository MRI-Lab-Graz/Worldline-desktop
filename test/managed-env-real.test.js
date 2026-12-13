import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ensureEnv, envBin, envStatus, resolveUv } from '../src/datalad/managed-env.js'
import { checkProject } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

// Opt-in (DLAD_REAL_UV=1): real bundled uv, real network. Proves the auto-update swap works for real:
// an env built at <dir>.next and renamed to <dir> must still start (entry points must not hard-code the build path).
const uvPath = resolveUv(fileURLToPath(new URL('../build', import.meta.url)))
const lockPath = fileURLToPath(new URL('../build/prism-requirements.txt', import.meta.url))
const skip = process.env.DLAD_REAL_UV !== '1' ? 'set DLAD_REAL_UV=1 to run' : !existsSync(uvPath) && 'bundled uv missing (build/uv)'

test('real uv: an env built at env.next still works after the rename to env', { skip, timeout: 20 * 60 * 1000 }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'real uv '))
  try {
    const runner = new ProcessRunner()
    const next = join(base, 'env.next')
    const built = await ensureEnv({ runner, uvPath, envDir: next, lockPath, source: 'auto-update' })
    assert.equal(built.ready, true, JSON.stringify(built.failure))
    const envDir = join(base, 'env')
    await rename(next, envDir)
    const status = await envStatus({ runner, envDir })
    console.log('after swap:', status)
    assert.equal(status.ready, true)
    const pinned = readFileSync(lockPath, 'utf8').match(/^prism-validator==(\S+)/m)[1]
    assert.ok(status.validatorVersion.includes(pinned), status.validatorVersion)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

// prism-validator up to 1.27.0 answered "No subjects found" for a study without session folders.
test('real uv: the shipped validator accepts a PRISM study without sessions that holds behavioural data only', { skip, timeout: 20 * 60 * 1000 }, async () => {
  const base = await mkdtemp(join(tmpdir(), 'real uv '))
  try {
    const runner = new ProcessRunner()
    const envDir = join(base, 'env')
    const built = await ensureEnv({ runner, uvPath, envDir, lockPath })
    assert.equal(built.ready, true, JSON.stringify(built.failure))
    const study = join(base, 'my study')
    await mkdir(join(study, 'sub-01', 'beh'), { recursive: true })
    execFileSync('git', ['init', '-q', study])
    const adapter = new DataLadAdapter()
    await adapter.ensureBidsMarker(study, { authors: ['Ada Lovelace'], keywords: ['memory', 'behaviour', 'ageing'] })
    await adapter.ensurePrismMarker(study)
    await writeFile(join(study, 'sub-01', 'beh', 'sub-01_task-nback_beh.tsv'), 'onset\tduration\n1\t1\n')
    // The task's description sits at the top of the study, so the participant folder holds the data file only.
    await writeFile(join(study, 'task-nback_beh.json'), JSON.stringify({ TaskName: 'nback' }))
    await writeFile(join(study, 'participants.tsv'), 'participant_id\nsub-01\n')
    await writeFile(join(study, 'README'), 'A small behavioural study of reaction times.\n')
    const validatorBin = envBin(envDir, 'prism-validator')
    const result = await checkProject({ runner, projectPath: study, validatorBin, checkValidator: async () => true, fresh: true })
    assert.equal(result.verdict, 'valid', JSON.stringify(result))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
