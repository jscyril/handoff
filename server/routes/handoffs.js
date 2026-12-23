import express from 'express'
import { Incident } from '../models/incident.js'
import { ShiftBrief } from '../models/shiftBrief.js'
import { readText } from '../validation.js'

const router = express.Router()
export { router as handoffRoutes }

function readIncidents(filter) {
  return Incident.find(filter, {
    title: 1, owner: 1, service: 1, severity: 1, status: 1, revision: 1, nextAction: 1,
    timeline: { $slice: -1 }
  }).sort({ createdAt: -1, _id: -1 }).lean()
}

function snapshotIncident(incident) {
  const { _id, title, owner, service, severity, nextAction, status, revision = 0 } = incident
  const entry = incident.timeline?.at(-1)
  return {
    incidentId: _id, title, owner, service, severity, nextAction, status, revision,
    lastUpdate: entry?.note ?? entry?.tried ?? ''
  }
}

function compareIncident(published, live) {
  const current = live ? snapshotIncident(live) : null
  const changed = !current || ['revision', 'status', 'owner'].some(key => published[key] !== current[key])
  return { published, current, changed }
}

router.get('/', async (_req, res) => {
  res.json(await ShiftBrief.find({}, { incidents: 0, note: 0 }).sort({ publishedAt: -1, _id: -1 }).limit(30).lean())
})

router.post('/', async (req, res) => {
  const { values, error } = readText(req.body, ['sender', 'recipient', 'note'])
  if (error) return res.status(400).json({ error })
  const publicationId = req.body.publicationId
  if (typeof publicationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(publicationId)) {
    return res.status(400).json({ error: 'A valid publication ID is required.' })
  }
  const incidents = await readIncidents({ status: 'open' })
  // The draft owns its ID, so retrying a publication never replaces its snapshot.
  const result = await ShiftBrief.updateOne({ _id: publicationId }, { $setOnInsert: {
    ...values, publishedAt: new Date(),
    incidents: incidents.map(snapshotIncident)
  } }, { upsert: true })
  res.status(result.upsertedCount ? 201 : 200).json({ _id: publicationId })
})

router.get('/preview', async (_req, res) => {
  const incidents = await readIncidents({ status: 'open' })
  res.json(incidents.map(snapshotIncident))
})

router.get('/:briefId', async (req, res) => {
  const brief = await ShiftBrief.findById(req.params.briefId).lean()
  if (!brief) return res.status(404).json({ error: 'Handoff not found.' })
  const ids = brief.incidents.map(row => row.incidentId)
  const live = await readIncidents({ _id: { $in: ids } })
  const byId = new Map(live.map(row => [String(row._id), row]))
  res.json({ ...brief, incidents: brief.incidents.map(row => compareIncident(row, byId.get(String(row.incidentId)))) })
})

router.post('/:briefId/acknowledge', async (req, res) => {
  const { values, error } = readText(req.body, ['name'])
  if (error) return res.status(400).json({ error })
  const brief = await ShiftBrief.findById(req.params.briefId).lean()
  if (!brief) return res.status(404).json({ error: 'Handoff not found.' })
  if (brief.recipient.toLowerCase() !== values.name.toLowerCase()) {
    return res.status(400).json({ error: 'Use the recipient name shown on this brief.' })
  }
  const receipt = ({ acknowledgedBy, acknowledgedAt }) => ({ acknowledgedBy, acknowledgedAt })
  if (brief.acknowledgedAt) return res.json(receipt(brief))

  // Transfer before recording the receipt: if this fails, acknowledging again safely repeats it.
  await Incident.updateMany(
    { _id: { $in: brief.incidents.map(row => row.incidentId) }, status: 'open', owner: brief.sender },
    { $set: { owner: brief.recipient } }
  ).collation({ locale: 'en', strength: 2 })
  const saved = await ShiftBrief.findOneAndUpdate({ _id: brief._id, acknowledgedAt: null },
    { $set: { acknowledgedBy: brief.recipient, acknowledgedAt: new Date() } }, { returnDocument: 'after' }).lean()
  // A null result means a simultaneous request recorded the receipt first.
  res.json(receipt(saved ?? await ShiftBrief.findById(brief._id).lean()))
})
