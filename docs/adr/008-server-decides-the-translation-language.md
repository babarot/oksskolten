# ADR-008: The server's settings decide the one translation language

## Status

Accepted

## Context

An article has one stored translation, marked with its language. A translation in any language other than the target is treated as absent.

When no translation language was set, the server and the article page each worked out the target on their own. The server used the language saved in the settings, or English. The page used the UI language of the device, which comes from the browser, from what that device kept, or from a `?lang=` link. When the two differed, a translation that had just been made was hidden as stale, or the server refused to translate an article because it was already in the target language. A user with a Japanese browser who had never chosen a language could not translate English articles at all.

## Decision

- There is one target language for all devices, and the server's settings decide it: the translation language, then the saved language, then the default. The rule is one function in [shared/lang.ts](../../shared/lang.ts), used by the server and the page.
- The UI language of a device, including one from `?lang=`, does not change the target. The page uses it only as a guess until the settings arrive.
- The server decides the target once per translation and uses it for the check, the translation and the stored mark. It returns that language with the translation, and the page marks the translation with it, not with its own idea of the target.
- When no language is saved, the first signed-in page saves the language it is shown in. The server saves it only if there is still none, so the first one wins. A page opened with `?lang=` does not save one, since whoever made the link chose that language.

## Alternatives

- The page sends its target with each request. "Same as the UI language" would then hold on every device, but devices with different languages would overwrite each other's translation and pay for a new one each time. The chat and API clients would still need a target of the server's.
- The UI language of every device follows the saved one. A device could no longer keep a language of its own, and pages opened with `?lang=` or left open would still differ from the server.
- Without a saved language, stay with English. The page and the server would agree, but a user who had never chosen a language would lose the way to translate English articles into the language they read the app in.
- Save the first language as the translation language. It would stop following the language chosen later.

## Consequences

- On a device whose UI language differs from the saved one, articles are translated into a language other than that of the UI. The settings must therefore name the language that "automatic" stands for.
- Changing the target hides the stored translations in other languages but does not delete them.
- The saved language is also the language of summaries, the default of chat answers, and the UI language of devices that have not kept one. Saving the first language changes these too: with browsers in different languages, the other devices switch to the language of the first.
- A translation language per device needs a stored translation per language first.
- Code that makes, saves, looks up or shows a translation must use the shared rule, or the language the server returned with the translation.
