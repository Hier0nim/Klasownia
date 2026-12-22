# Classroom storage and recovery

Run the [checks](development.md#checks) from the repo root in `devenv shell`.
Use disposable browser profiles and synthetic pupil names. Keep production
databases, backups and keys out of test runs.

## Follow a classroom edit

```mermaid
flowchart TD
    Tool[Classroom tool] --> Rules[Classroom rules]
    Rules --> Local[IndexedDB transaction]
    Local --> View[Subscriptions in open tabs]
    Local -->|Enrolled workspace| Queue[Pending request bytes]
    Queue --> HTTP[Background delivery]
    HTTP --> API[Authenticated classroom API]
    API --> DB[SQLite transaction]
    DB --> Rows[Domain tables]
    DB --> Versions[Record revisions and deletions]
    DB --> Receipts[Batch receipts]
    API -->|Complete pull| Local
```

The browser stores the unpaired classroom separately from each enrolled
workspace. The teacher can keep working offline. The browser saves a pending
request in the same transaction as the edit. The request names the workspace
and generation it belongs to.

The API checks the device under the database transaction. A pupil name has
its own version. Changing attendance updates the session version, which a
draw must check. The workspace cursor orders committed batches. Server
timestamps record when the API accepted an edit.

## Trace a lost reply

```mermaid
sequenceDiagram
    participant T as Teacher
    participant B as Browser
    participant S as API
    T->>B: Save A offline
    T->>B: Edit again, B expects version A
    B->>S: Send A after reconnecting
    S--xB: Commit A, lose reply
    B->>S: Retry identical bytes for A
    S-->>B: Return receipt for A
    B->>S: Send B
    S-->>B: Return receipt for B
    B->>S: Pull since last complete cursor
    S-->>B: Changed records, deletions and cursor
    B->>B: Install in one transaction
```

An acknowledgement removes only its own pending request. If another device
saved between A and B, the next pull includes its changes too.

## Recover conflicting changes

When the server rejects an edit, the browser keeps that edit and any later
edits that depend on it. It continues sending unrelated work. For example,
two teachers can score different matches on the same live schedule. If they
edit the same match, the second teacher must review the conflict.

If the browser cannot read a pending request, it pauses delivery and pulls
because it cannot tell which local records the request changed. You can
still work locally and export a copy.

**Loading server data replaces the classroom in this browser.** In "Moje
dane", choose "Pobierz kopię lokalną". Verify the downloaded file before
loading the server data. Reapply any missing changes from the copy by hand.
Restoring the entire file would replace other devices' changes too.

## Rehearse replacement and rollback

**Replacement changes the shared classroom for every connected device.**
Finish open forms and download a separate JSON file from "Moje dane" on
each device. Label files by device and time. Compare divergent copies and
choose one with the teacher. Keep the others for manual recovery.

1. Use a fresh database path and key directory. The API applies its schema
   at startup and refuses databases with unknown migrations. The deployment
   probe also rejects an incompatible database. Keep the previous build,
   database and keys together for rollback.
2. In an isolated browser, import the selected file. Check pupil order,
   absences, teams, scores, locker assignments and the timer. Verify that
   the receiving browser keeps its theme.
3. Pair two test profiles. Publish the checked classroom from the origin
   and download it on the second device. Change one pupil offline, reconnect
   and verify the edit on both devices.
4. To rehearse rollback, stop the test API. Restore the matching API build,
   a consistent SQLite backup and its complete key directory to a separate
   test location. Follow the [recovery precautions](deployment.md#recover-a-failed-release)
   and verify the restored class in an isolated profile. Keep incompatible
   clients disconnected.

JSON recovers saved teaching data. It omits unsaved drafts, pending requests,
credentials, device identity and browser preferences. It cannot restore
account access or establish which of two divergent edits the teacher intended.
