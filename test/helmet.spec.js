import { describe, it, expect, beforeAll } from '@jest/globals'
import { IncomingMessage, ServerResponse } from 'http'
import { Socket } from 'net'
import { configureHelmet } from '../src/helmet.js'

async function responseHeadersAfterHelmet () {
  const middlewares = []
  configureHelmet({ use: (middleware) => middlewares.push(middleware) })

  const req = new IncomingMessage(new Socket())
  req.method = 'GET'
  req.url = '/'
  const res = new ServerResponse(req)
  res.locals = {}
  res.setHeader('X-Powered-By', 'Express')

  for (const middleware of middlewares) {
    await new Promise((resolve, reject) => middleware(req, res, (err) => (err ? reject(err) : resolve())))
  }
  return { headers: res.getHeaders(), nonce: res.locals.cspNonce }
}

describe('configureHelmet', () => {
  let headers
  let nonce

  beforeAll(async () => {
    ({ headers, nonce } = await responseHeadersAfterHelmet())
  })

  it('sends HSTS for one year without covering subdomains', () => {
    expect(headers['strict-transport-security']).toBe('max-age=31536000')
  })

  it('stops browsers sniffing content types', () => {
    expect(headers['x-content-type-options']).toBe('nosniff')
  })

  it('only allows the site to be framed by itself', () => {
    expect(headers['x-frame-options']).toBe('SAMEORIGIN')
    expect(headers['content-security-policy']).toContain("frame-ancestors 'self'")
  })

  it('removes the X-Powered-By header', () => {
    expect(headers['x-powered-by']).toBeUndefined()
  })

  it('sends only the origin as the referrer to other sites', () => {
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  })

  it('does not require cross-origin embedder isolation, which would block analytics', () => {
    expect(headers['cross-origin-embedder-policy']).toBeUndefined()
  })

  it('keeps the existing content security policy, including the per-request script nonce', () => {
    const csp = headers['content-security-policy']

    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain(`'nonce-${nonce}'`)
    expect(csp).toContain("object-src 'none'")
  })
})
