# ADR-004: Thinking blocks stay within a turn

## Status

Accepted

## Context

Newer Claude models think by default and return `thinking` and `redacted_thinking` blocks before their text and tool calls. The Anthropic API has two rules about sending them back:

- While a turn is in progress, every thinking block of the turn must go back with the tool results, unchanged and in order.
- On some models a block is tied to everything before it: the system prompt, the tools and the earlier messages. When any of that has changed, the API can reject the request.

After the turn has ended, sending them back is recommended but not required, and leaving out all of them is allowed.

A stored conversation does not keep what the second rule needs. The system prompt is built for each request and holds the date, the language setting and the article being read, whose summary or translation can appear in the meantime. The stored history is repaired on load, which can move blocks. The user can also change the model or the provider between two messages.

## Decision

Thinking blocks live only inside the turn that produced them, in the Anthropic adapter ([`server/chat/adapter-anthropic.ts`](../../server/chat/adapter-anthropic.ts)).

- During a turn they are sent back unchanged, in their original order, `redacted_thinking` and blocks with empty text included.
- When the turn ends they are all removed. They are never written to `chat_messages`, sent to the browser or passed to another provider. [A test](../../server/chat/anthropic-thinking.test.ts) covers both rules through the chat route.

## Alternatives

- Store the blocks and send them back in later turns, as the API recommends. The system prompt would have to be fixed for each conversation, changes of date and article would have to be appended as messages, and the history could never be repaired in place. Missing one case would make every later message in that conversation fail.
- Store the blocks and ask the API to drop the ones that no longer match. It needs a beta header, and the system prompt changes often enough that much of what is stored would not be used.
- Turn thinking off. Some of the models reject it.

## Consequences

- The model does not see its reasoning from earlier turns, only its answers and the tool results.
- Within a turn, the system prompt, the tools and the messages already sent must not change. A feature that edits them between two tool rounds breaks models that check for it.
- Storing thinking later, to show it or to reuse it, has to solve the problems above first. Showing it does not require sending it back.
