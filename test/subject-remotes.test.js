import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSshAddress } from '../src/gui/ssh-browse.js'
import { underFavorite, wantedOrigin, ensureSshArgs, parseEnsureOutput } from '../src/datalad/subject-remotes.js'

const P = { host: 'labhost', path: '/data/lab-repository/proj' }
const HOSTILE = ['sub-1;touch x', 'sub-$(id)', '../x', 'sub-a b', '-oProxyCommand=x', 'sub-１', '', 'sub-' + 'a'.repeat(64), "sub-a'b", 'sub-a\nb', 'sub-a\\b', 'sub-', 'sub-.x', 'sub-`id`']

test('parseSshAddress accepts only ssh://host/abs/path', () => {
  assert.deepEqual(parseSshAddress('ssh://labhost/a/b'), { host: 'labhost', path: '/a/b' })
  assert.deepEqual(parseSshAddress('ssh://me@h.example/a/b/'), { host: 'me@h.example', path: '/a/b' })
  for (const bad of ['datalad:a/b', 'https://x/a', '/local/path', 'C:\\x', 'ssh://-oProxyCommand=x/a', "ssh://h/a'b", 'ssh://h/a/../b', 'ssh://h/a;b', '', null, undefined])
    assert.equal(parseSshAddress(bad), null, String(bad))
})

test('underFavorite', () => {
  const favs = ['ssh://labhost/data/lab-repository/', 'garbage', 'ssh://-x/a']
  assert.equal(underFavorite(P, favs), true)
  assert.equal(underFavorite({ host: 'LABHOST', path: '/data/lab-repository' }, favs), true)
  assert.equal(underFavorite({ host: 'other', path: P.path }, favs), false)
  assert.equal(underFavorite({ host: 'labhost', path: '/data/lab-repository2/x' }, favs), false)
  assert.equal(underFavorite({ host: 'labhost', path: '/data' }, favs), false)
  assert.equal(underFavorite(P, ['ssh://labhost/data/lab-repository']), true)
  assert.equal(underFavorite(P, ['ssh://labhost/']), true)
  assert.equal(underFavorite(P, ['ssh://other/']), false)
  assert.equal(underFavorite(P, []), false)
  assert.equal(underFavorite(P, ['ssh://labhost/data/lab-repository/proj/sub']), false)
})

test('wantedOrigin', () => {
  assert.equal(wantedOrigin(P, 'sub-01'), 'ssh://labhost/data/lab-repository/proj/sub-01')
  assert.equal(wantedOrigin({ host: 'h', path: '/' }, 'sub-01'), 'ssh://h/sub-01')
  for (const bad of HOSTILE) assert.equal(wantedOrigin(P, bad), null, bad)
})

test('ensureSshArgs', () => {
  assert.deepEqual(ensureSshArgs(P, ['sub-01', 'sub-02', 'sub-01', 'sub-A.b_c+d-e']), [
    '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=30', '--', 'labhost',
    "worldline-ensure-subjects '/data/lab-repository/proj' 'sub-01' 'sub-02' 'sub-A.b_c+d-e'"
  ])
  for (const bad of HOSTILE) assert.throws(() => ensureSshArgs(P, ['sub-01', bad]), Error, bad)
  assert.throws(() => ensureSshArgs(P, []))
  assert.throws(() => ensureSshArgs(P, Array.from({ length: 501 }, (_, i) => `sub-${i}`)))
  assert.equal(ensureSshArgs(P, Array.from({ length: 500 }, (_, i) => `sub-${i}`)).length, 7)
  for (const path of ["/a'b", '/a/../b', '/a;b', '/a\\b', 'rel/x', '/a\nb', '/a$(id)', '/a//b'])
    assert.throws(() => ensureSshArgs({ host: 'labhost', path }, ['sub-01']), Error, path)
  for (const host of ['-oProxyCommand=x', 'h;x', "h'x", 'h x', '', 'h\nx'])
    assert.throws(() => ensureSshArgs({ host, path: '/a' }, ['sub-01']), Error, host)
  assert.throws(() => ensureSshArgs(null, ['sub-01']))
  assert.throws(() => ensureSshArgs(P, 'sub-01'))
})

test('parseEnsureOutput', () => {
  const out = 'created sub-01\nexists sub-02\nrefused sub-x bad thing here\nrefused (empty) empty name\nnoise\nerror boom\ncreated sub-1;x\nexists ../x\nrefused sub-１ nope\ncreated  sub-03\r\ncreated sub-04\r\n'
  assert.deepEqual(parseEnsureOutput(out), {
    created: ['sub-01', 'sub-04'], exists: ['sub-02'],
    refused: [{ name: 'sub-x', reason: 'bad thing here' }, { name: '(empty)', reason: 'empty name' }]
  })
  for (const g of [undefined, null, '', 42, '\0\0', 'a'.repeat(10000)])
    assert.deepEqual(parseEnsureOutput(g), { created: [], exists: [], refused: [] })
})

test('underFavorite never trusts an origin that is not already clean', () => {
  const favs = ['ssh://labhost/fav']
  for (const path of ['/fav/../etc', '/fav//x', '/fav/./x', '/fav/x/', 'fav/x', "/fav/a'b"])
    assert.equal(underFavorite({ host: 'labhost', path }, favs), false, path)
  assert.equal(underFavorite({ host: '-oProxyCommand=x', path: '/fav/x' }, ['ssh://-oProxyCommand=x/fav']), false)
  assert.equal(underFavorite({ host: 'labhost', path: '/fav/x' }, favs), true)
})
