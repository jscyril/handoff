import express from 'express'
import mongoose from 'mongoose'
import { Incident, severities } from '../models/incident.js'
import { readText } from '../validation.js'

const router = express.Router()
export { router as incidentRoutes }

router.post('/incidents', async (request, response) => {
  const { values, error } = readText(request.body, ['title', 'service', 'severity', 'owner', 'nextAction'])
  if (error) return response.status(400).json({ error })
  if (!severities.includes(values.severity)) {
    return response.status(400).json({ error: 'severity must be one of ' + severities.join(', ') + '.' })
  }
  response.status(201).json(await Incident.create(values))
})

router.get('/incidents', async (_request, response) => {
  response.json(await Incident.find({ status: 'open' }).sort({ createdAt: -1, _id: -1 }).lean())
})

// The board reads summaries. Detail and existing list clients keep their original contracts.
router.get('/queue', async (request, response) => {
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

router.param('id', (request, response, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) {
    return response.status(400).json({ error: 'Invalid incident ID.' })
  }
  next()
})

function sendDetail(response, incident) {
  if (!incident) return response.status(404).json({ error: 'Incident not found.' })
  response.json(incident)
}

router.get('/incidents/:id', async (request, response) => {
  sendDetail(response, await Incident.findById(request.params.id))
})

// Matching the revision and open status inside the write stops a stale tab from overwriting newer work.
async function writeOpenIncident(request, response, update) {
  const { id } = request.params
  const revision = request.body?.revision
  if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) {
    return response.status(400).json({ error: 'revision must be a non-negative safe integer that can be incremented.' })
  }
  const filter = { _id: id, status: 'open', revision }
  // Documents created before revisions existed count as revision zero.
  if (revision === 0) filter.revision = { $in: [0, null] }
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

router.post('/incidents/:id/updates', async (request, response) => {
  const { values, error } = readText(request.body, ['tried', 'nextAction'])
  if (error) return response.status(400).json({ error })
  await writeOpenIncident(request, response, {
    $push: { timeline: { ...values, createdAt: new Date() } },
    $set: { nextAction: values.nextAction },
    $inc: { revision: 1 }
  })
})

router.post('/incidents/:id/resolve', async (request, response) => {
  const { values, error } = readText(request.body, ['note'])
  if (error) return response.status(400).json({ error })
  await writeOpenIncident(request, response, {
    $set: { status: 'resolved' },
    $push: { timeline: { note: values.note, createdAt: new Date() } }
  })
})
