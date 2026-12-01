import { describe, it, expect } from '@jest/globals'
import { sessionCookieOptions } from '../src/session.js'

describe('sessionCookieOptions', () => {
  it.each([true, false])('keeps the cookie away from scripts and cross-site requests (persistent: %p)', (persistent) => {
    expect(sessionCookieOptions({ persistent })).toEqual(expect.objectContaining({
      httpOnly: true,
      sameSite: 'lax',
      secure: 'auto'
    }))
  })

  it('expires a persistent session cookie after one day', () => {
    expect(sessionCookieOptions({ persistent: true }).maxAge).toBe(86400000)
  })

  it('keeps an in-memory session cookie for the browser session only', () => {
    expect(sessionCookieOptions({ persistent: false })).not.toHaveProperty('maxAge')
  })
})
