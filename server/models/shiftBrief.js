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
export const ShiftBrief = mongoose.model('ShiftBrief', briefSchema)
