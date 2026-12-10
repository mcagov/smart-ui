import { jest, describe, it, expect, beforeEach } from '@jest/globals'

const mockAgent = {}
const mockSet = jest.fn()
let mockResponseBody

const mockRequest = () => {
  const request = {
    set: (...args) => { mockSet(...args); return request },
    query: () => request,
    send: () => request,
    then: (resolve, reject) => Promise.resolve({ body: mockResponseBody }).then(resolve, reject)
  }
  return request
}

jest.unstable_mockModule('superagent', () => ({
  __esModule: true,
  default: mockAgent
}))

const { default: Trainees } = await import('../../src/services/trainees.js')

describe('Unit tests for the trainees service', () => {
  const traineeId = '12b62507-ec6c-4cd3-bf1b-7d4b1fd1e218'
  const trainingProviderId = 'ce552395-221b-470c-a95b-aa34a6c86e57'
  let service

  beforeEach(() => {
    ['get', 'post', 'put', 'delete', 'del'].forEach((method) => { mockAgent[method] = jest.fn(mockRequest) })
    mockSet.mockClear()
    mockResponseBody = undefined
    service = new Trainees()
  })

  describe('transfer', () => {
    it('should put to the transfer path with unencoded separators between the segments', async () => {
      await service.transfer('token', traineeId, trainingProviderId)

      expect(mockAgent.put).toHaveBeenCalledWith(`${service.url}/${traineeId}/transfer/${trainingProviderId}`)
    })

    it('should not encode the slashes of the transfer path', async () => {
      await service.transfer('token', traineeId, trainingProviderId)

      expect(mockAgent.put).not.toHaveBeenCalledWith(expect.stringContaining('%2F'))
    })

    it('should still encode each segment', async () => {
      await service.transfer('token', '../admin', 'a?b')

      expect(mockAgent.put).toHaveBeenCalledWith(`${service.url}/..%2Fadmin/transfer/a%3Fb`)
    })

    it('should send the access token as a bearer token', async () => {
      await service.transfer('token', traineeId, trainingProviderId)

      expect(mockSet).toHaveBeenCalledWith('Authorization', 'Bearer token')
    })

    it('should return the transferred trainee', async () => {
      mockResponseBody = { id: traineeId, trainingProvider: trainingProviderId }

      expect(await service.transfer('token', traineeId, trainingProviderId))
        .toEqual({ id: traineeId, trainingProvider: trainingProviderId })
    })
  })
})
