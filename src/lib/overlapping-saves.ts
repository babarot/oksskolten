interface Saves {
  /** How many have no answer yet */
  waiting: number
  /** The value the server has, as far as the answers tell, and which save put it there */
  value: unknown
  savedBy: number
  /** One for each save started */
  onEnd: (() => void)[]
}

const inProgress = new Map<string, Saves>()

/**
 * Finds the value to show once the saves of one thing have ended, when a second one can start before
 * the first has its answer. The value from before the tap is not enough then: for the second tap it is
 * the one the first tap showed, which may never have been saved.
 *
 * Call it when a save starts, with a key for the thing saved, and call the returned function with
 * whether it succeeded. After the last answer, `show` of every save gets the value: they can come from
 * different views of the same thing.
 */
export function startSave<T>(key: string, before: T, after: T, show: (value: T) => void): (succeeded: boolean) => void {
  const saves = inProgress.get(key) ?? { waiting: 0, value: before, savedBy: 0, onEnd: [] }
  inProgress.set(key, saves)
  saves.waiting++
  const order = saves.onEnd.push(() => show(saves.value as T))

  return (succeeded) => {
    // The answers can come in another order than the saves were made in
    if (succeeded && order > saves.savedBy) {
      saves.value = after
      saves.savedBy = order
    }
    if (--saves.waiting > 0) return
    inProgress.delete(key)
    for (const end of saves.onEnd) end()
  }
}
