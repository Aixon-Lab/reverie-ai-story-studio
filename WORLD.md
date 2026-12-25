# The living world

A conversation used to hold its characters only while they were replying. The living world gives them somewhere to be the rest of the time: a story clock, other people, things under way, and consequences that arrive later.

It is on by default for new conversations (`settings.worldAutoStart`). Older ones start only when you press **Wake this world** in the World tab.

## Two forces that never meet

| | Knows | May write |
|---|---|---|
| **Will** | What each person knows and wants, and the new part of the scene | What people away from the scene did, and what the scene made true |
| **Fate** | Everything, including your destinies and the hidden truths | Circumstance only: arrivals, news, objects, timing |

Will is never told your destinies. Fate may put a thing in somebody's path but may not say what they feel or decide. `takesAwayAChoice` in `shared/world/engine.ts` throws such a line away. The model writing a reply sees neither the destinies nor anyone else's secrets: `shared/world/compose.ts` takes a `WorldState`, which has no destinies in it.

A destiny is therefore something the world leans toward, and a character can refuse it. Refusals are remembered, and the next attempt goes another way. After three, a `drift` or `pull` destiny stops trying. A `bound` one does not.

A `pull` or `bound` destiny is owed a turn once its pace has gone by, whatever the dice say. It only waits for a tense moment to end. Progress moves one step at a time and needs proof: an event on record, or a line copied word for word from the story, which the code checks.

## What happens, and when

Code decides, with seeded dice, and the model fills in the result. The chance of an event rises through a lull, falls to nothing after something big, and is always nothing while a moment is being played that should not be interrupted.

A big event needs a cause already on record. Without one it is turned into a small sign now, and the event itself waits until it can be paid off.

## Cost

Passes run after a reply is delivered, so they add no wait to it. They use the helper model.

- Start: one call.
- On the **Alive** setting: about one call every four messages, and a second when the dice land on something.
- An event or a walk-on's answer: one reply from your main model.
- A conversation you are not using makes no calls.

## Rewinding

The world is a chain of small changes, each tied to the message it was made after and to a hash of the text it read. Swipe, edit, delete or fork, and the world folds back to what that version of the transcript supports. Each fork keeps its own world.

If the opening scene of a time skip is taken back, the skipped time is taken back too.

## Limits

- A world you remove stays removed. It does not start again by itself.
- A story keeps up to eight destinies and forty minor people.
- The check that stops Fate writing somebody's choice reads English. In other languages only the instruction to the model stands.
- What people do away from the scene follows their temperament, which comes from [the mind](MIND.md).

## Files

- `shared/world/` types, clock, fold (rewinding), engine (dice and rules), compose (what a speaker may know), prompts
- `server/world/` storage and passes; one file per conversation in `data/worlds/`
- `server/routes/world.ts` API
- `src/components/world/` the World tab and Pass time

## Rules to keep

1. `compose.ts` takes state, never `WorldFile`.
2. Never write the player's words, actions or feelings.
3. Never run a pass on a swipe, a continue or a draft.
4. With no world, or with it switched off, prompts must be exactly what they were before.
