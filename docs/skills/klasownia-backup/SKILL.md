---
name: klasownia-backup
description: Generate or edit a Klasownia version 1 backup with class rosters, Paczkomat sets, or tool settings.
---

# Klasownia backups

Turn the user's request into a Klasownia backup. Use their exported JSON as the
base. If they want a new setup, use the example below. If they want to add
to an existing setup and haven't supplied an export, ask for it.

Import replaces the whole teaching save. When editing an export, change only
what the user asks for. Keep existing IDs, saved lessons, scores, rosters, and
rounds unless the requested edit needs to change them. Use fictional names in
examples. Do not invent assignment links.

## What to generate

- **Classes:** Add `{ "id": "...", "name": "...", "students": [...] }` to
  `workspace.classes`. Each student has `id` and `name`. Give new classes and
  students unique IDs. Keep each existing student's ID when renaming them.
- **Paczkomat:** Add a set with `id`, `name`, `color`, `demo`, `tasks`, and `round`
  to `ocenomat.machines`. Use `color: 0`, `demo: false`, and `round: null` for a new
  set unless the user asks for another color. Each task has `id`, `title`, and
  `url`. Use up to 30 sets, 24 tasks per set, 45 characters per set name, and
  100 per task title. Use short HTTP or HTTPS links without credentials so they
  fit in a QR code. IDs must be nonempty strings of at most 128 characters.
  Task IDs must be unique within a set. Keep `activeId` as an existing set ID,
  or `null` if there are no sets.
- **Existing Paczkomat sets:** Keep the round for a name, color, or task title
  edit. Ask before an edit that would discard progress. When adding, removing,
  or changing a task link, set that set's `round` to `null` and remove its entry
  from `workspace.lockerSessions`, if present.
- **Tool settings:** On a fresh setup, set `workspace.groups.mode` to `count` or
  `size`. The matching limits are 1-40 groups or 1-60 people per group.
  In `workspace.game`, use 1-12 `courts`; `duration` (1-240), `minutes` (1-90),
  and `change` (0-30) are all in minutes. Cyk uses `single` or `interval` mode.
  Its `work` and `rest` fields are minutes, with a maximum of 120 and 60.
  The matching seconds fields are 0-59; `rounds` is 1-30. For a fresh timer,
  set `clock.seconds` and `clock.left` to the work duration in seconds and keep
  `clock.ends` at `0`. Work and interval breaks must each last at least one
  second. Do not invent live clocks, draws, match results, or locker assignments.

## Output

Return one complete `.json` file or raw JSON. Do not add Markdown fences,
comments, or placeholders. Keep `format: "klasownia"` and `version: 1`. When
editing an export, keep its `savedAt`; restore uses it to resume running clocks.
Check that the JSON parses, IDs do not collide, and `activeId` points to a set
when one exists.

## Example backup

This backup contains one fictional class and one Paczkomat set. Replace the
sample records with the requested ones. To start empty, set `classes` and
`machines` to `[]` and `activeId` to `null`. Use the current UTC date and time
for `savedAt` if known.

```json
{
  "format": "klasownia",
  "version": 1,
  "savedAt": "2000-01-01T00:00:00.000Z",
  "workspace": {
    "classes": [
      {
        "id": "class-7b",
        "name": "7B",
        "students": [{ "id": "student-ala", "name": "Ala" }]
      }
    ],
    "sources": {},
    "picker": { "mode": "single", "drawn": [], "queue": [], "served": [], "current": "" },
    "groups": { "mode": "count", "count": 4, "size": 2, "teams": [], "locked": [] },
    "game": {
      "teams": [],
      "matches": [],
      "courts": 1,
      "duration": 30,
      "minutes": 4,
      "change": 1,
      "score": true,
      "stage": "setup"
    },
    "timer": {
      "mode": "single",
      "work": 5,
      "workSeconds": 0,
      "rest": 1,
      "restSeconds": 0,
      "rounds": 3,
      "round": 1,
      "phase": "work",
      "clock": { "seconds": 300, "left": 300, "ends": 0 }
    }
  },
  "ocenomat": {
    "activeId": "set-fractions",
    "machines": [
      {
        "id": "set-fractions",
        "name": "Ułamki",
        "color": 0,
        "demo": false,
        "tasks": [
          {
            "id": "task-1",
            "title": "Zadanie 1",
            "url": "https://example.org/zadanie-1"
          }
        ],
        "round": null
      }
    ]
  }
}
```
