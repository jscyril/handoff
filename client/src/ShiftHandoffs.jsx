import React, { useEffect, useState } from 'react'

const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const link = id => '?handoff=' + encodeURIComponent(id)

async function request(path, options) {
  const res = await fetch('/api/handoffs' + path, options)
  const body = await res.json()
  if (!res.ok) throw new Error(body.error || 'Could not load the handoff.')
  return body
}

function post(path, body) {
  return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

function IncidentSnapshot({ published, current, changed }) {
  return <article className="snapshot">
    <div className="row-meta"><span className={'sev ' + published.severity.toLowerCase()}>{published.severity}</span>
      <span>{published.service} · {published.owner}</span></div>
    <h3><a href={'?incident=' + published.incidentId}>{published.title}</a></h3>
    {published.lastUpdate && <p><strong>Last update at handoff</strong>{published.lastUpdate}</p>}
    <p><strong>Next action at handoff</strong>{published.nextAction}</p>
    {changed && <div className="change">
      <strong>Changed since handoff</strong>
      {current ? <><p>{current.status === 'resolved' ? 'Resolved' : 'Open'} · {current.lastUpdate}</p>
        {current.status === 'open' && <p>Current next action: {current.nextAction}</p>}</>
        : <p>The incident is no longer available.</p>}
    </div>}
  </article>
}

function PublishForm({ incidents }) {
  const [publicationId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function publish(event) {
    event.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      const brief = await post('', { ...fields, publicationId })
      location.assign(link(brief._id))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return <>
    <h1>Prepare handoff</h1>
    <form onSubmit={publish}><fieldset disabled={busy}>
      <label>Outgoing engineer<input name="sender" required maxLength={100}/></label>
      <label>Incoming engineer<input name="recipient" required maxLength={100}/></label>
      <label>Shift note<textarea name="note" required maxLength={4000} placeholder="What should the next shift know first?"/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">{busy ? 'Publishing…' : 'Publish handoff'}</button>
    </fieldset></form>
    <h2>Open incidents ({incidents.length})</h2>
    <p className="muted">Publishing captures the open queue as it stands when you submit.</p>
    {incidents.map(row => <IncidentSnapshot key={row.incidentId} published={row}/>)}
  </>
}

function Published({ brief, reload, setReceipt }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function acknowledge(event) {
    event.preventDefault()
    if (busy) return
    const name = new FormData(event.currentTarget).get('name')
    setBusy(true)
    setError('')
    try {
      const receipt = await post('/' + brief._id + '/acknowledge', { name })
      setReceipt(receipt)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <div className="detail-meta"><span className="mono">Published shift brief</span><span className="status">{brief.acknowledgedAt ? 'Acknowledged' : 'Awaiting acknowledgment'}</span></div>
    <h1>{brief.sender} → {brief.recipient}</h1>
    <time dateTime={brief.publishedAt}>{date(brief.publishedAt)}</time>
    <div className="action shift-note"><strong>Shift note</strong><p>{brief.note}</p></div>
    <div className="brief-header"><h2>At handoff ({brief.incidents.length})</h2><button className="quiet" onClick={reload}>Check for changes</button></div>
    {brief.incidents.map(row => <IncidentSnapshot key={row.published.incidentId} {...row}/>)}
    {!brief.incidents.length && <p>The queue was clear when this handoff was published.</p>}
    {brief.acknowledgedAt ? <p className="receipt" role="status">Acknowledged by <strong>{brief.acknowledgedBy}</strong> · {date(brief.acknowledgedAt)}</p> :
      <form onSubmit={acknowledge}><fieldset disabled={busy}>
        <label>Confirm recipient name<input name="name" required maxLength={100} placeholder={brief.recipient}/></label>
        {error && <p role="alert">{error}</p>}
        <button>{busy ? 'Saving…' : 'Acknowledge handoff'}</button>
      </fieldset></form>}
  </>
}

export default function ShiftHandoffs({ view }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const path = view === 'new' ? '/preview' : view === 'history' ? '' : '/' + encodeURIComponent(view)
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    request(path, { signal: controller.signal }).then(body => {
      if (!controller.signal.aborted) setData(body)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [path, attempt])
  const reload = () => setAttempt(n => n + 1)
  return <>
    <div className="topbar"><div className="wrap top-inner">
      <a className="brand" href="/"><i className="brandmark" aria-hidden="true"/>Handoff</a>
      <a className="header-link" href={link('history')}>Handoff history</a>
    </div></div>
    <main className="detail handoff-sheet"><a className="back-link" href="/">← Incident board</a>
      {error && <p role="alert">{error} <button className="quiet" onClick={reload}>Retry</button></p>}
      {!error && !data && <p role="status">Loading handoff…</p>}
      {data && (view === 'new' ? <PublishForm incidents={data}/> : view === 'history' ? <>
        <h1>Handoff history</h1><a href={link('new')}>Prepare handoff →</a>
        <h2>Recent briefs</h2>
        {!data.length && <p>No shift briefs published yet.</p>}
        {data.map(brief => <article className="snapshot" key={brief._id}>
          <time dateTime={brief.publishedAt}>{date(brief.publishedAt)}</time>
          <h3><a href={link(brief._id)}>{brief.sender} → {brief.recipient}</a></h3>
          <p>{brief.acknowledgedAt ? 'Acknowledged by ' + brief.acknowledgedBy : 'Awaiting acknowledgment'}</p>
        </article>)}
      </> : <Published brief={data} reload={reload} setReceipt={receipt => setData(current => ({ ...current, ...receipt }))}/>)}
    </main>
  </>
}
