import test from 'node:test'
import assert from 'node:assert/strict'
import {
  branchRows, branchesToOffer, describeView, displayName, markConfirmText, markedText, newAnalysisProblem, proposedName, viewWords,
  rawDataBanner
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
  assert.deepEqual(row(rows, 'main'), { name: 'main', label: 'main', what: 'Original, open now', switchState: 'disabled', action: null })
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

const folder = (extra = {}) => info({ current: 'analysis/a', kind: 'analysis', inAnalysisFolder: true, ...extra })

test('a project without any analysis shows nothing new, and neither does nothing loaded', () => {
  for (const i of [null, undefined, info({ analyses: [] }), info({ analyses: [], kind: 'raw', rawBranch: null })]) {
    assert.equal(describeView(i).show, false)
  }
})

test('raw data and an analysis are named in words on the banner, with no second line by the Save button', () => {
  assert.deepEqual(describeView(info()), {
    show: true, mode: 'raw', banner: 'You are working on the original', saveLabel: '',
    choices: ['analysis/a'], chosen: null, rawGoes: null
  })
  assert.deepEqual(describeView(folder()), {
    show: true, mode: 'analysis', banner: 'You are working on analysis: analysis/a', saveLabel: '',
    choices: ['analysis/a'], chosen: 'analysis/a', rawGoes: 'folder'
  })
  const idea = describeView(info({ current: 'idea', kind: 'other' }))
  assert.equal(idea.mode, 'raw')
  assert.equal(idea.banner, 'You are working on the original (branch: idea)')
  assert.equal(idea.rawGoes, 'switch') // on another branch: Raw data takes you to the raw data branch
})

test('a raw data folder standing on an analysis never claims raw data, and Raw data switches back', () => {
  const view = describeView(info({ current: 'analysis/a', kind: 'analysis' }))
  assert.equal(view.mode, 'unknown')
  assert.equal(view.chosen, null)
  assert.equal(view.rawGoes, 'switch')
  assert.match(view.banner, /^This is the original folder, but it is on an analysis: analysis\/a\./)
  assert.doesNotMatch(view.banner, /You are working on/)
  assert.doesNotMatch(view.saveLabel, /goes into the (raw data|analysis)/)
})

test('whatever cannot be told looks like neither, and says so with the reason', () => {
  const cases = [
    [info({ kind: 'unknown', analyses: [], reason: 'An analysis label could not be read.' }), null],
    [info({ kind: 'unknown', current: null, reason: 'This folder is not on any branch. Switch back to main first.' }), 'switch'],
    [folder({ kind: 'unknown' }), 'folder'],
    [folder({ kind: 'raw', analyses: [], current: 'analysis/a' }), 'folder'],
    [folder({ kind: 'other', current: 'idea' }), 'folder'],
    [{ failed: true }, null]
  ]
  for (const [i, rawGoes] of cases) {
    const view = describeView(i)
    assert.deepEqual([view.show, view.mode, view.chosen, view.rawGoes], [true, 'unknown', null, rawGoes], JSON.stringify(i))
    assert.match(view.banner, /cannot tell/)
    assert.doesNotMatch(view.banner, /You are working on/)
    assert.match(view.saveLabel, /cannot tell/)
  }
  assert.match(describeView(cases[0][0]).banner, /An analysis label could not be read\./)
})

test('an analysis folder on no branch says nothing about a branch', () => {
  assert.doesNotMatch(describeView(folder({ kind: 'raw', analyses: [], current: null })).banner, /\(it is on/)
})

test('the banner hides invisible characters in branch names', () => {
  const view = describeView(folder({ current: 'analysis/\u202egpj', analyses: ['analysis/\u202egpj'] }))
  assert.equal(view.banner, 'You are working on analysis: analysis/gpj')
})

test('BIDS and PRISM projects get derivatives proposed, others analysis/', () => {
  assert.equal(proposedName(info(), true), 'derivatives')
  assert.equal(proposedName(null, true), 'derivatives')
  assert.equal(proposedName(info(), false), 'analysis/')
  for (const name of ['Derivatives', 'derivatives/x']) {
    assert.equal(proposedName(info({ branches: [{ name, kind: 'analysis' }] }), true), 'analysis/')
  }
})

test('"Marked." stays true when the analysis folder is already there', () => {
  assert.match(markedText(true, true), /^Marked, on this computer\./)
  assert.match(markedText(true, true), /folder already made for this analysis does not get this change/)
  assert.doesNotMatch(markedText(true, true), /open this analysis and send/)
})

test('the open branch that is not the raw data has its switch off, with the reason', () => {
  const rows = branchRows(info({ current: 'idea', kind: 'other' }))
  assert.equal(row(rows, 'idea').switchState, 'disabled')
  assert.equal(row(rows, 'idea').switchNote, 'To change this, switch to the original first.')
  assert.equal(row(rows, 'analysis/a').switchNote, undefined)
  assert.equal(row(branchRows(info({ current: 'idea', kind: 'other', rawBranch: null })), 'idea').switchNote,
    'To change this, switch to another branch first.')
})

const none = (extra = {}) => info({ current: 'main', kind: 'raw', rawBranch: null, analyses: [], branches: [{ name: 'main', kind: 'other' }], ...extra })

test('a BIDS or PRISM project always shows the two buttons, also before there is an analysis', () => {
  const view = describeView(none(), { dataset: true })
  assert.deepEqual([view.show, view.mode, view.banner, view.choices, view.rawGoes], [true, 'raw', 'You are working on raw data', [], null])
  assert.ok(!view.offer)
  assert.equal(describeView(null, { dataset: true }).show, false) // no repository: nothing to tell apart
})

test('any other project is told about analyses without changing its look', () => {
  const view = describeView(none())
  assert.deepEqual([view.show, view.offer], [false, true])
  assert.ok(!describeView(null).offer)
  assert.ok(!describeView(info()).offer) // has one already
})

test('BIDS and PRISM projects say raw data and derivatives; flat ones say original and analysis', () => {
  const dataset = { dataset: true }
  const rows = branchRows(info(), dataset)
  assert.equal(row(rows, 'main').what, 'Raw data, open now')
  assert.equal(row(rows, 'analysis/a').what, 'Derivatives')
  assert.equal(describeView(info(), dataset).banner, 'You are working on raw data')
  assert.equal(describeView(folder(), dataset).banner, 'You are working on derivatives: analysis/a')
  assert.match(describeView(info({ current: 'analysis/a', kind: 'analysis' }), dataset).banner, /^This is the raw data folder, but it is on derivatives: analysis\/a\..*Choose Raw data /)
  assert.match(describeView(folder({ kind: 'other', current: 'idea' }), dataset).banner, /Choose Raw data to leave it/)
  assert.match(describeView(info({ kind: 'unknown' }), dataset).banner, /whether this is raw data or derivatives\./)
  assert.match(describeView(info({ kind: 'unknown' })).banner, /whether this is the original or an analysis\./)
  assert.match(describeView(folder({ kind: 'other', current: 'idea' })).banner, /Choose Original to leave it/)
})

test('the two switch buttons are named by project type', () => {
  assert.deepEqual(viewWords(true), { raw: 'Raw data', analysis: 'Derivatives' })
  assert.deepEqual(viewWords(false), { raw: 'Original', analysis: 'Analysis' })
})

const CLOSED_BANNER = 'You are working on raw data. The raw data is closed: subject data cannot be changed.'

test('closed raw data says so on the banner, also in a project without analyses; an open one is unchanged', () => {
  const closed = describeView(info({ closed: true }), { dataset: true })
  assert.equal(closed.banner, CLOSED_BANNER)
  assert.equal(closed.show, true)
  assert.equal(describeView(info({ closed: true, analyses: [] }), { dataset: true }).banner, CLOSED_BANNER)
  assert.equal(describeView(info({ closed: true, analyses: [] }), { dataset: true }).show, true)
  assert.equal(describeView(info(), { dataset: true }).banner, 'You are working on raw data')
  assert.equal(describeView(info({ analyses: [], closed: false })).show, false)
  // Analysis views stay as they are.
  assert.equal(describeView(info({ current: 'analysis/a', kind: 'analysis', inAnalysisFolder: true, closed: true })).banner, 'You are working on analysis: analysis/a')
})
