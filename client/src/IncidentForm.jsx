import React, { useState } from 'react'
import { post } from './api.js'

export default function IncidentForm({ onSave, onCancel }) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const draft = Object.fromEntries(new FormData(event.currentTarget))
    setSaving(true)
    setError('')
    try {
      onSave(await post('/incidents', draft))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return <form onSubmit={submit}>
    <h2>New incident</h2>
    <fieldset disabled={saving}>
      <label>Title<input name="title" required maxLength={200} autoFocus /></label>
      <label>Affected service<input name="service" required maxLength={100} /></label>
      <label>Severity<select name="severity" required defaultValue="">
        <option value="" disabled>Select severity</option>
        {['Low', 'Medium', 'High', 'Critical'].map(s => <option key={s}>{s}</option>)}
      </select></label>
      <label>Owner<input name="owner" required maxLength={100} /></label>
      <label>Next action<textarea name="nextAction" required maxLength={2000} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">{saving ? 'Saving…' : 'Save incident'}</button>
      <button type="button" onClick={onCancel} className="quiet">Cancel</button>
    </fieldset>
  </form>
}

