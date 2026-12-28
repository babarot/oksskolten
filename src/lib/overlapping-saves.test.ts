import { describe, it, expect, vi } from 'vitest'
import { startSave } from './overlapping-saves'

let n = 0
const newKey = () => `test:${n++}`

describe('startSave', () => {
  it('ends on the saved value when the save succeeds, and on the earlier one when it fails', () => {
    const show = vi.fn()
    startSave(newKey(), 'off', 'on', show)(true)
    startSave(newKey(), 'off', 'on', show)(false)
    expect(show.mock.calls).toEqual([['on'], ['off']])
  })

  it.each([
    // [first succeeds, second succeeds, what the server has]
    [false, false, 'a'],
    [true, false, 'b'],
    [false, true, 'c'],
    [true, true, 'c'],
  ])('ends on what the server has (first: %s, second: %s), in whichever order the answers come', (firstOk, secondOk, expected) => {
    for (const reversed of [false, true]) {
      const key = newKey()
      const showFirst = vi.fn(), showSecond = vi.fn()
      const first = startSave(key, 'a', 'b', showFirst)
      const second = startSave(key, 'b', 'c', showSecond)
      const answers = [() => first(firstOk), () => second(secondOk)]
      if (reversed) answers.reverse()
      answers[0]()
      expect(showFirst).not.toHaveBeenCalled()
      expect(showSecond).not.toHaveBeenCalled()
      answers[1]()
      // Both, since they can be different views of the same thing
      expect(showFirst.mock.calls).toEqual([[expected]])
      expect(showSecond.mock.calls).toEqual([[expected]])
    }
  })

  it('does not mix up different values, or a save with those that ended before it', () => {
    const key = newKey()
    const show = vi.fn(), showOther = vi.fn()
    const other = startSave(newKey(), 'x', 'y', showOther)
    startSave(key, 'a', 'b', show)(true)
    startSave(key, 'server', 'c', show)(false)
    expect(show.mock.calls).toEqual([['b'], ['server']])
    expect(showOther).not.toHaveBeenCalled()
    other(false)
    expect(showOther.mock.calls).toEqual([['x']])
  })
})
