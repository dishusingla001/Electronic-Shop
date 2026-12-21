import { mkdir, writeFile } from 'node:fs/promises'
const folder = new URL('../public/fonts/', import.meta.url)
await mkdir(folder, { recursive: true })
const response = await fetch(
  'https://fonts.googleapis.com/css2?family=DM+Sans:wght@100..1000&family=Manrope:wght@200..800&display=swap',
  {
    headers: { 'User-Agent': 'Mozilla/5.0 AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(20000),
  },
)
if (!response.ok) throw Error(`Font stylesheet: ${response.status}`)
const css = await response.text()
const blocks = [...css.matchAll(/\/\* latin \*\/\s*(@font-face\s*\{[^}]+\})/g)]
for (const [index, match] of blocks.entries()) {
  const url = match[1].match(/url\(([^)]+)\)/)?.[1]
  if (!url) continue
  const font = await fetch(url, { signal: AbortSignal.timeout(20000) })
  if (!font.ok) throw Error(`Font file: ${font.status}`)
  await writeFile(
    new URL(`brandmart-${index}.woff2`, folder),
    Buffer.from(await font.arrayBuffer()),
  )
  console.log(match[1].replace(/url\([^)]+\)/, `url('/fonts/brandmart-${index}.woff2')`))
}
for (const family of ['dmsans', 'manrope']) {
  const res = await fetch(
    `https://raw.githubusercontent.com/google/fonts/main/ofl/${family}/OFL.txt`,
    { signal: AbortSignal.timeout(20000) },
  )
  if (res.ok) await writeFile(new URL(`${family}-OFL.txt`, folder), await res.text())
}
