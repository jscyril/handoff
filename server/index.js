import mongoose from 'mongoose'
import { app } from './incidents.js'

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in server/.env.')
try {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
} catch {
  throw new Error('MongoDB connection failed. Check MONGODB_URI and database availability.')
}
app.listen(3001, '127.0.0.1', (error) => {
  if (error) throw error
  console.log('Handoff API listening on http://127.0.0.1:3001')
})
