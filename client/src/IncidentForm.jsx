import React, { useState } from 'react'

export default function IncidentForm({ onSave, onCancel }) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const draft = Object.fromEntries(new FormData(event.currentTarget))
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/incidents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft)
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Saving failed.')
      onSave(body)
    } catch (err) {
      setError(err.message || 'Could not save incident.')
      setSaving(false)
    }
  }

  return <form onSubmit={submit}>
    <h2>New incident</h2>
    <fieldset disabled={saving}>
      <label>Title<input name="title" required autoFocus /></label>
      <label>Affected service<input name="service" required /></label>
      <label>Severity<select name="severity" required defaultValue="">
        <option value="" disabled>Select severity</option>
        {['Low', 'Medium', 'High', 'Critical'].map(s => <option key={s}>{s}</option>)}
      </select></label>
      <label>Owner<input name="owner" required /></label>
      <label>Next action<textarea name="nextAction" required /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">{saving ? 'Saving…' : 'Save incident'}</button>
      <button type="button" onClick={onCancel} className="quiet">Cancel</button>
    </fieldset>
  </form>
}

