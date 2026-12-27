import { readFileSync } from 'node:fs'
const read = (filename) =>
  JSON.parse(readFileSync(new URL('../docs/open-ui/' + filename, import.meta.url), 'utf8'))
const { apps, entries, source } = read('catalog.json')
const references = read('references.json')
const query = process.argv.slice(2).join(' ').toLowerCase().trim()
const url = (path) => source + '/blob/main/' + path
const matches = references.filter(
  (r) => !query || [r.code, r.app, r.title, ...r.tags].join(' ').toLowerCase().includes(query),
)
for (const r of matches) {
  console.log(
    `\n${r.code} • ${r.app} — ${r.title}\n${url(entries[r.code])}\n${r.component}\n${r.adaptation}`,
  )
}
if (query) {
  for (const [name, path] of Object.entries(apps).filter(([name]) => name.toLowerCase().includes(query)))
    console.log(`\n${name} — ${url(path)}`)
  if (entries[query] && !matches.some((r) => r.code === query)) console.log(url(entries[query]))
}
console.log(
  `\nLocal catalog: ${Object.keys(apps).length} app names, ${Object.keys(entries).length} reference paths. Full tag search: ${source}/blob/main/browse/tags.md`,
)
