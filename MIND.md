# The mind

A character card says who somebody is. The mind works out what made them that way, and lets that past decide how each moment lands.

Two people can share the same childhood and meet the same shove in opposite ways, because of what happened next. Here that comes from the life, corrected against the card.

## How it works

1. **Card to life.** One request to the helper model turns the card into temperament, upbringing, 8 to 14 life events, what this adult does in ten test moments, and what they believe. Each event says what happened, what they did, and how it turned out. Events are marked as coming from the card or filled in. This happens once per character, and again only if the card changes.
2. **Life to person.** Code lives the events in order. Everything learned comes from the same rule the story later uses. If the result disagrees with the card, habits are nudged until the adult matches the card. This matters: in eight test characters the life alone gave the card's behaviour in 33 of 77 test moments, and the nudge supplied most of the rest.
3. **Moment to reaction.** What was just said becomes a few cues, such as *cornered* or *held*. The mind turns cues into a feeling, a first impulse, a chance to hold it back, and an act. The writing model gets this as a few plain sentences.
4. **What else is on their mind.** Before the act is settled, everything pressing on them competes for a small stage: a need running low, an old hurt or kindness from the person in front of them, a promise to themselves, a goal, a fear. Only what gets on the stage affects the choice, and the stage shrinks in a panic. Mood, goals, tiredness and feelings about people come from the character's memory, so both halves act as one person.
5. **Story to change.** What happens in the chat teaches the character by the same rule. Editing, swiping or deleting messages rewinds it.

Feeling, learning, habit, restraint and belief are arithmetic. They use no tokens.

## What it can do

- Learn fear, and learn that a place is safe. The fear is covered over, not erased, so it can return somewhere else, after a long time, or after a new shock.
- Keep a fear alive by always leaving before finding out.
- Repeat what worked, and stop what cost too much.
- Hold an impulse back, less well when tired, stressed or overwhelmed.
- Size up an opponent. Somebody who hits back does not do it to a crowd with knives.
- Go without closeness, respect, safety or a say in things, and act on it.
- Expect one person to take honesty well and another to use it, from how each has answered before.
- Regret something, decide overnight not to do it again, and forget that decision when overwhelmed. Somebody anxious worries instead, and ends up more afraid.
- Notice acting out of character.
- Stop pressing on an old hurt with time, without forgetting it. Only amends make it smaller.
- Be changed more by childhood than by last week, and more if they are sensitive, for better and for worse.

## Cost

| What | When | Model use |
|---|---|---|
| Writing the life | Once per character | One helper call, about 1,000 tokens out |
| Reading a message | Decision assistant on | One small decision request, sent instead of the old one |
| Reading a message | Decision assistant off | None. The writing model gets the character's habits and picks |
| Correcting readings | With normal memory | A few lines added to the existing memory request |
| Everything else | Every message | None |

The text added to a reply is capped at 320 tokens.

## What was measured

- The same card (childhood beatings), same temperament, two different later lives: one gave way or froze in 12 of 12 replies, the other fought back in 12 of 12, on a strong and a cheap writing model, with the decision assistant's kind of input and without it. The two lives were written by hand, and the moment was given to the mind rather than read by a model.
- Replayed readings: about eight kind exchanges were enough for one guarded character to start letting comfort in. About forty of betrayal and violence turned the same fighter into somebody who freezes. One bad evening changes almost nothing.
- Blind comparison of replies with and without the mind, 24 pairs each, judged by a model: no difference with a strong writer (12 to 12), and the mind preferred 19 to 5 with a cheap one. The moments were given by hand here too. These are small samples and no human judged them.
- 2,000 simulated people with the same childhood violence and random temperaments and outcomes became ten kinds of adult. About one in six met an attack with an attack. The settings were tuned to give a spread like this, so it shows what the engine can do, not that it is right.
- Each part of the inner life was switched off in turn, on 80 simulated people, with the tuned numbers shifted by up to a quarter. Losing a part weakened or removed its behaviour in all 18 runs. This shows that every part does something, not that it does it the way people do.
- The inner life changes what characters choose. It has not been shown to make replies better. With the version in use, 87 of 144 test moments gave the same prompt with it on or off, and in the 57 that differed a model judging blind preferred it 30 times to 27. An earlier version that also told the writing model what was on the character's mind scored 78 to 63 with 3 ties, and missed the bar set for its last run, so those thoughts appear only on the Life tab.
- With the decision assistant off, messages are read by matching words. On 240 test lines it had never seen, it found 50 of 100 plainly stated events and 10 of 60 hinted ones, and 44 lines got a wrong reading. The writing model still sees the message itself, and the memory pass corrects readings later.
- No live decision model has been called yet. That path is tested only with scripted answers.

## What it is not

It is not conscious and it is not a copy of a brain. It uses rules from learning theory and psychology that have real support: prediction error, attention to surprise, extinction as new learning, relief as reward, differential susceptibility. The numbers that join them together were chosen by us and tuned until the behaviour looked right. Nobody has those numbers for real people.

It has no "trauma score" and no "warrior gene", because the evidence says neither predicts a person.

## Files

- `shared/mind/`: the pure engine. `engine.ts` learns and reacts, `chip.ts` reads the card, `live.ts` replays the story, `compose.ts` writes the words. `inner.ts` holds needs, attention, expectations and life between scenes, and `notice.ts` reads messages without a model.
- `server/mind/`: storage and the few model calls.
- `src/components/mind/LifePanel.tsx`: the Life tab in a character's mind.

## Rules to keep

- No numbers or psychology terms in anything the writing model sees.
- State is always rebuilt from the messages, never edited in place.
- The card wins over the maths.
- Every part of `inner.ts` needs a test in `parts.test.ts` that fails when the part is taken out.
- `shared/mind/mind.test.ts` describes behaviour. If a change breaks one, the change is wrong until shown otherwise.
