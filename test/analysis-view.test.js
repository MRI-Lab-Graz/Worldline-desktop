import test from 'node:test'
import assert from 'node:assert/strict'
import {
  branchRows, branchesToOffer, displayName, markConfirmText, markedText, newAnalysisProblem, rawDataBanner
} from '../src/gui/renderer/analysis-view.js'
import { mergeBannerModel } from '../src/gui/renderer/merge-ui.js'

const info = (extra = {}) => ({
  rawBranch: 'main', current: 'main', kind: 'raw', analyses: ['analysis/a'], inAnalysisFolder: false,
  branches: [{ name: 'analysis/a', kind: 'analysis' }, { name: 'idea', kind: 'other' }, { name: 'main', kind: 'raw' }],
  ...extra
})
const row = (rows, name) => rows.find((r) => r.name === name)

test('raw data folder: the raw row cannot be marked, an analysis gets Open, any other branch Switch', () => {
  const rows = branchRows(info())
  assert.deepEqual(row(rows, 'main'), { name: 'main', label: 'main', what: 'Raw data, open now', switchState: 'disabled', action: null })
  assert.deepEqual(row(rows, 'analysis/a'), { name: 'analysis/a', label: 'analysis/a', what: 'Analysis', switchState: 'on', action: 'Open' })
  assert.deepEqual(row(rows, 'idea'), { name: 'idea', label: 'idea', what: 'Other branch', switchState: 'off', action: 'Switch' })
})

test('away from the raw data, its row offers Switch back, also from a folder standing on an analysis branch', () => {
  assert.equal(row(branchRows(info({ current: 'idea', kind: 'other' })), 'main').action, 'Switch')
  const stuck = branchRows(info({ current: 'analysis/a', kind: 'analysis' }))
  assert.equal(row(stuck, 'main').action, 'Switch')
  assert.equal(row(stuck, 'analysis/a').action, 'Open') // never Switch for an analysis
})

test('in an analysis folder nothing can be switched, opened or marked', () => {
  const rows = branchRows(info({ current: 'analysis/a', kind: 'analysis', inAnalysisFolder: true }))
  assert.deepEqual(rows.map((r) => [r.switchState, r.action]), [['disabled', null], ['disabled', null], ['disabled', null]])
  assert.equal(row(rows, 'analysis/a').what, 'Analysis, open now')
})

test('git-annex and adjusted branches are not listed, and nothing is made up without information', () => {
  const rows = branchRows(info({ branches: [{ name: 'git-annex', kind: 'other' }, { name: 'adjusted/main(unlocked)', kind: 'other' }, { name: 'main', kind: 'raw' }] }))
  assert.deepEqual(rows.map((r) => r.name), ['main'])
  assert.deepEqual(branchRows(null), [])
})

test('invisible and text-reordering characters are not shown', () => {
  assert.equal(displayName('analysis/‮gpj​.a⁦'), 'analysis/gpj.a')
  const [first] = branchRows(info({ branches: [{ name: 'a‮b', kind: 'other' }] }))
  assert.equal(first.label, 'ab')
  assert.equal(first.name, 'a‮b') // git still gets the real name
})

test('the raw data folder offers no analysis to switch to or merge, adjusted forms included', () => {
  const names = ['adjusted/analysis/a(unlocked)', 'analysis/a', 'idea', 'main']
  assert.deepEqual(branchesToOffer(names, info()), ['idea', 'main'])
  assert.deepEqual(branchesToOffer(names, null), names)
  assert.deepEqual(branchesToOffer(names, info({ inAnalysisFolder: true })), []) // an analysis folder stays where it is
})

test('the new analysis name: nothing typed after analysis/ is caught in plain words', () => {
  for (const name of ['', '  ', 'analysis/']) assert.match(newAnalysisProblem(name), /Type a name/)
  assert.equal(newAnalysisProblem('analysis/freesurfer'), null)
  assert.equal(newAnalysisProblem('derivatives'), null)
})

test('what is said about marks is honest: Send does not send a branch that is not open', () => {
  assert.match(markedText(true), /Send my saves only sends the branch that is open/)
  assert.match(markedText(true), /open this analysis and send from there/)
  assert.match(markedText(false), /only on this computer/)
  assert.match(markConfirmText('analysis/‮a'), /^Stop treating "analysis\/a" as an analysis\?/)
  assert.match(markConfirmText('x'), /Others keep seeing it as an analysis/)
})

const snapshot = (mergeBranch, sides = { ours: true, theirs: true }) =>
  ({ mergeInProgress: true, mergeBranch, conflicts: [{ path: 'a.txt', sides }] })
const banner = (s, i) => rawDataBanner(mergeBannerModel(s, i.current), s, i)
const inFolder = info({ current: 'analysis/a', kind: 'analysis', inAnalysisFolder: true })

test('a conflict with new raw data can only keep the raw data version', () => {
  const model = banner(snapshot('origin/main'), inFolder)
  assert.equal(model.rawOnly, true)
  assert.equal(model.conflicts[0].theirsLabel, "Keep the raw data's version")
  assert.match(model.summary, /Only the raw data's version can be kept/)
  assert.match(model.summary, /Cancel Merge/)
  assert.equal(banner(snapshot('origin/main', { ours: true, theirs: false }), inFolder).conflicts[0].theirsLabel, 'Keep it deleted')
})

test('any other merge keeps both choices', () => {
  assert.equal(banner(snapshot('origin/analysis/a'), inFolder).rawOnly, undefined)
  assert.equal(banner(snapshot('origin/main'), info()).rawOnly, undefined)
  assert.equal(banner({ mergeInProgress: false }, inFolder).visible, false)
})
