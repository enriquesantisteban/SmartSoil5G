import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

async function probe(name: string, url: string, headers: Record<string, string> = {}) {
  const start = Date.now()
  try {
    const response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(12000) })
    return { name, ok: response.ok, status: response.status, ms: Date.now() - start }
  } catch (error) {
    const cause = error instanceof Error ? (error as { cause?: { code?: string; message?: string } }).cause : undefined
    return {
      name,
      ok: false,
      ms: Date.now() - start,
      error: error instanceof Error ? error.name : 'unknown',
      code: cause?.code ?? null,
      message: cause?.message ?? (error instanceof Error ? error.message : null),
    }
  }
}

export async function GET() {
  const apiKey = process.env.DENODL_API_KEY?.trim()
  const results = []
  results.push(await probe('root', 'https://z.denodl.com/'))
  results.push(await probe('tree-no-auth', 'https://z.denodl.com/dapi/v2/tree', { Accept: 'application/json' }))
  if (apiKey) {
    results.push(await probe('tree-auth', 'https://z.denodl.com/dapi/v2/tree', {
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`,
    }))
  }
  return NextResponse.json({
    region: process.env.VERCEL_REGION ?? null,
    env: process.env.VERCEL_ENV ?? null,
    hasApiKey: Boolean(apiKey),
    results,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
