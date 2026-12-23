import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ShiftHandoffs from './ShiftHandoffs.jsx'
import IncidentDetail from './IncidentDetail.jsx'
import IncidentForm from './IncidentForm.jsx'
import './board.css'

const currentId = () => new URLSearchParams(window.location.search).get('incident')
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function CreateDialog({ onSave, onClose }) {
  const dialog = useRef(null)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} aria-label="New incident" onCancel={onClose}>
    <IncidentForm onSave={onSave} onCancel={onClose} />
  </dialog>
}

function Board() {
  const [id, setId] = useState(currentId)
  const [status, setStatus] = useState('open')
  const [severity, setSeverity] = useState('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [cursor, setCursor] = useState('')
  const [page, setPage] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  function reload() {
    setCursor('')
    setRefresh(n => n + 1)
  }
  function navigate(next) {
    history.pushState(null, '', next ? '?incident=' + next : location.pathname)
    setId(next)
  }
  function follow(event, next) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    navigate(next)
  }
  useEffect(() => {
    const back = () => setId(currentId())
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setCursor('') }, 180)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setError('')
      setLoading(true)
      if (!cursor) setPage(null)
      const params = new URLSearchParams({ status })
      if (severity) params.set('severity', severity)
      if (query) params.set('q', query)
      if (cursor) params.set('cursor', cursor)
      try {
        const res = await fetch('/api/queue?' + params, { signal: controller.signal })
        if (!res.ok) throw new Error()
        const body = await res.json()
        if (!controller.signal.aborted) setPage(old => {
          if (!cursor || !old) return body
          return { ...body, items: [...old.items, ...body.items] }
        })
      } catch {
        if (!controller.signal.aborted) setError('Could not load the queue. Check the API connection.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => controller.abort()
  }, [status, severity, query, cursor, refresh])

  function switchQueue(value) {
    setStatus(value)
    setCursor('')
    if (id) navigate(null)
  }
  const first = page?.items[0]
  const listName = status === 'open' ? 'Open incidents' : 'Resolved incidents'
  return <>
    <div className="topbar"><div className="wrap top-inner">
      <a className="brand" href="/"><i className="brandmark" aria-hidden="true"/>Handoff</a>
      <a className="header-link" href="?handoff=history">Handoff history</a>
    </div></div>
    <header className="mast"><div className="wrap mast-inner">
      <div><div className="dateline">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <h1>Shift handoff<span>.</span></h1>
        <button className="primary" onClick={() => setEditing(true)}><b aria-hidden="true">+</b> New incident</button>
        <a className="prepare-link" href="?handoff=new">Prepare handoff →</a>
      </div>
      <div className="relay" aria-hidden="true"><i/><i/><i/><i/><i/></div>
    </div></header>
    {editing && <CreateDialog onClose={() => setEditing(false)} onSave={() => {
      setEditing(false)
      setStatus('open')
      setSeverity('')
      setSearch('')
      setQuery('')
      reload()
      if (id) navigate(null)
    }}/>}
    <div className={'wrap workbench' + (id ? ' inspecting' : '')}>
      <section className="queue" aria-label="Incident queue">
        <nav className="tabs" aria-label="Queue status">{['open', 'resolved'].map(value =>
          <button key={value} aria-pressed={status === value} onClick={() => switchQueue(value)}>{value === 'open' ? 'Open' : 'Resolved'}</button>
        )}</nav>
        <div className="tools"><input type="search" aria-label="Search title or service" maxLength={120} placeholder="Search title or service…" value={search} onChange={e => setSearch(e.target.value)}/>
          <select aria-label="Filter severity" value={severity} onChange={e => { setSeverity(e.target.value); setCursor('') }}>
            <option value="">All severities</option>{['Critical','High','Medium','Low'].map(v => <option key={v}>{v}</option>)}
          </select></div>
        <h2 className="queue-heading">{listName}{page && ' (' + page.total + ')'}</h2>
        {error && <p role="alert">{error} <button className="quiet" onClick={() => setRefresh(n => n + 1)}>Retry</button></p>}
        {loading && <p role="status">Loading incidents…</p>}
        {page?.total === 0 && <div className="empty"><h3>{query || severity ? 'No matching incidents' : status === 'open' ? 'The queue is clear' : 'No resolved incidents yet'}</h3>
          <p>{query || severity ? 'Try another search or severity.' : status === 'open' ? 'Create an incident to start a handoff.' : 'Incidents appear here after recovery is confirmed.'}</p></div>}
        <div className="rows">{page?.items.map(i => <article key={i._id} data-incident-id={i._id} className={id === i._id ? 'selected' : ''}>
          <div className="row-meta"><span className={'sev '+i.severity.toLowerCase()}>{i.severity}</span><span>{i.service}</span></div>
          <h3><a href={'?incident='+i._id} onClick={e => follow(e, i._id)}>{i.title}</a></h3>
          <p className="row-action">{i.nextAction}</p><div className="row-foot"><span>{i.owner}</span><time dateTime={i.createdAt}>{dateLabel.format(new Date(i.createdAt))}</time></div>
        </article>)}</div>
        {page?.nextCursor && <button className="quiet" disabled={loading} onClick={() => setCursor(page.nextCursor)}>Load more</button>}
      </section>
      {id ? <IncidentDetail key={id} id={id} onBack={e => follow(e, null)} onChange={reload}/> :
        <main className="brief"><div className="brief-header"><span className="mono">Incident preview</span><span className="ledger-mark" aria-hidden="true">↗</span></div>
          {first ? <><span className="eyeline">Newest by opening time</span><h2>{first.title}</h2>
            <div className="action"><strong>{status === 'open' ? 'Next action' : 'Last next action'}</strong><p>{first.nextAction}</p></div>
            <dl><div><dt>Owner</dt><dd>{first.owner}</dd></div><div><dt>Service</dt><dd>{first.service}</dd></div></dl>
            <a href={'?incident='+first._id} onClick={e => follow(e, first._id)}>Read timeline →</a></>
          : <><h2>{error ? 'Brief unavailable' : loading ? 'Loading shift brief…' : 'No incident in view'}</h2><p className="muted">{error ? 'Retry the queue to load the latest handoff.' : 'The latest incident in this queue appears here.'}</p></>}
        </main>}
    </div>
  </>
}
const handoff = new URLSearchParams(location.search).get('handoff')
createRoot(document.getElementById('root')).render(handoff ? <ShiftHandoffs view={handoff}/> : <Board />)
