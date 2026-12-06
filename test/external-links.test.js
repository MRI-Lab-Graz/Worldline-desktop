import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isAllowedExternalUrl } from '../src/gui/external-links.js'

test('only https links to the listed hosts open outside the app', () => {
  for (const url of ['https://openneuro.org/', 'https://zenodo.org/', 'https://osf.io/', 'https://worldline-desktop.readthedocs.io/en/latest/']) {
    assert.equal(isAllowedExternalUrl(url), true, url)
  }
})

test('everything else is refused: http, other hosts, look-alike hosts, credentials, other schemes', () => {
  for (const url of [
    'http://openneuro.org/', 'https://evil.example/', 'https://openneuro.org.evil.example/', 'https://evilopenneuro.org/',
    'https://sub.zenodo.org/', 'https://user:pw@osf.io/', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://osf.io/', 'not a url', '', null, undefined, 42
  ]) {
    assert.equal(isAllowedExternalUrl(url), false, String(url))
  }
})

test('main.js opens outside links only through that check', () => {
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8')
  assert.equal((main.match(/shell\.openExternal\(/g) ?? []).length, 2)
  assert.equal((main.match(/isAllowedExternalUrl\(url\)/g) ?? []).length, 2)
  assert.doesNotMatch(main, /startsWith\('https?:\/\//)
})

test('the OS is given the normalised address the check judged', () => {
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8')
  assert.equal((main.match(/shell\.openExternal\(new URL\(url\)\.href\)/g) ?? []).length, 2)
})
