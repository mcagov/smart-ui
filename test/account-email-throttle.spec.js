import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { check } from 'express-validator'

const mockLogger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }

jest.unstable_mockModule('@mca/common-logger', () => ({
  __esModule: true,
  logger: mockLogger,
  expressLogger: jest.fn()
}))

const {
  throttleAccountEmails,
  emailFingerprint,
  createMemoryCounterStore,
  createRedisCounterStore,
  MAX_REQUESTS_PER_EMAIL,
  MAX_REQUESTS_PER_IP
} = await import('../src/account-email-throttle.js')

const VIEW = 'users/forgot-password'

function mockRequest ({ email = 'someone@example.com', ip = '203.0.113.7', store } = {}) {
  return { body: { email }, ip, app: { locals: { accountEmailCounterStore: store } } }
}

function mockResponse () {
  return { render: jest.fn() }
}

async function send (throttle, req) {
  const res = mockResponse()
  const next = jest.fn()
  await throttle(req, res, next)
  return { res, next }
}

beforeEach(() => {
  Object.values(mockLogger).forEach((fn) => fn.mockReset())
})

describe('throttleAccountEmails', () => {
  it(`lets through the first ${MAX_REQUESTS_PER_EMAIL} requests for one email`, async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = createMemoryCounterStore()

    for (let i = 0; i < MAX_REQUESTS_PER_EMAIL; i++) {
      const { next, res } = await send(throttle, mockRequest({ store }))
      expect(next).toHaveBeenCalled()
      expect(res.render).not.toHaveBeenCalled()
    }
  })

  it('renders the normal success page instead of calling Okta once an email goes over its limit', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = createMemoryCounterStore()
    for (let i = 0; i < MAX_REQUESTS_PER_EMAIL; i++) {
      await send(throttle, mockRequest({ store }))
    }

    const { next, res } = await send(throttle, mockRequest({ store }))

    expect(next).not.toHaveBeenCalled()
    expect(res.render).toHaveBeenCalledWith(VIEW, { status: 'success', email: 'someone@example.com' })
  })

  it('counts an email case-insensitively and ignoring surrounding spaces', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = createMemoryCounterStore()
    for (let i = 0; i < MAX_REQUESTS_PER_EMAIL; i++) {
      await send(throttle, mockRequest({ store, email: 'Someone@Example.com' }))
    }

    const { next } = await send(throttle, mockRequest({ store, email: '  someone@example.com ' }))

    expect(next).not.toHaveBeenCalled()
  })

  it('limits one IP address cycling through many different emails', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = createMemoryCounterStore()
    for (let i = 0; i < MAX_REQUESTS_PER_IP; i++) {
      await send(throttle, mockRequest({ store, email: `person${i}@example.com` }))
    }

    const { next } = await send(throttle, mockRequest({ store, email: 'one-more@example.com' }))

    expect(next).not.toHaveBeenCalled()
  })

  it('keeps separate limits for different pages', async () => {
    const store = createMemoryCounterStore()
    const forgotThrottle = throttleAccountEmails('users/forgot-password')
    for (let i = 0; i < MAX_REQUESTS_PER_EMAIL; i++) {
      await send(forgotThrottle, mockRequest({ store }))
    }

    const { next } = await send(throttleAccountEmails('users/resend-activation'), mockRequest({ store }))

    expect(next).toHaveBeenCalled()
  })

  it('logs throttled requests with an email fingerprint, never the email address', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = createMemoryCounterStore()
    for (let i = 0; i <= MAX_REQUESTS_PER_EMAIL; i++) {
      await send(throttle, mockRequest({ store }))
    }

    const warning = mockLogger.warn.mock.calls.map((args) => args[0]).join('\n')
    expect(warning).toContain(emailFingerprint('someone@example.com'))
    expect(warning).not.toContain('someone@example.com')
  })

  it('does not count or block requests that failed validation', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = { increment: jest.fn() }
    const req = mockRequest({ store, email: 'not-an-email' })
    await check('email').isEmail().run(req)

    const { next } = await send(throttle, req)

    expect(next).toHaveBeenCalled()
    expect(store.increment).not.toHaveBeenCalled()
  })

  it('allows the request and logs an error when the counter store is unavailable', async () => {
    const throttle = throttleAccountEmails(VIEW)
    const store = { increment: jest.fn().mockRejectedValue(new Error('Redis connection lost')) }

    const { next } = await send(throttle, mockRequest({ store }))

    expect(next).toHaveBeenCalled()
    expect(mockLogger.error).toHaveBeenCalled()
  })
})

describe('createMemoryCounterStore', () => {
  it('starts a fresh count once the window has passed', async () => {
    let now = 0
    const store = createMemoryCounterStore(() => now)

    expect(await store.increment('key', 60)).toBe(1)
    expect(await store.increment('key', 60)).toBe(2)
    now = 61 * 1000
    expect(await store.increment('key', 60)).toBe(1)
  })
})

describe('createRedisCounterStore', () => {
  it('sets the expiry only when a key is first created', async () => {
    const counts = [1, 2]
    const redisClient = {
      v4: {
        incr: jest.fn(async () => counts.shift()),
        expire: jest.fn(async () => 1)
      }
    }
    const store = createRedisCounterStore(redisClient)

    expect(await store.increment('key', 3600)).toBe(1)
    expect(await store.increment('key', 3600)).toBe(2)
    expect(redisClient.v4.expire).toHaveBeenCalledTimes(1)
    expect(redisClient.v4.expire).toHaveBeenCalledWith('key', 3600)
  })
})

describe('emailFingerprint', () => {
  it('is stable, short and does not contain the email', () => {
    const fingerprint = emailFingerprint('someone@example.com')

    expect(fingerprint).toHaveLength(16)
    expect(fingerprint).toBe(emailFingerprint(' SOMEONE@example.com '))
    expect(fingerprint).not.toContain('someone')
  })
})
