import { jest, describe, it, expect, beforeEach } from '@jest/globals'
import { check } from 'express-validator'

const mockService = {
  authn: jest.fn(),
  forgotPassword: jest.fn(),
  reactivate: jest.fn(),
  resetPassword: jest.fn(),
  changePassword: jest.fn(),
  resetPwAuthn: jest.fn(),
  getRedirectUrl: jest.fn()
}

const mockLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn()
}

jest.unstable_mockModule('@mca/common-logger', () => ({
  __esModule: true,
  logger: mockLogger,
  expressLogger: jest.fn()
}))
jest.unstable_mockModule('../../src/services/okta.users.js', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => mockService)
}))
jest.unstable_mockModule('../../src/services/local.users.js', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => mockService)
}))

const {
  login,
  forgotPassword,
  resendActivation,
  password,
  changePassword,
  resetTokenAuth
} = await import('../../src/controllers/auth.js')
const { emailFingerprint } = await import('../../src/account-email-throttle.js')

const EMAIL = 'someone@example.com'
const PASSWORD = 'Sup3rSecretPassword'
const SESSION_TOKEN = 'okta-session-token-value'
const RECOVERY_TOKEN = 'okta-recovery-token-value'
const OIDC_SESSION_KEY = `oidc:${process.env.OKTA_ISSUER_URL}`

function mockResponse () {
  const res = {}
  res.status = jest.fn(() => res)
  res.render = jest.fn(() => res)
  res.redirect = jest.fn(() => res)
  return res
}

function mockRequest (overrides = {}) {
  return { body: {}, params: {}, session: {}, ip: '203.0.113.7', ...overrides }
}

async function withFailedValidation (req, field) {
  await check(field).isEmail().run(req)
  return req
}

function allLoggedText () {
  return Object.values(mockLogger)
    .flatMap((fn) => fn.mock.calls)
    .map((args) => args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    .join('\n')
}

function renderedLocals (res) {
  return res.render.mock.calls[0][1]
}

async function settle () {
  await new Promise((resolve) => setImmediate(resolve))
}

beforeEach(() => {
  Object.values(mockService).forEach((fn) => fn.mockReset())
  Object.values(mockLogger).forEach((fn) => fn.mockReset())
})

describe('login', () => {
  it('does not render the submitted password back when validation fails', async () => {
    const req = await withFailedValidation(mockRequest({ body: { email: 'not-an-email', password: PASSWORD } }), 'email')
    const res = mockResponse()

    login(req, res)

    expect(res.status).toHaveBeenCalledWith(401)
    expect(renderedLocals(res)).not.toHaveProperty('password')
    expect(JSON.stringify(renderedLocals(res))).not.toContain(PASSWORD)
  })

  it('does not render the submitted password back when Okta rejects the credentials', async () => {
    mockService.authn.mockRejectedValue(new Error('Authentication failed'))
    const res = mockResponse()

    login(mockRequest({ body: { email: EMAIL, password: PASSWORD } }), res)
    await settle()

    expect(res.status).toHaveBeenCalledWith(401)
    expect(renderedLocals(res)).toEqual(expect.objectContaining({ username: EMAIL }))
    expect(JSON.stringify(renderedLocals(res))).not.toContain(PASSWORD)
  })

  it('does not log the Okta session token after a successful authn', async () => {
    mockService.authn.mockResolvedValue({ status: 'SUCCESS', sessionToken: SESSION_TOKEN })
    mockService.getRedirectUrl.mockReturnValue('https://okta.example.test/authorize')
    const res = mockResponse()

    login(mockRequest({ body: { email: EMAIL, password: PASSWORD } }), res)
    await settle()

    expect(res.redirect).toHaveBeenCalledWith('https://okta.example.test/authorize')
    expect(allLoggedText()).not.toContain(SESSION_TOKEN)
    expect(allLoggedText()).not.toContain(PASSWORD)
  })
})

describe.each([
  ['forgotPassword', forgotPassword, 'forgotPassword', 'users/forgot-password'],
  ['resendActivation', resendActivation, 'reactivate', 'users/resend-activation']
])('%s', (_name, handler, serviceMethod, view) => {
  it('renders the success page when Okta accepts the request', async () => {
    mockService[serviceMethod].mockResolvedValue({})
    const res = mockResponse()

    handler(mockRequest({ body: { email: EMAIL } }), res)
    await settle()

    expect(res.render).toHaveBeenCalledWith(view, { status: 'success', email: EMAIL })
  })

  it('renders the same success page when Okta rejects the request, so account existence is not revealed', async () => {
    mockService[serviceMethod].mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }))
    const res = mockResponse()

    handler(mockRequest({ body: { email: EMAIL } }), res)
    await settle()

    expect(res.render).toHaveBeenCalledWith(view, { status: 'success', email: EMAIL })
  })

  it('logs the outcome with an email fingerprint rather than the email address', async () => {
    mockService[serviceMethod].mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }))

    handler(mockRequest({ body: { email: EMAIL } }), mockResponse())
    await settle()

    expect(allLoggedText()).toContain(emailFingerprint(EMAIL))
    expect(allLoggedText()).toContain('404')
    expect(allLoggedText()).not.toContain(EMAIL)
  })
})

describe('password reset', () => {
  const resetPassword = password('reset-password')
  const withStateToken = () => ({ [OIDC_SESSION_KEY]: { stateToken: 'state-token' } })

  it('does not render the submitted passwords back when validation fails', async () => {
    const req = await withFailedValidation(mockRequest({
      body: { password: PASSWORD, password2: PASSWORD },
      session: withStateToken()
    }), 'password')
    const res = mockResponse()

    resetPassword(req, res)

    expect(JSON.stringify(renderedLocals(res))).not.toContain(PASSWORD)
  })

  it('does not render the submitted passwords back when Okta rejects the new password', async () => {
    mockService.resetPassword.mockRejectedValue(new Error('Password requirements not met'))
    const res = mockResponse()

    resetPassword(mockRequest({ body: { password: PASSWORD, password2: PASSWORD }, session: withStateToken() }), res)
    await settle()

    expect(res.status).toHaveBeenCalledWith(400)
    expect(JSON.stringify(renderedLocals(res))).not.toContain(PASSWORD)
  })
})

describe('changePassword', () => {
  const signedInSession = () => ({ [OIDC_SESSION_KEY]: { stateToken: 'state-token', user: { id: 'user-1' } } })

  it('does not render any of the submitted passwords back when Okta rejects the change', async () => {
    mockService.changePassword.mockRejectedValue(new Error('Old Password is not correct'))
    const res = mockResponse()

    changePassword(mockRequest({
      body: { oldPassword: 'Old' + PASSWORD, newPassword: PASSWORD, newPassword2: PASSWORD },
      session: signedInSession()
    }), res)
    await settle()

    expect(res.status).toHaveBeenCalledWith(400)
    expect(JSON.stringify(renderedLocals(res))).not.toContain(PASSWORD)
  })
})

describe('resetTokenAuth', () => {
  it('does not log the recovery token from the reset link', async () => {
    mockService.resetPwAuthn.mockResolvedValue({ status: 'RECOVERY', recoveryType: 'PASSWORD', stateToken: 'state-token' })
    const res = mockResponse()

    resetTokenAuth(mockRequest({ params: { token: RECOVERY_TOKEN } }), res)
    await settle()

    expect(res.redirect).toHaveBeenCalledWith('/signin/reset-password')
    expect(allLoggedText()).not.toContain(RECOVERY_TOKEN)
  })
})
