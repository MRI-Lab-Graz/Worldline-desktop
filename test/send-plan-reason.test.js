// When a send has to visit every folder, the command log says why (a person cannot guess it from "folder 11 of 122").
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { foldersToSend } from '../src/datalad/send-plan.js'

test('a folder that cannot be checked is named when the plan gives up', async () => {
  const project = mkdtempSync(join(tmpdir(), 'dlad-plan-'))
  for (const sub of ['sub-01', 'sub-02']) mkdirSync(join(project, sub, '.git'), { recursive: true })
  const runner = { run: async () => ({ failed: true, exitCode: 128, stdout: '', stderr: '' }) } // not on a branch
  const notes = []
  const result = await foldersToSend({ runner, projectPath: project, remoteName: 'origin', folders: [join(project, 'sub-01'), join(project, 'sub-02')], note: (text) => notes.push(text) })
  assert.equal(result, null)
  assert.equal(notes.length, 1)
  assert.match(notes[0], /could not check sub-0[12] against the server/)
})
