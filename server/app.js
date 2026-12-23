import express from 'express'
import { handoffRoutes } from './routes/handoffs.js'
import { incidentRoutes } from './routes/incidents.js'

export const app = express()
app.get('/api/health', (_request, response) => response.json({ status: 'ok' }))
app.use(express.json())
app.use('/api/handoffs', handoffRoutes)
app.use('/api', incidentRoutes)
app.use('/api', (_request, response) => response.status(404).json({ error: 'API route not found.' }))

const clientErrors = { 400: 'Invalid JSON body.', 413: 'Request body is too large.' }
app.use((error, request, response, _next) => {
  const status = error.status || 500
  if (status >= 500) console.error(request.method, request.originalUrl, error)
  response.status(status).json({ error: clientErrors[status] || 'Request failed.' })
})
