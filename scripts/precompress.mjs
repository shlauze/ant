import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib'

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

for (const file of walk('dist')) {
  if (!/\.(html|js|css|svg|webmanifest)$/i.test(file)) continue
  if (statSync(file).size < 256) continue
  const raw = readFileSync(file)
  writeFileSync(
    file + '.br',
    brotliCompressSync(raw, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      },
    }),
  )
  writeFileSync(file + '.gz', gzipSync(raw, { level: 9 }))
}
