# Handoff
A Two Screen app for engineers changing shifts.

## User story

As an engineer taking over the on-call shift, I want to see which incidents are open, what the previous shift tried, and what to do next so I can pick up an investigation without repeating work.

## Planned workflow

1. **Create an incident.** From the board, select **New incident** and enter a title, affected service, severity, owner name, and first next action. Saving adds an open incident to the board.
2. **View the handoff board.** Scan the open incidents to see which service needs attention, who owns the investigation, and what action is due. Select an incident title to read its history.
3. **Add a timeline update.** Record what you tried and enter the next action. Saving adds a dated entry to the timeline and updates the next action on the board.
4. **Resolve with a note.** Enter how you confirmed recovery and select **Resolve incident**. A resolution note is required. The detail screen keeps the note in the timeline and shows the incident as resolved. The incident leaves the open board.

The planned MERN prototype runs locally for one on-call team. It uses fictional incidents and typed owner names. Sign-in and cloud hosting are outside the scope of this version.

## Screen sketches

### Handoff board

```text
Open incidents (1)                                [New incident]
----------------------------------------------------------------
Checkout is slow                                      [Open >]
Checkout API     High severity     Owner: Maya
Next action: Check checkout latency at 18:30.
```

### Incident detail

```text
[< Back to board]

Checkout is slow                                          OPEN
Checkout API     High severity     Owner: Maya
Next action: Check checkout latency at 18:30.
----------------------------------------------------------------
Timeline
17:45   Incident opened. Checkout latency rose after deployment.
18:10   Rolled back the checkout deployment.
        Next action: Check checkout latency at 18:30.
----------------------------------------------------------------
Add an update
What did you try?           [                                 ]
What should happen next?    [                                 ]
                                                 [Save update]
----------------------------------------------------------------
Resolve this incident
How did you confirm recovery? (required)
[                                                             ]
                                            [Resolve incident]
```

For a walkthrough, open **Checkout is slow** from the board. At 18:30, enter “Checkout latency has stayed below 200 ms for 15 minutes since the rollback” as the resolution note. After resolving, the detail screen should show that note and the board should show zero open incidents.
