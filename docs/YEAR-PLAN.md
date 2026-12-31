# Your own dated plan in My Training

My Training can follow a plan you already have, week by week up to a fixed date, instead of making the weeks itself. The plan is a file (`apex-plan`, JSON). It is personal, so none is in this repository: keep it out of commits.

- [Using it](#using-it)
- [What changes by itself, and what waits for you](#what-changes-by-itself-and-what-waits-for-you)
- [The coach](#the-coach)
- [The file](#the-file)
- [Where the code is](#where-the-code-is)

## Using it

1. Open **My Training**, then **Load a plan file** (with a plan running: the settings button first).
2. The page shows the name, dates, number of sessions and events in the file. Nothing has changed yet.
3. Press **Use this plan**. Before its first day the app says when it starts. A My Training plan you already had goes on until then.

The plan and every change to it are synced to your paired devices, so load the file once. Update all of them to this version first: an older version does not know the plan and drops it from the shared state.

**Stop following it** in the settings keeps the file and everything you recorded. **Load a newer file** replaces the plan. With the same `id` your place in it and the agreed changes to weights stay; moves and swaps from this week on come from the new file.

A home-made Android build can carry the file: put it at `mobile/my-plan.json` (ignored by Git) before `npm run build`, and the setup page offers it. Do not share such an APK, because the plan is inside it.

## What changes by itself, and what waits for you

The plan says what was meant. What you see for today is worked out from what you really did, always with the reason next to it.

| By itself | Rule |
|---|---|
| Main lifts | 2.5 kg more when every set was easier than planned. The same weight again after one miss, 5% less after two in a row. 10% less the first time after two weeks or more away. At most 12% above the plan. |
| Other exercises | More reps to the top of the range, then more weight. |
| Watts | From your current FTP, so they change after a test and never by themselves. |
| Runs | At most 10% further than your longest run of the last 30 days. 3 km after three weeks off or pain. |
| Long rides | At most 30% or 30 minutes longer than your longest of the last four weeks, whichever is more. |
| Intervals | One block less after two hard rides that were cut short or below the planned power. |

Events are never shortened or eased. The daily check-in can still ease or cancel any other session, as in the rest of My Training.

| Only after **Accept** | When it is offered |
|---|---|
| Move a missed session, or do it in place of a smaller one | The plan's own order for busy weeks decides; a missed small session is left out. |
| Repeat the last full week | One week nearly without training. |
| A gentle week | Two weeks nearly without training. |
| Ride instead of run | You reported pain. |
| Everything the coach proposes | See below. |

The first four are made without asking when **Adjust my plan by itself** is on (Calendar or My Training; off to begin with). Each change is listed with its reason and an **Undo**, and is taken back when the missed session turns up late from a watch. The coach's proposals always wait for **Accept**.

The file never changes and events keep their dates. Later weeks in the Calendar show how the rules for runs, long rides and intervals would play out from here, with what the plan said next to it.

## In the Calendar

- **Week, month, year**: sessions and time done of those due so far, by sport, what was missed or left out, and the next tests and events with whether you are on track for them.
- **Days**: a tick under an activity names the session it stands for. A click on a planned session opens it in My Training.
- **Delete**: the bin on a planned session takes just that one out of the plan, with **Undo** for a moment. Events, tests and other marked days ask first. In My Training every session has **Delete** next to **Skip**: a skipped session stays in sight as left out, a deleted one is gone from the week, the totals and what the coach sees. **Deleted sessions** under the week puts them back.
- **Year**: a bar per week, planned and done.

## The coach

**Your coach** in My Training says how the last week went, what was adjusted and what it proposes.

- **Once a week**, after a week of the plan has ended, the AI looks at it by itself. It uses your own AI key. Switch it off with **Weekly review by the AI coach** in the settings.
- **Something changed?** Type it ("away next week", "my knee hurts", "add a ride on 1 and 3 January") and press **Update my plan**. **Plan** in the coach chat does the same.
- **Without an AI key** the rules above still work and the box understands a few plain words: away, busy, ill, pain when running, or a ride, run or gym session to add on a day you name.
- **What it sees**: every activity of the last six weeks, whatever the sport, gym sessions with each set. On the PC, and on a phone that uses the PC's AI key, it can also look things up in the whole history.

The AI can only propose: move, leave out, replace a ride or run, change sets or weights, make a week easier and, when you ask for it, add a session or put a skipped one back. A new session is held to what your last weeks allow, and the reason says when it is shorter than you asked. Each proposal is checked before you see it. Too big a step, two hard days next to each other, another week, an event or an unknown session is refused and listed under **Not used** (**Not possible** when you had asked for it), each with its reason.

It can change this week and the next three. For longer changes, load a new file.

## The file

```json
{
  "format": "apex-plan", "v": 1,
  "id": "my-plan", "title": "Spring", "start": "2027-01-04", "end": "2027-03-28",
  "about": "One or two sentences for the coach.",
  "rules": { "runCap": 150, "runPace": 7 },
  "priority": ["long", "liftA", "key", "liftB", "run"],
  "targets": [{ "day": "2027-01-28", "ftp": [205, 215] }],
  "blocks": [{ "name": "Base", "why": "Ride mostly easily." }],
  "tips": { "2027-01-04": "Shown on that day." },
  "lifts": {
    "A": {
      "title": "Squat day", "min": 60, "heavyLegs": true, "rir": [1, 2],
      "rows": [["Seated Cable Row - V Grip (Cable)", 3, [8, 10], 50]],
      "finish": "Plank: 3 × 40 s."
    }
  },
  "weeks": [
    {
      "start": "2027-01-04", "block": 0, "kind": "build",
      "s": [
        { "d": 1, "lift": "A", "role": "liftA", "main": [["Squat (Barbell)", 3, 5, 80]] },
        { "d": 2, "run": 3 },
        { "d": 3, "ride": "ss 3 10" },
        { "d": 6, "ride": "ez 90", "role": "long" }
      ]
    }
  ]
}
```

- `weeks`: one entry per week, `start` always a Monday, 110 at most. `kind` is `build`, `easy` or `event`; `block` is the place in `blocks`; `note` is optional.
- `s`: the sessions. `d` is the day (0 Monday to 6 Sunday), with exactly one of `ride`, `run` (kilometres) or `lift` (a key of `lifts`). Optional: `role`, `title`, `min`, `note`, `flag` (a name on the year's ridge), `power` (`[62, 68]`, percent of FTP), and for lifts `main` and `sets`.
- An exercise is `[name, sets, reps, kg, warm-up]`. `reps` is a number or a range `[8, 10]`, `kg` may be `null`, and `warm-up` is an optional list of `[kg, reps]`. Use the exercise names of your Hevy list, so that **Send to Hevy** finds them.
- `rules.runCap` is the highest heart rate for easy runs, `runPace` the minutes per kilometre used for their length. `rir` is how many reps to leave in reserve.
- `role` is one of `event`, `test`, `long`, `liftA`, `key`, `liftB`, `liftC`, `run`, `easy`, `run2`. `priority` lists which to keep first in a busy week.

| Ride | Meaning |
|---|---|
| `ss 3 10` | sweet spot, 3 blocks of 10 minutes |
| `th 3 12` | threshold |
| `vo 4 4` | VO2 max |
| `mb 3 9` | 3 sets of 9 minutes, 30 s hard and 15 s easy |
| `ez 90` | 90 minutes easy |
| `ez 150 t45` | the last 45 minutes at tempo |
| `ez 45 3x3` | with three short efforts |
| `test` | the ramp test |

A file with mistakes is refused, with the week and session of each. `tests/sample-plan.cjs` holds a complete made-up plan.

## Where the code is

| File | What it does |
|---|---|
| `js/velo-plan-track.js` | Planned against done, the weeks ahead, goals, and the changes made by themselves (pure) |
| `js/app-plan-calendar.js`, `css/plan-calendar.css` | The plan in the Calendar |
| `js/velo-year-plan.js` | Reads the file, gives its weeks to `js/velo-training.js`, and holds the rules above (pure) |
| `js/velo-plan-coach.js` | The prompt, the check of every proposal, the review without an AI (pure) |
| `js/app-year-plan.js` | The page: file, year ridge, coach card, weekly review, coach chat (mixin) |
| `mobile/src/native-training.js` | How the phone draws it |

The plan is kept in the setting `apex_year_plan_v1`. What you follow, the accepted changes and the last review are part of `apex_training_v1` (`follow`, `adj`, `review`, and `as` on a week).

Tests: `tests/year-plan.test.js`, `tests/plan-track.test.js`, `tests/plan-calendar-browser.cjs`, `tests/plan-coach.test.js`, `tests/year-plan-browser.cjs`, and the "dated plan" flow of `mobile/tests/phone-ux.cjs`.
