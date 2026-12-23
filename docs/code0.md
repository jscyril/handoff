# Code0 prompts

These are the main prompts sent to the Code0 VS Code extension (2.3.5) on 22 December 2026, copied unedited from its session log. Follow-up messages, mostly pasted test output, are left out. I used a separate Codex chat to help draft the prompts. The [README](../README.md#ai-development-experience) covers what each one produced and how I checked it.

Code0 wrote a plan for each work item and waited for approval before editing. Its own records are in [`.code0/tasks`](../.code0/tasks). The resolution record still shows an open checkbox because its last verification step was never closed in the Code0 panel. The full workflow run after the next work item covered that step.

## 1. Health-check scaffold

Work item [`6b2a22d218b0984e771560f0`](../.code0/tasks/6b2a22d218b0984e771560f0.md)

````text
Set up Handoff with a React and Vite client in client/ and a Node and Express server in server/. Use JavaScript, npm, a Vite proxy for /api, and a GET /api/health route. Add .gitignore for dependencies and local .env files. Give me the exact install and run commands for both folders and explain how the browser reaches Express. Stop at the health check.
````

## 2. Incident creation and persistence

Work item [`6b2a598118b0984e771571b9`](../.code0/tasks/6b2a598118b0984e771571b9.md)

````text
Close the health-check task using my local verification results: both npm installs passed, the client production build passed, both the direct and proxied health URLs returned HTTP 200 with {"status":"ok"}, and Chrome rendered “API status: ok”. Record this in the README as one Code0 activity, distinguishing what Code0 implemented from what I verified locally.

Next, implement incident creation and the handoff board. Stop when I can create an incident in React, restart Express, and still see it on the board.

1. Inspect the existing client, server, and README. Keep the health route working.
2. Connect Express to MongoDB using Mongoose and MONGODB_URI from server/.env. Add server/.env.example with a local sample URI and document how to start the database. Use an existing local MongoDB instance or available local Docker setup. Keep credentials out of Git.
3. Add POST /api/incidents and GET /api/incidents. Require a title, service, severity, owner, and next action. Reject blank text and unsupported severity values with a useful 400 response. Set the status to open and the creation time on the server. Return 201 with the saved incident on creation. List incidents newest first.
4. Replace the health-only landing page with the handoff board and a “New incident” form. Fetch through the existing /api proxy. Show loading, empty, and error states. Preserve the form draft if saving fails and show the new incident after saving succeeds.
5. Test against a separate test database. Verify that valid input persists, invalid input creates no document, and the list returns the saved incident. Run the client production build.
6. Verify the main workflow: create “Checkout latency after deploy” through the form, record its ID, restart Express, refresh, and confirm the same ID is returned and the incident is still visible. Update the README with the commands that worked. Leave timeline updates and resolution for the next task.

Do all available work yourself. If the environment blocks a check, finish the independent work first, then give me one copy-paste block for the remaining local checks. Report PASS with observed evidence or NEEDS MANUAL ACTION with the smallest action required. Never report a check as passed unless it ran.
````

## 3. Detail screen and timeline updates

Work item [`6b2a5cb31b66acaa64d07975`](../.code0/tasks/6b2a5cb31b66acaa64d07975.md)

````text
Build the incident detail screen and timeline updates on top of the verified board. Stop before incident resolution.

1. Make each incident title on the board open a detail view with a “Back to board” link. Show the owner, severity, current next action, and chronological timeline. Existing incidents with no timeline should open normally.
2. Add GET /api/incidents/:id and POST /api/incidents/:id/updates. Each update requires two nonblank strings: what was tried and what should happen next. In one MongoDB write, append a server-timestamped timeline entry and replace the current next action. Return 400 for invalid input and 404 for an unknown valid ID.
3. Preserve the typed draft if saving fails. After a successful save, show the new entry and next action. Returning to the board should show the updated next action there too.
4. Extend the isolated API tests and existing browser workflow. Verify that a rejected update changes nothing, a valid update appears exactly once after refresh, and the board shows the new next action. Keep the existing creation and restart checks passing. Run the production build.
5. Record observed results in the README and distinguish your checks from mine. If local verification is needed, give me one command that starts and cleans up its own services.

Also inspect the two critical npm audit findings previously reported in server/. Identify the affected dependencies and any available fix. Avoid a forced upgrade. If registry access blocks the audit, report it as pending.
````

## 4. Incident resolution

Work item [`6b2a7e9018b0984e77157e2b`](../.code0/tasks/6b2a7e9018b0984e77157e2b.md)

````text
Implement incident resolution on top of the verified timeline workflow.

1. Add a required resolution note to the detail screen. Keep the draft if saving fails. After success, show Resolved and the note in the timeline. Remove the incident from the open board while keeping its detail URL accessible.
2. Add a resolve endpoint. Reject blank notes with 400 and return 404 for an unknown valid ID. Use one MongoDB update that matches the ID and open status, sets the status to resolved, and appends a timestamped resolution entry. Return 409 if it was already resolved. Prevent new timeline updates after resolution, including from a stale tab.
3. Add an integration test that sends two resolve requests concurrently with distinct notes. Assert one 200, one 409, and exactly one stored resolution entry containing the winning note. Also verify that a blank note leaves the incident unchanged and that a resolved incident no longer appears on the open board.
4. Extend the existing browser workflow to resolve the incident, refresh the detail page, and confirm the note persists and the incident is gone from the board. Rerun the API tests and production build.
5. Update the README with observed results. If registry access is available, identify the two previously reported audit findings and any compatible fixes. Avoid npm audit fix --force.

Run all available checks yourself. If anything requires my local terminal, give me one copy-paste block covering the remaining checks, including the audit if it is still pending. Report only actual results.
````

## 5. Conflict review, then the revision check

Work item [`6b2a84659fdaa47ee6547105`](../.code0/tasks/6b2a84659fdaa47ee6547105.md)

````text
Review the current incident update and resolution flow in server/incidents.js and client/src/IncidentDetail.jsx. Read the existing tests too.

Walk me through two scenarios:
1. Two engineers open the same incident and submit different next actions.
2. One engineer resolves the incident while the other is typing an update.

For each, explain what MongoDB saves, what each browser displays, and whether the second engineer keeps their draft. Point to the exact handler and component behavior. Distinguish what you inferred from reading the code from what an existing test actually proves.

Propose the smallest change that prevents a stale tab from silently replacing a newer next action. Include how existing incidents would keep working and how you would test it. Stop after the review so I can inspect the plan.
````

````text
Implement your revision-check plan, including the API and two-tab browser tests. Keep the UI changes focused on conflict handling so the visual redesign can follow separately.

For POST /updates, require the revision the tab loaded. Match it in the same MongoDB write that appends the timeline entry, sets the next action, and increments the revision. Support existing incidents with no revision as revision 0. A missing or invalid revision in a request must never bypass the check.

For a 409, return the current incident and a machine-readable reason distinguishing a stale revision from an already-resolved incident. If it is still open, show the current saved action beside both preserved draft fields. Only resubmit after the engineer explicitly clicks again. If it is resolved, show the resolution note and keep the draft visible for copying. Disable further submissions on that incident.

Test both browser outcomes: A updates while B is editing, and A resolves while B is editing. Verify the losing request leaves MongoDB unchanged. Keep the existing resolution-race and legacy-incident tests passing.

Run the available checks. If local verification is needed, give me one command. Record only observed results in the README and distinguish your work from my verification.
````
