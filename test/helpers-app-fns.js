// Drives functions of the page script (app.js) without a window: the exact source of the named top-level functions is
// cut out, and run against stubs. A function ends at the first line that is only "}".
import { readFileSync } from 'node:fs'

const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

export function appFunctionSource(name) {
  const start = app.search(new RegExp(`^(async )?function ${name}\\(`, 'm'))
  if (start === -1) throw new Error(`no function ${name} in app.js`)
  return app.slice(start, app.indexOf('\n}\n', start) + 2)
}

// stubs: the names the functions use from the page (state, elements, other functions).
export function loadAppFunctions(names, stubs) {
  const source = names.map(appFunctionSource).join('\n')
  return new Function(...Object.keys(stubs), `${source}\nreturn { ${names.join(', ')} }`)(...Object.values(stubs))
}
