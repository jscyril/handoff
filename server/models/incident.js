import mongoose from 'mongoose'

export const severities = ['Low', 'Medium', 'High', 'Critical']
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
