import { createHash } from 'crypto'
import { validationResult } from 'express-validator'
import { logger } from '@mca/common-logger'

const WINDOW_SECONDS = 60 * 60
const MAX_REQUESTS_PER_EMAIL = 3
const MAX_REQUESTS_PER_IP = 20
const MEMORY_STORE_PRUNE_THRESHOLD = 10000

function emailFingerprint (email) {
  return createHash('sha256').update(String(email ?? '').trim().toLowerCase()).digest('hex').slice(0, 16)
}

function createMemoryCounterStore (now = () => Date.now()) {
  const counters = new Map()

  function pruneExpired () {
    for (const [key, counter] of counters) {
      if (counter.expiresAt <= now()) {
        counters.delete(key)
      }
    }
  }

  return {
    async increment (key, windowSeconds) {
      if (counters.size > MEMORY_STORE_PRUNE_THRESHOLD) {
        pruneExpired()
      }
      const counter = counters.get(key)
      if (!counter || counter.expiresAt <= now()) {
        counters.set(key, { count: 1, expiresAt: now() + windowSeconds * 1000 })
        return 1
      }
      counter.count += 1
      return counter.count
    }
  }
}

function createRedisCounterStore (redisClient) {
  return {
    async increment (key, windowSeconds) {
      const count = await redisClient.v4.incr(key)
      if (count === 1) {
        await redisClient.v4.expire(key, windowSeconds)
      }
      return count
    }
  }
}

const fallbackCounterStore = createMemoryCounterStore()

function throttleAccountEmails (view) {
  return async function (req, res, next) {
    if (!validationResult(req).isEmpty()) {
      return next()
    }

    const store = req.app?.locals?.accountEmailCounterStore ?? fallbackCounterStore
    const fingerprint = emailFingerprint(req.body.email)

    try {
      const [emailCount, ipCount] = await Promise.all([
        store.increment(`account-email:${view}:email:${fingerprint}`, WINDOW_SECONDS),
        store.increment(`account-email:${view}:ip:${req.ip}`, WINDOW_SECONDS)
      ])

      if (emailCount > MAX_REQUESTS_PER_EMAIL || ipCount > MAX_REQUESTS_PER_IP) {
        logger.warn(`${view}: throttled request for email ${fingerprint} from ${req.ip} (email count ${emailCount}, ip count ${ipCount})`)
        return res.render(view, { status: 'success', email: req.body.email })
      }
    } catch (err) {
      logger.error(`${view}: request counter unavailable, allowing request`, err)
    }

    next()
  }
}

export {
  throttleAccountEmails,
  emailFingerprint,
  createMemoryCounterStore,
  createRedisCounterStore,
  MAX_REQUESTS_PER_EMAIL,
  MAX_REQUESTS_PER_IP
}
