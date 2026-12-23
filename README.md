# Handoff

[![CI](https://github.com/jscyril/handoff/actions/workflows/ci.yml/badge.svg)](https://github.com/jscyril/handoff/actions/workflows/ci.yml)

Handoff is an incident board for on-call engineers changing shifts, built with MongoDB, Express, React and Node.js.

**The problem:** when a shift ends, what was tried and what should happen next is often scattered across chat. The next engineer repeats work or acts on old information. Handoff keeps both on the incident, packages the open queue into a brief for the next shift, and shows what changed after that brief was written.

![A published shift brief from Maya to Jules, with a changed incident highlighted](docs/screenshots/handoff.png)

## Features

- **Shift handoffs.** Publish a snapshot of every open incident with a note. The incoming engineer sees that snapshot beside anything that has changed since. Acknowledging it moves the outgoing engineer's open incidents to them.
- **Incident timeline.** Each update records what was tried and the next action.
- **Safe concurrent edits.** If two people edit the same incident, the later save is refused, shown the newer state, and keeps its draft.
- **Resolution with a note.** Resolved incidents leave the open queue and keep their history.
- **Searchable queue.** Filter open or resolved incidents by severity, title or service, with cursor pagination.
- **Validation and errors.** The API checks required text, lengths, severity and IDs, and returns JSON errors. The forms keep your draft when a save fails.

| Board | Mobile detail |
| --- | --- |
| ![Open incident queue on desktop](docs/screenshots/board.png) | ![Incident detail on mobile](docs/screenshots/mobile-detail.png) |

## Technologies

| Layer | Used |
| --- | --- |
| Frontend | React 19, Vite 7, plain CSS |
| Backend | Node.js 24, Express 5 |
| Database | MongoDB with Mongoose 9 |
| Testing | Node's test runner, headless Chrome, GitHub Actions |
| AI tools | Code0 VS Code extension, plus others [listed below](#work-done-outside-code0) |

## Setup

You need Node.js 24, npm and MongoDB. From the repository root:

```sh
npm --prefix server ci
npm --prefix client ci
cp server/.env.example server/.env
```

The sample configuration uses a local database named `handoff`. If MongoDB is not already running on port 27017, start it in its own terminal:

```sh
mkdir -p "$HOME/handoff-data"
mongod --dbpath "$HOME/handoff-data" --bind_ip 127.0.0.1 --port 27017
```

## Run

Optionally add four fictional incidents. Running this again keeps any edits you made to them.

```sh
npm --prefix server run seed:demo
```

Start the API and the client in separate terminals, then open <http://127.0.0.1:5173>.

```sh
npm --prefix server run dev
```

```sh
npm --prefix client run dev
```

## Two-minute demo

1. Load the demo data and open the board. **Checkout latency after deploy** belongs to Maya.
2. Select **Prepare handoff**. Enter Maya as outgoing, Jules as incoming, add a note and publish.
3. In a second tab, open the checkout incident and save an update.
4. Back in the brief, select **Check for changes**. The original next action stays, with the new one beside it.
5. Acknowledge as Jules. The checkout incident now belongs to Jules, while Ari's and Noor's incidents keep their owners.
6. To see conflict handling, open one incident in two tabs and save a different update in each. The second save is refused and its draft stays in the form.

## Architecture

```mermaid
flowchart LR
  UI["React client"] -->|"/api"| Vite["Vite dev proxy"]
  Vite --> API["Express routes"]
  API --> Models["Mongoose models"]
  Models --> DB[("MongoDB")]
```

| Path | Responsibility |
| --- | --- |
| `client/src/main.jsx` | Board, search, filters and navigation |
| `client/src/IncidentDetail.jsx`, `IncidentForm.jsx` | Timeline, updates, resolution and creation |
| `client/src/ShiftHandoffs.jsx` | Publish, compare and acknowledge briefs |
| `client/src/api.js` | Shared requests and error handling |
| `server/app.js` | Express setup, JSON 404s and error handling |
| `server/routes/` | Incident and handoff endpoints |
| `server/models/` | Mongoose schemas and indexes |
| `server/validation.js` | Required text and length limits |

### API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Check that Express is responding |
| `GET /api/queue` | Up to 20 summaries, the total and the next cursor. Accepts `status`, `severity`, `q` and `cursor` |
| `GET /api/incidents` | All open incidents, with full details |
| `POST /api/incidents` | Create an incident |
| `GET /api/incidents/:id` | Incident and timeline |
| `POST /api/incidents/:id/updates` | Add an update. Requires the `revision` the editor loaded |
| `POST /api/incidents/:id/resolve` | Resolve with a note. Requires `revision` |
| `GET /api/handoffs/preview` | Open incidents to include in a brief |
| `POST /api/handoffs` | Publish a brief |
| `GET /api/handoffs` | The 30 most recent briefs |
| `GET /api/handoffs/:id` | A brief compared with the live incidents |
| `POST /api/handoffs/:id/acknowledge` | Acknowledge and transfer ownership |

### Design decisions

- **Revision check inside the write.** An update matches the incident's ID, open status and expected revision in one `findOneAndUpdate`, so no other write can slip between the check and the save. A mismatch returns 409 with the current incident.
- **Timeline embedded in the incident.** Adding an entry and changing the next action is one atomic document write.
- **Retry-safe publishing.** The browser creates the brief's ID, and `$setOnInsert` means a retry never replaces the original snapshot.
- **Transfer before receipt.** Acknowledging updates two collections without a transaction. Ownership moves first, so if a step fails, acknowledging again safely finishes the job.
- **Cursor pagination.** Rows sort by creation time and ID, so new incidents do not shift later pages. A compound index on status, creation time and ID supports this sort.

## Testing

```sh
npm --prefix server run test:workflow
npm --prefix client run build
```

The workflow needs `mongod`, Chrome and free ports 27019, 3001 and 5173, so stop the dev servers first. Set `CHROME_BIN` if Chrome is not at `/opt/google/chrome/chrome`. It uses a temporary database and cleans up afterwards. Add `-- --screenshots` to refresh the images above.

- **API tests** cover validation, persistence, simultaneous updates and resolutions, pagination, snapshots, and ownership transfer. They check the stored MongoDB documents as well as the responses.
- **Browser tests** cover creating an incident, surviving an Express restart, an API outage, both two-tab conflicts, and the full handoff flow.

GitHub Actions runs the API tests and client build on every push. With MongoDB on port 27017, `npm --prefix server test` runs the API tests alone.

## AI development experience

I used the **Code0 VS Code extension** for the five activities below. For each one, Code0 proposed a plan, I approved it, it wrote the code, and I ran the checks on my machine. Code0 ran with Codex as its model provider. The [main prompts](docs/code0.md) and [Code0's task records](.code0/tasks) are in this repository.

![Code0 chat reviewing the update flow and finding that two updates can both succeed, beside the server code and the five Code0 tasks](docs/screenshots/code0-review.png)

*Code0's review for activity 1, beside the current version of the check it led to. The task list is on the right.*

| # | Activity | How Code0 helped | What I verified | Outcome |
| --- | --- | --- | --- | --- |
| 1 | **Finding and fixing lost updates** | Reviewed the update flow and found that a stale tab could silently replace a newer next action. Added the revision check and tests. | Ran the API tests and the two-tab Chrome workflow. | The stale save is refused, the draft is kept, and saving again takes a deliberate click. |
| 2 | **Incident resolution** | Added the endpoint, required note and open-status guard, with a test that sends two resolutions at once. | Ran the same workflow and checked the note after a refresh. | Only one resolution is stored, and the incident leaves the open queue. |
| 3 | **Timeline updates** | Built the detail screen and a single write for the entry and next action. | Ran the API tests and browser workflow. | An invalid update changes nothing. A valid one appears exactly once after a refresh. |
| 4 | **Creation and persistence** | Added the model, validation, routes, board and form. | Created an incident through the browser workflow, restarted Express and compared IDs. | The same incident ID was still there after the restart. |
| 5 | **Project scaffold** | Set up React, the Vite proxy and the Express health route. | Ran the build, called both health URLs and loaded the page in Chrome. | Both returned HTTP 200 and the page showed the API status. |

**Where Code0 needed help:** its environment could not reach the npm registry or start MongoDB, so I ran the installs, database tests and browser tests locally and pasted the results back. `npm audit` also reported critical advisories in the MongoDB driver used by Mongoose 8. Upgrading to Mongoose 9.13.6 cleared them.

### Work done outside Code0

I also used Codex directly for the visual redesign, queue API, demo data, screenshots and the first version of shift handoffs. Another AI assistant helped with a final review and its fixes: ownership transfer, the revision check on resolution, length limits, error handling, the server file layout, CI and this README.

## Known limitations

- There is no sign-in. Names are typed, so an acknowledgment is not proof of identity.
- Ownership transfer matches the outgoing engineer's name, ignoring case. A different spelling will not match.
- Other people's changes appear after a reload, a conflict or **Check for changes**. There are no live updates.
- Unsaved drafts are lost if you leave the page.
- Search matches text anywhere in the title or service, so it can scan every incident with the selected status.
- Timelines are stored inside the incident document, which suits short histories.
- The project is set up to run locally and has no production deployment.
