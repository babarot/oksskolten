---
paths:
  - ".github/workflows/**"
---

# GitHub Actions Workflow Rules

After editing workflow files, always run the following checks and fix any issues before considering the task complete.

## pinact — SHA pinning

[github.com/suzuki-shunsuke/pinact](https://github.com/suzuki-shunsuke/pinact)

Pin third-party actions to full-length commit SHAs to mitigate supply chain attacks. The `-u` flag updates actions to their latest stable version before pinning. `PINACT_MIN_AGE=7` skips releases younger than 7 days as a cooldown window.

```bash
PINACT_MIN_AGE=7 pinact run -u
```

## jactionlint — workflow linter

[github.com/jdx/jactionlint](https://github.com/jdx/jactionlint)

Runs the checks of actionlint (syntax, expression types, shellcheck) plus security and policy rules: explicit `permissions` on every job, `timeout-minutes`, credentials left in the checkout, SHA pins, script injection and cache poisoning. It reads `.github/jactionlint.yaml`, which babarot/github-config syncs, and the jactionlint workflow runs the same check on every pull request. Legitimate exceptions get `# jactionlint ignore=<rule>` on the line above, with a comment explaining why.

Run the version that the jactionlint workflow pins:

```bash
mise x "github:jdx/jactionlint@$(grep -o 'jactionlint@[0-9.]*' .github/workflows/jactionlint.yaml | cut -d@ -f2)" -- jactionlint
```
