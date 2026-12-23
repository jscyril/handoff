import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import mongoose from 'mongoose'
import { app } from '../app.js'
import { Incident } from '../models/incident.js'

test('create, reject invalid input, and list persisted incidents newest first', async t => {
  const dbName = 'handoff_test_' + randomUUID().replaceAll('-', '')
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', {
    dbName, serverSelectionTimeoutMS: 5000
  })
  t.after(async () => {
    try {
      assert.equal(mongoose.connection.name, dbName)
      await mongoose.connection.dropDatabase()
    } finally {
      await mongoose.disconnect()
    }
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port + '/api/incidents'
  const post = (body, target = url) => fetch(target, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  const draft = { title: ' Checkout latency ', service: 'Checkout', severity: 'High', owner: 'Maya', nextAction: 'Check latency' }
  for (const key of Object.keys(draft)) {
    const invalid = await post({ ...draft, [key]: '   ' })
    assert.equal(invalid.status, 400)
    assert.match((await invalid.json()).error, new RegExp(key))
  }
  assert.equal((await post({ ...draft, severity: 'Other' })).status, 400)
  const tooLong = await post({ ...draft, title: 'x'.repeat(201) })
  assert.equal(tooLong.status, 400)
  assert.match((await tooLong.json()).error, /title must be at most 200/)
  const oversized = await post({ ...draft, title: 'x'.repeat(120_000) })
  assert.equal(oversized.status, 413)
  assert.match((await oversized.json()).error, /too large/)
  const unknownRoute = await fetch(url.replace('/incidents', '/unknown'))
  assert.equal(unknownRoute.status, 404)
  assert.match((await unknownRoute.json()).error, /not found/)
  assert.equal(await Incident.countDocuments(), 0)
  const result = await post({ ...draft, status: 'resolved', createdAt: '2000-01-01' })
  assert.equal(result.status, 201)
  const saved = await result.json()
  assert.equal(saved.status, 'open')
  assert.equal(saved.title, 'Checkout latency')
  assert.ok(Math.abs(Date.now() - Date.parse(saved.createdAt)) < 60000)
  assert.equal((await Incident.findById(saved._id)).owner, draft.owner)
  const second = await post({ ...draft, title: 'Second' })
  assert.equal(second.status, 201)
  const openIncident = await second.json()
  const list = await fetch(url)
  assert.equal(list.status, 200)
  assert.deepEqual(await list.json(), [openIncident, saved])

  await t.test('legacy detail and atomic timeline updates', async () => {
    await Incident.collection.updateOne({ _id: new mongoose.Types.ObjectId(saved._id) }, {
      $unset: { timeline: '', revision: '' }
    })
    const detail = url + '/' + saved._id
    const updates = detail + '/updates'
    const before = await Incident.findById(saved._id).lean()
    const initial = await fetch(detail)
    assert.equal(initial.status, 200)
    const legacy = await initial.json()
    assert.deepEqual(legacy.timeline, [])
    assert.equal(legacy.revision, 0)
    const valid = { tried: ' Checked traces ', nextAction: ' Review checkout logs ', revision: legacy.revision }
    for (const revision of [undefined, null, '0', -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      const rejected = await post({ ...valid, revision }, updates)
      assert.equal(rejected.status, 400)
      assert.match((await rejected.json()).error, /revision/i)
    }
    for (const field of ['tried', 'nextAction']) {
      for (const value of ['  ', null, 10]) {
        const rejected = await post({ ...valid, [field]: value }, updates)
        assert.equal(rejected.status, 400)
        assert.match((await rejected.json()).error, new RegExp(field))
      }
    }
    assert.deepEqual(await Incident.findById(saved._id).lean(), before)
    for (const [id, status] of [['invalid', 400], [new mongoose.Types.ObjectId(), 404]]) {
      assert.equal((await fetch(url + '/' + id)).status, status)
      assert.equal((await post(valid, url + '/' + id + '/updates')).status, status)
    }
    const start = Date.now()
    const accepted = await post({ ...valid, createdAt: '2000-01-01' }, updates)
    assert.equal(accepted.status, 200)
    const updated = await accepted.json()
    assert.equal(updated.revision, 1)
    assert.equal(updated.nextAction, valid.nextAction.trim())
    assert.equal(updated.timeline.length, 1)
    const [entry] = updated.timeline
    assert.equal(entry.tried, valid.tried.trim())
    assert.equal(entry.nextAction, updated.nextAction)
    assert.ok(Date.parse(entry.createdAt) >= start && Date.parse(entry.createdAt) <= Date.now())
    assert.deepEqual(await (await fetch(detail)).json(), updated)
    const board = await (await fetch(url)).json()
    assert.equal(board.find(i => i._id === saved._id).nextAction, updated.nextAction)
  })

  await t.test('one concurrent update wins and a stale draft can be submitted against the new revision', async () => {
    const id = new mongoose.Types.ObjectId(openIncident._id)
    const updates = url + '/' + id + '/updates'
    const stored = () => Incident.collection.findOne({ _id: id })
    const drafts = [
      { tried: 'Checked traces', nextAction: 'Review logs', revision: 0 },
      { tried: 'Checked logs', nextAction: 'Review metrics', revision: 0 }
    ]
    const responses = await Promise.all(drafts.map(draft => post(draft, updates)))
    const statuses = responses.map(response => response.status)
    assert.deepEqual([...statuses].sort(), [200, 409])
    const winner = statuses.indexOf(200)
    const loser = 1 - winner
    const accepted = await responses[winner].json()
    const conflict = await responses[loser].json()
    assert.equal(conflict.reason, 'stale_revision')
    assert.deepEqual(conflict.incident, accepted)
    const after = await stored()
    assert.equal(after.revision, 1)
    assert.equal(after.nextAction, drafts[winner].nextAction)
    assert.equal(after.timeline.length, 1)
    assert.equal(after.timeline[0].tried, drafts[winner].tried)
    assert.equal(after.timeline[0].nextAction, drafts[winner].nextAction)

    const retried = await post({ ...drafts[loser], revision: conflict.incident.revision }, updates)
    assert.equal(retried.status, 200)
    const saved = await stored()
    assert.equal(saved.revision, 2)
    assert.equal(saved.nextAction, drafts[loser].nextAction)
    assert.deepEqual(saved.timeline.map(entry => entry.tried), [drafts[winner].tried, drafts[loser].tried])
  })

  await t.test('resolve exactly once and reject stale timeline updates', async () => {
    const id = new mongoose.Types.ObjectId(saved._id)
    const detail = url + '/' + id
    const resolve = detail + '/resolve'
    const stored = () => Incident.collection.findOne({ _id: id })
    const before = await stored()

    for (const note of ['   ', null, 10]) {
      const rejected = await post({ note }, resolve)
      assert.equal(rejected.status, 400)
      assert.match((await rejected.json()).error, /note/i)
    }
    assert.deepEqual(await stored(), before)
    const unknown = url + '/' + new mongoose.Types.ObjectId() + '/resolve'
    assert.equal((await post({ note: 'Restored service', revision: 0 }, unknown)).status, 404)

    assert.equal((await post({ note: 'Restored service' }, resolve)).status, 400)
    const staleResolve = await post({ note: 'Restored service', revision: before.revision - 1 }, resolve)
    assert.equal(staleResolve.status, 409)
    assert.equal((await staleResolve.json()).reason, 'stale_revision')
    assert.deepEqual(await stored(), before)

    const notes = [' Restored service ', ' Rolled back the deploy ']
    const start = Date.now()
    const responses = await Promise.all(notes.map(note =>
      post({ note, revision: before.revision, createdAt: '2000-01-01' }, resolve)
    ))
    const statuses = responses.map(response => response.status)
    assert.deepEqual([...statuses].sort(), [200, 409])
    const winner = statuses.indexOf(200)
    const resolved = await responses[winner].json()
    const resolutionConflict = await responses[1 - winner].json()
    assert.equal(resolutionConflict.reason, 'already_resolved')
    assert.deepEqual(resolutionConflict.incident, resolved)
    const after = await stored()
    assert.equal(after.status, 'resolved')
    assert.equal(after.nextAction, before.nextAction)
    assert.equal(after.timeline.length, before.timeline.length + 1)
    assert.deepEqual(after.timeline.slice(0, -1), before.timeline)
    const [entry] = after.timeline.slice(-1)
    assert.equal(entry.note, notes[winner].trim())
    assert.ok(entry.createdAt instanceof Date)
    assert.ok(entry.createdAt.getTime() >= start && entry.createdAt.getTime() <= Date.now())
    assert.equal(resolved.status, 'resolved')
    assert.equal(resolved.timeline.at(-1).note, entry.note)
    const refreshed = await fetch(detail)
    assert.equal(refreshed.status, 200)
    assert.deepEqual(await refreshed.json(), resolved)

    const stale = await post({
      tried: 'Checked the dashboard', nextAction: 'Check again', revision: before.revision
    }, detail + '/updates')
    assert.equal(stale.status, 409)
    const updateConflict = await stale.json()
    assert.equal(updateConflict.reason, 'already_resolved')
    assert.deepEqual(updateConflict.incident, resolved)
    assert.deepEqual(await stored(), after)
    const board = await fetch(url)
    assert.equal(board.status, 200)
    assert.deepEqual((await board.json()).map(incident => incident._id), [openIncident._id])
  })
  await t.test('queue filters, compact summaries and stable cursor pages', async () => {
    const queue = url.replace('/incidents', '/queue')
    const read = async params => {
      const response = await fetch(queue + '?' + new URLSearchParams(params))
      assert.equal(response.status, 200)
      return response.json()
    }
    const archive = await read({ status: 'resolved' })
    assert.deepEqual(archive.items.map(row => row._id), [saved._id])
    const createdAt = new Date()
    await Incident.insertMany(Array.from({ length: 22 }, (_, index) => ({
      ...draft, title: 'Queue sample ' + index, service: 'worker.v1', createdAt,
      timeline: [{ tried: 'Restarted the worker', nextAction: 'Watch retries', createdAt }]
    })))
    const filter = { severity: 'High', q: 'WORKER.V1' }
    const first = await read(filter)
    assert.equal(first.total, 22)
    assert.equal(first.items.length, 20)
    assert.equal(first.items.some(row => 'timeline' in row), false)
    const second = await read({ ...filter, cursor: first.nextCursor })
    assert.equal(second.items.length, 2)
    assert.equal(second.nextCursor, null)
    const ids = [...first.items, ...second.items].map(row => row._id)
    assert.equal(new Set(ids).size, 22)
    assert.deepEqual(ids, [...ids].sort().reverse())
    assert.equal((await read({ q: 'worker.*' })).total, 0)
    assert.equal((await fetch(queue + '?cursor=invalid')).status, 400)
    const fullRows = await Incident.find({ _id: { $in: first.items.map(i => i._id) } }).lean()
    const bytes = value => Buffer.byteLength(JSON.stringify(value))
    console.log('Queue sample (20 rows):', bytes(fullRows), 'full-document bytes,', bytes(first), 'page bytes')
    const plan = await Incident.find({ status: 'open' }).sort({ createdAt: -1, _id: -1 })
      .limit(21).explain('executionStats')
    console.log('Queue winning plan:', JSON.stringify(plan.queryPlanner.winningPlan))
  })
  await t.test('acknowledging moves only the sender’s open incidents to the recipient, once', async () => {
    const handoffs = url.replace('/incidents', '/handoffs')
    const create = async owner => (await (await post({ ...draft, owner })).json())._id
    const [mine, resolved, other] = [await create('Priya'), await create('Priya'), await create('Noor')]
    const publicationId = randomUUID()
    const detail = handoffs + '/' + publicationId
    assert.equal((await post({ sender: 'priya', recipient: 'Sam', note: 'All yours.', publicationId }, handoffs)).status, 201)
    const later = await create('Priya')
    assert.equal((await post({ note: 'Recovered', revision: 0 }, url + '/' + resolved + '/resolve')).status, 200)
    const owners = async () => Promise.all([mine, resolved, other, later].map(async id => (await Incident.findById(id)).owner))
    assert.equal((await post({ name: 'Noor' }, detail + '/acknowledge')).status, 400)
    assert.deepEqual(await owners(), ['Priya', 'Priya', 'Noor', 'Priya'])
    assert.equal((await post({ name: 'sam' }, detail + '/acknowledge')).status, 200)
    assert.deepEqual(await owners(), ['Sam', 'Priya', 'Noor', 'Priya'])
    const row = (await (await fetch(detail)).json()).incidents.find(i => i.published.incidentId === mine)
    assert.equal(row.changed, true)
    assert.equal(row.published.owner, 'Priya')
    assert.equal(row.current.owner, 'Sam')
    // A repeated acknowledgment must not take back an incident that has since moved on.
    await Incident.updateOne({ _id: mine }, { owner: 'Priya' })
    assert.equal((await post({ name: 'Sam' }, detail + '/acknowledge')).status, 200)
    assert.equal((await Incident.findById(mine)).owner, 'Priya')
  })
  await t.test('published handoffs preserve the shift snapshot and acknowledge once', async () => {
    const handoffs = url.replace('/incidents', '/handoffs')
    const publishedIncident = await (await post(draft)).json()
    const body = { sender: 'Maya', recipient: 'Jacob', note: 'Check checkout first.', publicationId: randomUUID() }
    assert.equal((await post({ ...body, note: ' ' }, handoffs)).status, 400)
    assert.equal((await post(body, handoffs)).status, 201)
    const detail = handoffs + '/' + body.publicationId
    const read = async () => (await fetch(detail)).json()
    const row = brief => brief.incidents.find(i => i.published.incidentId === publishedIncident._id)
    const original = row(await read())
    assert.equal(original.changed, false)
    assert.equal(original.published.nextAction, publishedIncident.nextAction)
    assert.equal((await post({ tried: 'Checked metrics', nextAction: 'Repeat in ten minutes', revision: 0 },
      url + '/' + publishedIncident._id + '/updates')).status, 200)
    assert.equal((await post(body, handoffs)).status, 200)
    const updated = row(await read())
    assert.deepEqual(updated.published, original.published)
    assert.equal(updated.changed, true)
    assert.equal(updated.current.lastUpdate, 'Checked metrics')
    assert.equal(updated.current.nextAction, 'Repeat in ten minutes')
    // Publish after the update, then resolve without changing the revision.
    const secondBody = { ...body, publicationId: randomUUID() }
    assert.equal((await post(secondBody, handoffs)).status, 201)
    assert.equal((await post({ note: 'Recovered', revision: 1 }, url + '/' + publishedIncident._id + '/resolve')).status, 200)
    const resolved = row(await (await fetch(handoffs + '/' + secondBody.publicationId)).json())
    assert.equal(resolved.published.revision, resolved.current.revision)
    assert.equal(resolved.changed, true)
    assert.equal(resolved.current.lastUpdate, 'Recovered')
    assert.equal((await post({ name: 'Someone else' }, detail + '/acknowledge')).status, 400)
    const replies = await Promise.all([1, 2].map(() => post({ name: 'Jacob' }, detail + '/acknowledge')))
    const receipts = await Promise.all(replies.map(async reply => {
      assert.equal(reply.status, 200)
      return reply.json()
    }))
    assert.ok(Date.parse(receipts[0].acknowledgedAt))
    assert.equal(receipts[0].acknowledgedAt, receipts[1].acknowledgedAt)
    const after = await read()
    assert.equal(after.acknowledgedBy, 'Jacob')
    assert.deepEqual(row(after).published, original.published)
    const history = await (await fetch(handoffs)).json()
    assert.equal(history.find(i => i._id === body.publicationId).acknowledgedAt, after.acknowledgedAt)
  })
})
