import React, { useEffect, useRef, useState } from 'react'
import { post, request } from './api.js'

export default function IncidentDetail({ id, onBack, onChange }) {
  const backLink = useRef(null)
  const path = '/incidents/' + encodeURIComponent(id)
  const [incident, setIncident] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(null)
  // Each holds the endpoint whose draft lost a race: locked once resolved, stale while still open.
  const [lockedDraft, setLockedDraft] = useState(null)
  const [staleDraft, setStaleDraft] = useState(null)

  useEffect(() => {
    backLink.current?.focus()
    const controller = new AbortController()
    async function load() {
      try {
        if (!/^[a-f0-9]{24}$/i.test(id)) throw new Error('Invalid incident ID.')
        const data = await request(path, { signal: controller.signal })
        if (!controller.signal.aborted) setIncident(data)
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message)
      }
    }
    load()
    return () => controller.abort()
  }, [id, path])

  async function save(event, endpoint) {
    event.preventDefault()
    if (saving || incident.status !== 'open') return
    const form = event.currentTarget
    const draft = { ...Object.fromEntries(new FormData(form)), revision: incident.revision }
    setSaving(endpoint)
    setError('')
    setStaleDraft(null)
    try {
      setIncident(await post(path + endpoint, draft))
      form.reset()
      onChange()
    } catch (err) {
      const conflict = err.body?.incident
      if (conflict) {
        if (conflict.status === 'resolved') setLockedDraft(endpoint)
        else setStaleDraft(endpoint)
        setIncident(conflict)
        onChange()
      }
      setError(conflict?.status === 'resolved' ? 'This incident is already resolved. You can copy your draft below.' : err.message)
    } finally {
      setSaving(null)
    }
  }

  const entries = [...(incident?.timeline || [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const open = incident?.status === 'open'
  return <main className="detail">
    <a ref={backLink} className="back-link" href="/" onClick={onBack}>← Back to board</a>
    {!incident && !error && <p role="status">Loading incident…</p>}
    {error && <p role="alert">{error}</p>}
    {incident && <>
      <div className="detail-meta"><span className="mono">INC / {id.slice(-6).toUpperCase()}</span>
        <span id="incident-status" className={'status ' + incident.status}>{open ? 'Open' : 'Resolved'}</span></div>
      <h1>{incident.title}</h1>
      <dl><div><dt>Service</dt><dd>{incident.service}</dd></div><div><dt>Owner</dt><dd>{incident.owner}</dd></div>
        <div><dt>Severity</dt><dd className={'sev ' + incident.severity.toLowerCase()}>{incident.severity}</dd></div></dl>
      <div className="action"><strong>{open ? 'Next action' : 'Last next action'}</strong><p id="current-action">{incident.nextAction}</p></div>
      <h2>Incident timeline</h2>
      <div className="opened"><time dateTime={incident.createdAt}>{new Date(incident.createdAt).toLocaleString()}</time> · Incident opened</div>
      {entries.length ? <ol className="timeline">{entries.map(entry =>
        <li key={entry._id}><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
          {entry.note !== undefined ? <><p><strong>Resolution</strong></p><p>{entry.note}</p></> :
            <><p>{entry.tried}</p><p><strong>Next action</strong> {entry.nextAction}</p></>}
        </li>)}</ol> : null}
      {(open || lockedDraft === '/updates') &&
        <form onSubmit={event => save(event, '/updates')}>
          <h2>{open ? 'Add an update' : 'Your update draft'}</h2>
          {staleDraft === '/updates' && <p><strong>Saved next action</strong> {incident.nextAction}</p>}
          <fieldset disabled={Boolean(saving)}>
            <label>What did you try?<textarea name="tried" required maxLength={4000} readOnly={!open} /></label>
            <label>What should happen next?<textarea name="nextAction" required maxLength={2000} readOnly={!open} /></label>
            <button type="submit" disabled={!open}>{saving === '/updates' ? 'Saving…' : 'Save update'}</button>
          </fieldset>
        </form>}
      {(open || lockedDraft === '/resolve') &&
        <form onSubmit={event => save(event, '/resolve')}>
          <h2>{open ? 'Resolve incident' : 'Your resolution draft'}</h2>
          {staleDraft === '/resolve' && <p><strong>This incident changed.</strong> Saved next action: {incident.nextAction}</p>}
          <fieldset disabled={Boolean(saving)}>
            <label>Resolution note<textarea name="note" required maxLength={4000} readOnly={!open} /></label>
            <button className="quiet" type="submit" disabled={!open}>{saving === '/resolve' ? 'Resolving…' : 'Resolve incident'}</button>
          </fieldset>
        </form>}
    </>}
  </main>
}
