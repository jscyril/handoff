import express from 'express'
import { handoffRoutes } from './handoffs.js'
import mongoose from 'mongoose'

const fields = ['title', 'service', 'severity', 'owner', 'nextAction']
const severities = ['Low', 'Medium', 'High', 'Critical']
const requiredText = { type: String, required: true, trim: true }
const timelineUpdateText = {
  ...requiredText,
  required() { return this.note === undefined }
}
const schema = new mongoose.Schema({
  title: requiredText,
  service: requiredText,
  severity: { ...requiredText, enum: severities },
  owner: requiredText,
  nextAction: requiredText,
  timeline: [{
    tried: timelineUpdateText,
    nextAction: timelineUpdateText,
    note: {
      ...requiredText,
      required() { return this.note !== undefined || (this.tried === undefined && this.nextAction === undefined) }
    },
    createdAt: { type: Date, required: true }
  }],
  status: { type: String, default: 'open' },
  revision: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false })
schema.index({ status: 1, createdAt: -1, _id: -1 })
export const Incident = mongoose.model('Incident', schema)

export const app = express()
app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))
app.use(express.json())
app.use('/api/handoffs', handoffRoutes(Incident))

app.post('/api/incidents', async (request, response) => {
  const values = {}
  for (const field of fields) {
    const value = request.body?.[field]
    if (typeof value !== 'string' || !value.trim()) {
      return response.status(400).json({ error: field + ' must contain text.' })
    }
    values[field] = value.trim()
  }
  if (!severities.includes(values.severity)) {
    return response.status(400).json({ error: 'severity must be one of ' + severities.join(', ') + '.' })
  }
  response.status(201).json(await Incident.create(values))
})

app.get('/api/incidents', async (_request, response) => {
  response.json(await Incident.find({ status: 'open' }).sort({ createdAt: -1, _id: -1 }).lean())
})

// The board reads summaries. Detail and existing list clients keep their original contracts.
app.get('/api/queue', async (request, response) => {
  const { status = 'open', severity, q = '', cursor } = request.query
  if (!['open', 'resolved'].includes(status) || (severity !== undefined && !severities.includes(severity)) ||
      typeof q !== 'string' || q.length > 120) {
    return response.status(400).json({ error: 'Invalid queue filters.' })
  }
  const filter = { status }
  if (severity) filter.severity = severity
  if (q.trim()) {
    const literal = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.$or = ['title', 'service'].map(key => ({ [key]: { $regex: literal, $options: 'i' } }))
  }
  const page = { ...filter }
  if (cursor !== undefined) {
    const parts = typeof cursor === 'string' && /^(\d{1,15}):([a-f0-9]{24})$/.exec(cursor)
    if (!parts) return response.status(400).json({ error: 'Invalid page cursor.' })
    const date = new Date(Number(parts[1]))
    page.$and = [{ $or: [{ createdAt: { $lt: date } }, { createdAt: date, _id: { $lt: parts[2] } }] }]
  }
  const limit = 20
  const [rows, total] = await Promise.all([
    Incident.find(page).select('title service severity owner nextAction createdAt status')
      .sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean(),
    Incident.countDocuments(filter)
  ])
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  const nextCursor = rows.length > limit ? last.createdAt.getTime() + ':' + last._id : null
  response.json({ items, total, nextCursor })
})

app.param('id', (request, response, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) {
    return response.status(400).json({ error: 'Invalid incident ID.' })
  }
  next()
})

function sendDetail(response, incident) {
  if (!incident) return response.status(404).json({ error: 'Incident not found.' })
  response.json(incident)
}

app.get('/api/incidents/:id', async (request, response) => {
  sendDetail(response, await Incident.findById(request.params.id))
})

async function writeOpenIncident(id, update, response, revision) {
  const filter = { _id: id, status: 'open' }
  if (revision === 0) {
    filter.$or = [{ revision: 0 }, { revision: { $exists: false } }]
  } else if (revision !== undefined) {
    filter.revision = revision
  }
  const incident = await Incident.findOneAndUpdate(filter, update, {
    returnDocument: 'after', runValidators: true
  })
  if (incident) return sendDetail(response, incident)

  const current = await Incident.findById(id)
  if (!current) return sendDetail(response, current)
  if (current.status === 'resolved') {
    return response.status(409).json({
      reason: 'already_resolved', error: 'Incident is already resolved.', incident: current
    })
  }
  return response.status(409).json({
    reason: 'stale_revision',
    error: 'The incident changed. Review the saved next action before submitting your draft again.',
    incident: current
  })
}

app.post('/api/incidents/:id/updates', async (request, response) => {
  const revision = request.body?.revision
  if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) {
    return response.status(400).json({ error: 'revision must be a non-negative safe integer that can be incremented.' })
  }
  const entry = { createdAt: new Date() }
  for (const field of ['tried', 'nextAction']) {
    const value = request.body?.[field]
    if (typeof value !== 'string' || !value.trim()) {
      return response.status(400).json({ error: field + ' must contain text.' })
    }
    entry[field] = value.trim()
  }
  await writeOpenIncident(request.params.id, {
    $push: { timeline: entry }, $set: { nextAction: entry.nextAction }, $inc: { revision: 1 }
  }, response, revision)
})

app.post('/api/incidents/:id/resolve', async (request, response) => {
  const note = request.body?.note
  if (typeof note !== 'string' || !note.trim()) {
    return response.status(400).json({ error: 'note must contain text.' })
  }
  await writeOpenIncident(request.params.id, {
    $set: { status: 'resolved' },
    $push: { timeline: { note: note.trim(), createdAt: new Date() } }
  }, response)
})

app.use((error, _request, response, _next) => {
  const status = error.status || 500
  response.status(status).json({ error: status === 400 ? 'Invalid JSON body.' : 'Incident request failed.' })
})
