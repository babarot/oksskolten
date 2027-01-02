import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shrinkMemory } from './db.js'

const { mockSchedule } = vi.hoisted(() => ({
  mockSchedule: vi.fn(() => ({ stop: vi.fn() })),
}))

vi.mock('node-cron', () => ({ default: { schedule: mockSchedule } }))
vi.mock('./db.js', () => ({
  getSetting: vi.fn(),
  recalculateScores: vi.fn(() => ({ updated: 0 })),
  purgeExpiredArticles: vi.fn(() => ({ purged: 0 })),
  shrinkMemory: vi.fn(),
}))
vi.mock('./db/connection.js', () => ({ getDb: vi.fn() }))
vi.mock('./fetcher.js', () => ({ fetchAllFeeds: vi.fn() }))
vi.mock('./search/sync.js', () => ({
  rebuildSearchIndex: vi.fn(),
  syncAllScoredArticlesToSearch: vi.fn(),
}))

import { registerCronJobs } from './cron.js'

describe('registerCronJobs', () => {
  beforeEach(() => {
    mockSchedule.mockClear()
  })

  it('registers every job when CRON_ENABLED is not set', () => {
    const jobs = registerCronJobs({})
    expect(mockSchedule).toHaveBeenCalledTimes(5)
    expect(jobs.tasks).toHaveLength(5)
    expect(jobs.activeFetch()).toBeNull()
  })

  it('registers every job when CRON_ENABLED=true', () => {
    registerCronJobs({ CRON_ENABLED: 'true' })
    expect(mockSchedule).toHaveBeenCalledTimes(5)
  })

  it('registers no job when CRON_ENABLED=false', () => {
    const jobs = registerCronJobs({ CRON_ENABLED: 'false' })
    expect(mockSchedule).not.toHaveBeenCalled()
    expect(jobs.tasks).toHaveLength(0)
    expect(jobs.activeFetch()).toBeNull()
  })

  it('uses the schedules from the environment', () => {
    registerCronJobs({
      CRON_SCHEDULE: '*/10 * * * *',
      SCORE_RECALC_SCHEDULE: '0 3 * * *',
      SHRINK_MEM_SCHEDULE: '*/15 * * * *',
      RETENTION_SCHEDULE: '0 5 * * *',
      SEARCH_REBUILD_SCHEDULE: '0 1 * * *',
    })
    const schedules = mockSchedule.mock.calls.map((call) => (call as unknown[])[0])
    expect(schedules).toEqual(['*/10 * * * *', '0 3 * * *', '*/15 * * * *', '0 1 * * *', '0 5 * * *'])
  })

  it('rebuilds the search index every 6 hours when SEARCH_REBUILD_SCHEDULE is not set', () => {
    registerCronJobs({})
    const schedules = mockSchedule.mock.calls.map((call) => (call as unknown[])[0])
    expect(schedules).toContain('0 */6 * * *')
  })

  it('recovers runs missed while the event loop was busy', () => {
    registerCronJobs({})
    for (const call of mockSchedule.mock.calls) {
      expect((call as unknown[])[2]).toEqual({ recoverMissedExecutions: true })
    }
  })

  it('runs a job once when several missed runs fire in the same tick', async () => {
    registerCronJobs({ SHRINK_MEM_SCHEDULE: '*/15 * * * *' })
    const call = mockSchedule.mock.calls.find((c) => (c as unknown[])[0] === '*/15 * * * *') as unknown[]
    const fire = call[1] as () => unknown
    vi.mocked(shrinkMemory).mockClear()

    fire()
    fire()
    fire()
    expect(shrinkMemory).toHaveBeenCalledTimes(1)

    await new Promise((resolve) => setImmediate(resolve))
    fire()
    expect(shrinkMemory).toHaveBeenCalledTimes(2)
  })
})
