import express from 'express'
import mongoose from 'mongoose'

const snapshot = new mongoose.Schema({
  incidentId: mongoose.Types.ObjectId,
  title: String,
  owner: String,
  service: String,
  severity: String,
  nextAction: String,
  lastUpdate: String,
  revision: Number,
  status: String
}, { _id: false })

const briefSchema = new mongoose.Schema({
  _id: String,
  sender: String,
  recipient: String,
  note: String,
  publishedAt: Date,
  incidents: [snapshot],
  acknowledgedBy: String,
  acknowledgedAt: Date
}, { versionKey: false })
briefSchema.index({ publishedAt: -1, _id: -1 })
const Brief = mongoose.model('ShiftBrief', briefSchema)

function requiredText(value, limit) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit
}

function readIncidents(Incident, filter) {
  return Incident.find(filter, {
    title: 1, owner: 1, service: 1, severity: 1, status: 1, revision: 1, nextAction: 1,
    timeline: { $slice: -1 }
  }).sort({ createdAt: -1, _id: -1 }).lean()
}

export function snapshotIncident(incident) {
  const { _id, title, owner, service, severity, nextAction, status, revision = 0 } = incident
  const entry = incident.timeline?.at(-1)
  return {
    incidentId: _id, title, owner, service, severity, nextAction, status, revision,
    lastUpdate: entry?.note ?? entry?.tried ?? ''
  }
}

export function compareIncident(published, live) {
  const current = live ? snapshotIncident(live) : null
  const changed = !current || published.revision !== current.revision || published.status !== current.status
  return { published, current, changed }
}

export function handoffRoutes(Incident) {
  const router = express.Router()

  router.get('/', async (_req, res) => {
    res.json(await Brief.find({}, { incidents: 0, note: 0 }).sort({ publishedAt: -1, _id: -1 }).limit(30).lean())
  })

  router.post('/', async (req, res) => {
    const { sender, recipient, note, publicationId } = req.body ?? {}
    if (!requiredText(sender, 100) || !requiredText(recipient, 100) || !requiredText(note, 4000)) {
      return res.status(400).json({ error: 'Enter both names (up to 100 characters) and a shift note (up to 4,000 characters).' })
    }
    if (typeof publicationId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(publicationId)) {
      return res.status(400).json({ error: 'A valid publication ID is required.' })
    }
    const incidents = await readIncidents(Incident, { status: 'open' })
    // The draft owns its ID, so retrying a publication never replaces its snapshot.
    const result = await Brief.updateOne({ _id: publicationId }, { $setOnInsert: {
      sender: sender.trim(), recipient: recipient.trim(), note: note.trim(), publishedAt: new Date(),
      incidents: incidents.map(snapshotIncident)
    } }, { upsert: true })
    res.status(result.upsertedCount ? 201 : 200).json({ _id: publicationId })
  })

  router.get('/preview', async (_req, res) => {
    const incidents = await readIncidents(Incident, { status: 'open' })
    res.json(incidents.map(snapshotIncident))
  })

  router.get('/:briefId', async (req, res) => {
    const brief = await Brief.findById(req.params.briefId).lean()
    if (!brief) return res.status(404).json({ error: 'Handoff not found.' })
    const ids = brief.incidents.map(row => row.incidentId)
    const live = await readIncidents(Incident, { _id: { $in: ids } })
    const byId = new Map(live.map(row => [String(row._id), row]))
    res.json({ ...brief, incidents: brief.incidents.map(row => compareIncident(row, byId.get(String(row.incidentId)))) })
  })

  router.post('/:briefId/acknowledge', async (req, res) => {
    const name = req.body?.name
    if (!requiredText(name, 100)) return res.status(400).json({ error: 'Enter the incoming engineer’s name.' })
    const filter = { _id: req.params.briefId, recipient: name.trim() }
    const receipt = await Brief.findOneAndUpdate({ ...filter, acknowledgedAt: null },
      { $set: { acknowledgedBy: filter.recipient, acknowledgedAt: new Date() } },
      { returnDocument: 'after', projection: { acknowledgedBy: 1, acknowledgedAt: 1 } }).lean()
    if (receipt) return res.json(receipt)
    const existing = await Brief.findById(filter._id).select('recipient acknowledgedBy acknowledgedAt').lean()
    if (!existing) return res.status(404).json({ error: 'Handoff not found.' })
    if (existing.recipient !== filter.recipient) return res.status(400).json({ error: 'Use the recipient name shown on this brief.' })
    res.json({ acknowledgedBy: existing.acknowledgedBy, acknowledgedAt: existing.acknowledgedAt })
  })
  return router
}
