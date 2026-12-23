# Handoff

Handoff is an incident board for engineers changing shifts. Open the queue to see who owns an incident, what the last engineer tried, and what needs to happen next. An incoming engineer can add an update or resolve the incident with a recovery note.

![Desktop handoff board showing the open incident queue and the next action for checkout latency](docs/screenshots/board.png)

## Run locally

Use Node.js 24, npm and MongoDB. From the repository root, install the dependencies and configure the API.

```sh
npm --prefix server ci
npm --prefix client ci
test -f server/.env || cp server/.env.example server/.env
```

Start each service in a separate terminal. The sample environment uses a local database named `handoff`. If MongoDB is already running on port 27017, skip the first command block.

```sh
mkdir -p "$HOME/handoff-data"
mongod --dbpath "$HOME/handoff-data" --bind_ip 127.0.0.1 --port 27017
```

```sh
npm --prefix server run dev
```

```sh
npm --prefix client run dev
```

Open [Handoff on port 5173](http://127.0.0.1:5173). For a populated walkthrough, run `npm --prefix server run seed:demo` while MongoDB is running. This adds four fictional incidents to the configured database. Repeating the command preserves edits to those incidents.

## Try a shift handoff

1. Select **Checkout latency after deploy** from the demo queue or create an incident with **New incident**. The detail view has a shareable URL. The board stays alongside it on desktop.
2. Read the next action and timeline. Enter what you tried and what the next engineer should do, then select **Save update**. Refresh to see the saved entry.
3. Open the same incident URL in a second tab. Save an update in the first tab, then submit a different one from the second. Review the current action alongside your draft before deciding whether to submit again.
4. Resolve the incident with a recovery note. Open the **Resolved** queue to find its history. Both queues can be searched by service or title and filtered by severity.

## Architecture

React renders the board, incident detail, and forms. Vite forwards relative requests under `/api` to Express on port 3001. Express validates inputs and uses Mongoose to read and write MongoDB. Each incident owns its timeline, so changing the next action and recording the corresponding event takes one document write.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Check that Express is responding |
| `GET /api/queue` | Read up to 20 summary rows, matching total, and the next cursor. Accepts status, severity, literal text search, and cursor |
| `GET /api/incidents` | Original open-incident list for existing clients |
| `POST /api/incidents` | Create an open incident with server-assigned status and timestamp |
| `GET /api/incidents/:id` | Read the full detail and timeline |
| `POST /api/incidents/:id/updates` | Append an update and replace the next action using the revision seen by the editor |
| `POST /api/incidents/:id/resolve` | Resolve an open incident and append its resolution note |

The board requests only the fields it renders. Pagination orders rows by creation time and ID so equal timestamps still have a stable order. A compound index supports status and newest-first traversal. Literal substring search can still scan the matching status group. Each page reports a live count, which may change as teammates update the queue.

A timeline update matches the incident ID, open status, and expected revision in one database operation. A successful update increments the revision. Older documents without this field begin at revision zero. A stale update receives HTTP 409 with the current detail. Resolution matches open status, allowing just one concurrent resolution to append a note.

## Verification and screenshots

```sh
npm --prefix client run build
npm --prefix server run test:workflow -- --screenshots
```

The workflow requires local Chrome, `mongod`, and free ports 27019, 3001 and 5173. Stop the development servers first. Set `CHROME_BIN` if Chrome is installed outside `/opt/google/chrome/chrome`. The script runs isolated API tests, starts its own services and cleans up afterwards. The screenshot option captures the desktop board and mobile detail into `docs/screenshots/` using fictional data in the disposable database. After capture, view the [desktop board](docs/screenshots/board.png) and [mobile detail](docs/screenshots/mobile-detail.png).

Jacob ran the redesigned workflow locally. All five API tests passed. Chrome verified incident creation, persistence across an Express restart, timeline updates, resolution, and draft retention in both two-tab conflict scenarios.

For the same 20 sample incidents, the full documents took 7,193 bytes of JSON and the queue page took 4,068 bytes, a 43% reduction in this sample. MongoDB’s winning plan for the open-queue sort used the compound index on status, creation time and ID.

## Development with Code0

| Activity | Code0 contribution | Independent check and observed outcome |
| --- | --- | --- |
| Health-check scaffold | Built the React client, Vite proxy and Express health route. | Jacob ran the local build and checked both endpoints. Each returned HTTP 200 and Chrome rendered the API status. |
| Creation and persistence | Added the incident model, validation, create/list routes, board and form. | Jacob ran the isolated database test and browser workflow. The incident created through the form kept its ID after Express restarted. |
| Timeline and resolution | Added dated updates, next actions, resolution notes and open-status write guards. | Jacob ran the local workflow. The valid update and resolution note each appeared once after refresh. The resolved incident left the open board. |
| Stale drafts in two tabs | Reviewed the write race, implemented revision checks and added API and two-tab browser coverage. | Jacob's pre-redesign run passed four API tests. Chrome preserved the losing draft. Resubmission required a click, and resolution in the other tab left the draft copyable with submissions disabled. |

Codex subsequently redesigned the workspace and added the paginated queue API, demo seed and screenshot capture. The local verification results above describe the Code0 milestones before that redesign.

## Limitations

Handoff models a single team with typed owner names. It runs locally and has no authentication. An open tab reads other editors’ changes on reload or a write conflict. Drafts stay in the page while a conflict is handled and do not survive navigation. The complete timeline is embedded in one MongoDB document, which suits short incident histories.

The initial server audit flagged MongoDB Node.js driver 6.20.0 through Mongoose 8.24.15. After a dependency upgrade, run `npm --prefix server audit` and `npm --prefix server run test:workflow` to verify the installed versions and application behavior.

## Publish a shift handoff

Select **Prepare handoff** on the board. Review the open incidents, enter the outgoing and incoming engineer names and a shift note, then select **Publish handoff**. Share the resulting URL. **Handoff history** lists the 30 most recent briefs and their acknowledgment status.

The brief stores each open incident’s title, owner, service, severity, last update, next action, revision and status as read at publication. Its incident list stays fixed, including when the queue was empty. Open the brief or select **Check for changes** to compare those entries with the live incidents. If an incident was resolved, the comparison shows its recovery note even when its revision stayed the same.

The incoming engineer reviews the changes, confirms their name and selects **Acknowledge handoff**. MongoDB records the first acknowledgment time. Repeating the request returns the same receipt. Names are self-reported in this single-team prototype. Publish retries use the same draft ID so a retry preserves the original snapshot.

The handoff API is mounted at `/api/handoffs`. It supports queue preview, publication, recent history, detail with live comparisons, and acknowledgment. The local workflow includes the publish, compare and acknowledge path.
