import React, { useEffect, useRef, useState } from 'react'

export default function IncidentDetail({ id, onBack, onChange }) {
  const backLink = useRef(null)
  const url = '/api/incidents/' + encodeURIComponent(id)
  const [incident, setIncident] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(null)
  const [preserveUpdateDraft, setPreserveUpdateDraft] = useState(false)
  const [staleUpdate, setStaleUpdate] = useState(false)

  useEffect(() => {
    backLink.current?.focus()
    const controller = new AbortController()
    async function load() {
      try {
        if (!/^[a-f0-9]{24}$/i.test(id)) throw new Error('Invalid incident ID.')
        const response = await fetch(url, { signal: controller.signal })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Could not load incident.')
        setIncident(data)
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message)
      }
    }
    load()
    return () => controller.abort()
  }, [id, url])

  async function save(event, endpoint, failureMessage) {
    event.preventDefault()
    if (saving || incident.status !== 'open') return
    const form = event.currentTarget
    const draft = Object.fromEntries(new FormData(form))
    const isUpdate = endpoint === '/updates'
    if (isUpdate) draft.revision = incident.revision
    setSaving(endpoint)
    setError('')
    setStaleUpdate(false)
    try {
      const response = await fetch(url + endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft)
      })
      const data = await response.json()
      if (isUpdate && response.status === 409 && data.incident) {
        if (data.reason === 'already_resolved') {
          setPreserveUpdateDraft(true)
          setIncident(data.incident)
          onChange()
          setError('This incident is already resolved. You can copy your draft below.')
          return
        }
        if (data.reason === 'stale_revision') {
          setStaleUpdate(true)
          setIncident(data.incident)
          onChange()
          setError(data.error || 'Review the saved next action before submitting again.')
          return
        }
      }
      if (!response.ok) throw new Error(data.error || failureMessage)
      setIncident(data)
      form.reset()
      onChange()
    } catch (err) {
      setError(err.message)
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
      {(open || preserveUpdateDraft) &&
        <form onSubmit={event => save(event, '/updates', 'Could not save update.')}>
          <h2>{open ? 'Add an update' : 'Your update draft'}</h2>
          {staleUpdate && <p><strong>Saved next action</strong> {incident.nextAction}</p>}
          <fieldset disabled={Boolean(saving)}>
            <label>What did you try?<textarea name="tried" required readOnly={!open} /></label>
            <label>What should happen next?<textarea name="nextAction" required readOnly={!open} /></label>
            <button type="submit" disabled={!open}>{saving === '/updates' ? 'Saving…' : 'Save update'}</button>
          </fieldset>
        </form>}
      {open &&
        <form onSubmit={event => save(event, '/resolve', 'Could not resolve incident.')}>
          <h2>Resolve incident</h2>
          <fieldset disabled={Boolean(saving)}>
            <label>Resolution note<textarea name="note" required /></label>
            <button className="quiet" type="submit">{saving === '/resolve' ? 'Resolving…' : 'Resolve incident'}</button>
          </fieldset>
        </form>}
    </>}
  </main>
}
