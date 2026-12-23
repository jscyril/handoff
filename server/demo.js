import mongoose from 'mongoose'
import { Incident } from './models/incident.js'

// Stable IDs make seeding repeatable and preserve edits made during a walkthrough.
const examples = [
  ['Checkout latency after deploy', 'Checkout API', 'High', 'Maya', 'Compare p95 latency with the pre-deploy baseline.'],
  ['Delivery receipts arriving late', 'Notifications', 'Medium', 'Jules', 'Check the age of the oldest queued receipt.'],
  ['Image cache warming slowly', 'Media worker', 'Low', 'Ari', 'Recheck the hit rate after the next batch.'],
  ['Payment retries climbing', 'Payments', 'Critical', 'Noor', 'Confirm the provider is accepting the retried payments.']
]

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in server/.env.')
try {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
  for (const [index, values] of examples.entries()) {
    const [title, service, severity, owner, nextAction] = values
    const createdAt = new Date(Date.now() - (index + 1) * 36 * 60_000)
    const _id = '68a00000000000000000000' + index
    const timeline = index === 0 ? [{
      tried: 'Rolled back the checkout deployment. Error rate returned to baseline.',
      nextAction, createdAt: new Date(+createdAt + 12 * 60_000)
    }] : []
    await Incident.updateOne({ _id }, { $setOnInsert: {
      title, service, severity, owner, nextAction, createdAt, timeline, status: 'open', revision: timeline.length
    } }, { upsert: true })
  }
  console.log('Demo incidents are ready.')
} finally {
  await mongoose.disconnect()
}
