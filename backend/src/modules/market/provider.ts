import { z } from 'zod'
import { config } from '../../config.js'
import { AppError } from '../../lib/errors.js'
import { safeUrl } from '../../lib/common.js'
export interface SearchEvidence {
  title: string
  url: string
  excerpt: string
}
export interface SearchProvider {
  search(query: string, region: string): Promise<SearchEvidence[]>
}
export function plain(value: string, max: number) {
  return value
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, max)
}
export async function boundedJson(response: Response, maximum = 1000000) {
  if (Number(response.headers.get('content-length') || 0) > maximum)
    throw new AppError(
      502,
      'PROVIDER_RESPONSE_TOO_LARGE',
      'The provider response exceeded its size limit.',
    )
  if (!response.body)
    throw new AppError(502, 'EMPTY_PROVIDER_RESPONSE', 'The provider returned no response body.')
  const reader = response.body.getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maximum) {
      await reader.cancel()
      throw new AppError(
        502,
        'PROVIDER_RESPONSE_TOO_LARGE',
        'The provider response exceeded its size limit.',
      )
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new AppError(502, 'INVALID_PROVIDER_RESPONSE', 'The provider returned invalid JSON.')
  }
}
export function braveProvider(): SearchProvider {
  if (!config.BRAVE_SEARCH_API_KEY)
    throw new AppError(
      503,
      'SEARCH_NOT_CONFIGURED',
      'BRAVE_SEARCH_API_KEY is required for web-powered research.',
    )
  return {
    async search(query, region) {
      const url = new URL('https://api.search.brave.com/res/v1/web/search')
      url.searchParams.set('q', query)
      url.searchParams.set('country', region)
      url.searchParams.set('count', '10')
      url.searchParams.set('text_decorations', 'false')
      url.searchParams.set('safesearch', 'strict')
      let response: Response
      try {
        response = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'X-Subscription-Token': config.BRAVE_SEARCH_API_KEY!,
          },
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
        })
      } catch {
        throw new AppError(503, 'SEARCH_UNAVAILABLE', 'The search provider did not respond.')
      }
      if (!response.ok)
        throw new AppError(
          response.status === 429 ? 429 : 503,
          'SEARCH_PROVIDER_ERROR',
          'The search provider could not complete the request.',
        )
      const body = z
        .object({
          web: z
            .object({
              results: z
                .array(
                  z.object({
                    title: z.string().max(5000),
                    url: z.string().max(3000),
                    description: z.string().max(20000).default(''),
                  }),
                )
                .max(100),
            })
            .optional(),
        })
        .safeParse(await boundedJson(response))
      if (!body.success)
        throw new AppError(
          502,
          'INVALID_PROVIDER_RESPONSE',
          'The search response did not match the expected schema.',
        )
      const results: SearchEvidence[] = []
      for (const item of body.data.web?.results || []) {
        try {
          const url = safeUrl(item.url)
          if (!results.some((i) => i.url === url))
            results.push({
              title: plain(item.title, 250) || new URL(url).hostname,
              url,
              excerpt: plain(item.description, 3000),
            })
        } catch {
          /* Unsupported evidence URLs are excluded, never fetched. */
        }
        if (results.length >= 10) break
      }
      return results
    },
  }
}
