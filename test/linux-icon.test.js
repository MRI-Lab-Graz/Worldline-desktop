import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = (p) => new URL(`../${p}`, import.meta.url)

// The AppImage files its icon under the PNG's own size. Fedora's icon index has no 1024x1024 folder, so an icon of
// that size is installed and never shown. 512 is the largest size every desktop looks in.
test('the Linux app is built with a 512 pixel icon, a size desktops search', () => {
  const { icon } = JSON.parse(readFileSync(root('package.json'), 'utf8')).build.linux
  const png = readFileSync(root(icon))
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512])
})

test('the installer test looks for that icon in what the real AppImage installed', () => {
  const workflow = readFileSync(root('.github/workflows/install-script-smoke.yml'), 'utf8')
  assert.match(workflow, /test -f "\$HOME\/\.local\/share\/icons\/hicolor\/512x512\/apps\/worldline-desktop\.png"/)
})
