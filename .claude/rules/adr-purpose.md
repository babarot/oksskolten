# What an ADR is

This repository records decisions in `docs/adr`. This rule is loaded on every task, so that what an ADR is holds when you plan work, not only when you edit `docs/adr`. How to write one is in `.claude/rules/adr.md`, which is loaded when you work on `docs/adr`.

An ADR records a decision that sets the direction of the code and constrains later changes: what was decided, why, and what was rejected and why. It is written so that a later change knows what it must keep. It is not a specification: how the code behaves today is in the code, its tests and its user-facing docs.

An ADR is not a design document or a plan either. A design worked out and reviewed before implementation goes in a design document or a plan, not in `docs/adr`; never propose to "write the design as an ADR". When a design settles a decision that meets the bar below, propose an ADR for that decision alone.

## When to write one

- Write an ADR for a decision that later changes must keep, and whose reasons someone changing it should weigh again: a boundary between parts, a guarantee others rely on, a safety measure, a format that is stored or shared, a name users see, or a road deliberately not taken.
- Write it in the commit that implements the decision, or the one before. Do not leave an ADR waiting for code that may come out another way.
- A choice whose reasons nobody would need to weigh again when changing it (how a function is split, which helper a loop uses) does not need an ADR. That a change can pass code review is not a reason to skip an ADR, nor permission to reverse one.
