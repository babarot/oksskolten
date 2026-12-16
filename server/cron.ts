import cron, { type ScheduledTask } from 'node-cron'
import { getSetting, recalculateScores, purgeExpiredArticles, shrinkMemory } from './db.js'
import { getDb } from './db/connection.js'
import { fetchAllFeeds } from './fetcher.js'
import { logger } from './logger.js'
import { rebuildSearchIndex, syncAllScoredArticlesToSearch } from './search/sync.js'

const log = logger

export interface CronJobs {
  tasks: ScheduledTask[]
  /** The feed fetch in progress, so shutdown can wait for it */
  activeFetch: () => Promise<void> | null
}

/**
 * Registers the scheduled jobs. With CRON_ENABLED=false none is registered,
 * for environments where nothing should run on its own (several dev
 * environments on one machine, for example); feeds can still be fetched
 * from the UI.
 */
export function registerCronJobs(env: NodeJS.ProcessEnv = process.env): CronJobs {
  const tasks: ScheduledTask[] = []
  let activeFetchPromise: Promise<void> | null = null
  const jobs: CronJobs = { tasks, activeFetch: () => activeFetchPromise }

  if (env.CRON_ENABLED === 'false') {
    log.info('[cron] disabled by CRON_ENABLED=false')
    return jobs
  }

  // --- Feed fetch ---
  const CRON_SCHEDULE = env.CRON_SCHEDULE || '*/5 * * * *'
  tasks.push(cron.schedule(CRON_SCHEDULE, async () => {
    log.info('[cron] Feed fetch triggered')
    const p = (async () => {
      try {
        await fetchAllFeeds()
      } catch (err) {
        log.error('[cron] Feed fetch error:', err)
      }
    })()
    activeFetchPromise = p
    await p
    activeFetchPromise = null
  }))

  // --- Score recalculation ---
  // Decoupled from feed fetch so the schedule can be tuned independently.
  // Default matches the original 5-minute interval; set SCORE_RECALC_SCHEDULE
  // to e.g. '0 3 * * *' (daily at 3 AM) if the event-driven path covers all
  // engagement actions and only time-decay refresh is needed.
  const SCORE_RECALC_SCHEDULE = env.SCORE_RECALC_SCHEDULE || '*/5 * * * *'
  tasks.push(cron.schedule(SCORE_RECALC_SCHEDULE, async () => {
    try {
      const { updated } = recalculateScores()
      log.info(`[cron] Scores recalculated: ${updated} articles`)
      if (updated > 0) {
        const synced = await syncAllScoredArticlesToSearch()
        log.info(`[cron] Score sync to search: ${synced} articles`)
      }
    } catch (err) {
      log.error('[cron] Score recalculation error:', err)
    }
  }))

  // --- SQLite memory shrink ---
  // Periodic shrink_memory + wal_checkpoint to prevent libsql native heap accumulation.
  const SHRINK_MEM_SCHEDULE = env.SHRINK_MEM_SCHEDULE || '*/5 * * * *'
  tasks.push(cron.schedule(SHRINK_MEM_SCHEDULE, () => {
    shrinkMemory()
  }))

  // --- Search index rebuild ---
  tasks.push(cron.schedule('0 */6 * * *', async () => {
    log.info('[cron] Search index rebuild triggered')
    try {
      await rebuildSearchIndex()
    } catch (err) {
      log.error('[cron] Search index rebuild error:', err)
    }
  }))

  // --- Retention policy ---
  // Daily cleanup of old articles based on user-configured retention settings.
  const RETENTION_SCHEDULE = env.RETENTION_SCHEDULE || '0 4 * * *'
  tasks.push(cron.schedule(RETENTION_SCHEDULE, () => {
    const enabled = getSetting('retention.enabled')
    if (enabled !== 'on') return

    const readDays = Number(getSetting('retention.read_days'))
    const unreadDays = Number(getSetting('retention.unread_days'))
    if (isNaN(readDays) || isNaN(unreadDays) || readDays < 1 || unreadDays < 1) return

    try {
      const { purged } = purgeExpiredArticles(readDays, unreadDays)
      log.info(`[cron] Retention purge: ${purged} articles`)

      if (purged > 0) {
        // Checkpoint WAL to reclaim space
        try {
          getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)')
        } catch {
          // non-critical
        }

        // Weekly VACUUM on Sundays when articles were purged
        if (new Date().getDay() === 0) {
          try {
            getDb().exec('VACUUM')
            log.info('[cron] Weekly VACUUM completed')
          } catch (err) {
            log.error('[cron] VACUUM error:', err)
          }
        }
      }
    } catch (err) {
      log.error('[cron] Retention purge error:', err)
    }
  }))

  return jobs
}
