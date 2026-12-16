import { describe, it, expect, vi } from 'vitest'

// scheduleJob runs on the real node-cron and the real clock: the behavior under
// test is node-cron's once-a-second check, which a fake clock cannot block.
vi.mock('./db.js', () => ({}))
vi.mock('./db/connection.js', () => ({}))
vi.mock('./fetcher.js', () => ({}))
vi.mock('./search/sync.js', () => ({}))

import { scheduleJob } from './cron.js'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const blockEventLoop = (ms: number) => {
  const until = Date.now() + ms
  while (Date.now() < until) { /* busy */ }
}
const untilNextSecond = () => sleep(1000 - new Date().getMilliseconds() + 50)

describe('scheduleJob', () => {
  it('runs a due second once', async () => {
    await untilNextSecond()
    const due = (new Date().getSeconds() + 1) % 60
    const job = vi.fn()
    const task = scheduleJob(`${due} * * * * *`, job)
    await sleep(3000)
    void task.stop()
    // node-cron 3 with recovery fires the due second again on the next check
    expect(job).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('runs a job whose due second passed while the event loop was blocked', async () => {
    await untilNextSecond()
    const due = (new Date().getSeconds() + 2) % 60
    const job = vi.fn()
    const task = scheduleJob(`${due} * * * * *`, job)
    await sleep(300)
    blockEventLoop(2500)
    await sleep(1500)
    void task.stop()
    expect(job).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('does not run a due second it dropped from a burst on the next check', async () => {
    await untilNextSecond()
    const now = new Date().getSeconds()
    const job = vi.fn()
    const task = scheduleJob(`${(now + 1) % 60},${(now + 2) % 60} * * * * *`, job)
    await sleep(300)
    // ends inside the second due time, so the next check looks at it again
    blockEventLoop(2400)
    await sleep(1500)
    void task.stop()
    expect(job).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('runs once for all the due seconds missed in one block', async () => {
    await untilNextSecond()
    const job = vi.fn()
    const task = scheduleJob('* * * * * *', job)
    await sleep(1300)
    const before = job.mock.calls.length
    blockEventLoop(3200)
    await sleep(50)
    const afterBlock = job.mock.calls.length - before
    void task.stop()
    expect(afterBlock).toBe(1)
  }, 10_000)
})
