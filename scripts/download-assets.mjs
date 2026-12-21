import { mkdir, writeFile } from 'node:fs/promises'
await mkdir(new URL('../public/images/', import.meta.url), { recursive: true })
const photos = {
  headphones: 'photo-1546435770-a3e426bf472b',
  phone: 'photo-1592750475338-74b7b21085ab',
  laptop: 'photo-1496181133206-80ce9b88a853',
  watch: 'photo-1523275335684-37898b6baf30',
  speaker: 'photo-1608043152269-423dbba4e7e1',
  android: 'photo-1511707171634-5f897ff02aa9',
  gaming: 'photo-1606813907291-d86efa9b94db',
  earbuds: 'photo-1606220945770-b5b6c2c55bf1',
  workspace: 'photo-1517336714731-489689fd1ca8',
  'smart-home': 'photo-1558089687-f282ffcbc126',
  mouse: 'photo-1527814050087-3793815479db',
  story: 'photo-1519389950473-47ba0277781c',
}
await Promise.all(
  Object.entries(photos).map(async ([name, id]) => {
    try {
      const res = await fetch(
        `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1100&q=85`,
        { signal: AbortSignal.timeout(25000) },
      )
      if (!res.ok) throw Error(res.status)
      await writeFile(
        new URL(`../public/images/${name}.jpg`, import.meta.url),
        Buffer.from(await res.arrayBuffer()),
      )
      console.log(`${name}: saved`)
    } catch (error) {
      console.log(`${name}: ${error.message}`)
    }
  }),
)
