import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('../../', import.meta.url))
const temp = await mkdtemp(join(tmpdir(), 'handoff-workflow-'))
const frontend = 'http://127.0.0.1:5173'
const backend = 'http://127.0.0.1:3001'
const children = []
const title = 'Checkout latency after deploy'

function launch(command, args, options = {}) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
  const process = { child, output: '', ended: false }
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', data => { process.output = (process.output + data).slice(-16000) })
  }
  process.closed = new Promise(resolve => {
    child.on('error', error => { process.output += error.message })
    child.once('close', () => { process.ended = true; resolve() })
  })
  children.push(process)
  return process
}

async function until(check, description) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for ' + description)
}

function ready(proc, marker) {
  return until(() => {
    if (proc.ended) throw new Error(proc.output)
    return proc.output.includes(marker)
  }, marker)
}

async function stop(proc) {
  if (proc.ended) return
  proc.child.kill('SIGTERM')
  const timer = setTimeout(() => proc.child.kill('SIGKILL'), 5000)
  try { await proc.closed } finally { clearTimeout(timer) }
}

async function startApi() {
  const proc = launch(process.execPath, ['index.js'], {
    cwd: join(root, 'server'),
    env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27019/handoff_workflow' }
  })
  await ready(proc, 'Handoff API listening')
  return proc
}

async function health(base) {
  const response = await fetch(base + '/api/health')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
  console.log('PASS', base, 'health HTTP 200 {"status":"ok"}')
}

async function run() {
  const db = join(temp, 'db')
  await mkdir(db)
  await ready(launch('mongod', ['--dbpath', db, '--bind_ip', '127.0.0.1', '--port', '27019']), 'Waiting for connections')
  const tests = launch(process.execPath, ['--test', 'test/incidents.test.js'], {
    cwd: join(root, 'server'),
    env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27019' }
  })
  await tests.closed
  process.stdout.write(tests.output)
  assert.equal(tests.child.exitCode, 0, 'Isolated API tests failed')
  if (process.argv.includes('--api-only')) return
  let api = await startApi()
  const vite = launch(process.execPath, ['node_modules/vite/bin/vite.js'], { cwd: join(root, 'client') })
  await ready(vite, frontend)
  await health(backend)
  await health(frontend)

  const chrome = launch(process.env.CHROME_BIN || '/opt/google/chrome/chrome', [
    '--headless', '--disable-gpu', '--remote-debugging-port=0',
    '--user-data-dir=' + join(temp, 'chrome'), 'about:blank'
  ])
  await ready(chrome, 'DevTools listening on ws://')
  const endpoint = chrome.output.match(/DevTools listening on (ws:\/\/[^\s]+)/)[1]
  const listTargets = async () => (await fetch('http://' + new URL(endpoint).host + '/json/list')).json()
  const firstTab = await connect((await listTargets()).find(target => target.type === 'page'))
  const { command, evaluate } = firstTab

  async function connect(target) {
    const socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = () => reject(new Error('Chrome debugging connection failed'))
    })
    let sequence = 0
    function command(method, params) {
      const id = ++sequence
      return new Promise((resolve, reject) => {
        function receive(event) {
          const reply = JSON.parse(event.data)
          if (reply.id !== id) return
          clearTimeout(timer)
          socket.removeEventListener('message', receive)
          if (reply.error) reject(new Error(reply.error.message))
          else resolve(reply.result)
        }
        const timer = setTimeout(() => {
          socket.removeEventListener('message', receive)
          reject(new Error('Chrome timed out: ' + method))
        }, 5000)
        socket.addEventListener('message', receive)
        socket.send(JSON.stringify({ id, method, params }))
      })
    }
    async function evaluate(expression) {
      const reply = await command('Runtime.evaluate', { expression, returnByValue: true })
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text)
      return reply.result.value
    }
    return { command, evaluate, close: () => socket.close() }
  }
  await command('Page.navigate', { url: frontend })
  await until(() => evaluate("document.querySelector('header button:enabled')?.click() || !!document.querySelector('form')"), 'incident form')
  await evaluate(`(() => {
    const form = document.querySelector('form')
    const draft = { title: 'Checkout latency after deploy', service: 'Checkout API', severity: 'High', owner: 'Maya', nextAction: 'Check latency' }
    for (const [name, value] of Object.entries(draft)) form.elements[name].value = value
    form.requestSubmit()
  })()`)
  const savedId = await until(() => evaluate("document.querySelector('article')?.dataset.incidentId"), 'saved incident')
  assert.match(savedId, /^[a-f0-9]{24}$/)
  console.log('PASS form saved incident', savedId)
  await stop(api)
  api = await startApi()
  // Mark the old document so the assertion must observe the new page.
  await evaluate("document.documentElement.dataset.beforeReload = 'yes'")
  await command('Page.reload', { ignoreCache: true })
  await until(() => evaluate(`document.documentElement?.dataset.beforeReload === undefined &&
    document.querySelector('article[data-incident-id="${savedId}"] h3')?.textContent === ${JSON.stringify(title)}`), 'refreshed incident')
  const response = await fetch(frontend + '/api/incidents')
  assert.equal(response.status, 200)
  assert.ok((await response.json()).some(i => i._id === savedId && i.title === title))
  console.log('PASS after Express restart and refresh:', savedId, title)
  const detailUrl = frontend + '/api/incidents/' + savedId
  const beforeUpdate = await (await fetch(detailUrl)).json()
  await evaluate("document.querySelector('article h3 a').click()")
  await until(() => evaluate("!!document.querySelector('textarea[name=tried]')"), 'detail form')
  const tried = 'Rolled back the checkout deployment.'
  const nextAction = 'Review checkout latency in 15 minutes.'
  await evaluate(`(() => {
    const form = document.querySelector('textarea[name=tried]').form
    form.elements.tried.value = ${JSON.stringify(tried)}
    form.elements.nextAction.value = '   '
    form.requestSubmit()
  })()`)
  await until(() => evaluate("document.querySelector('[role=alert]')?.textContent.includes('nextAction')"), 'rejected update')
  assert.deepEqual(await evaluate("Array.from(document.querySelector('textarea[name=tried]').form.querySelectorAll('textarea'), field => field.value)"), [tried, '   '])
  assert.deepEqual(await (await fetch(detailUrl)).json(), beforeUpdate)
  console.log('PASS rejected update preserved the draft and stored incident')
  const submitValidUpdate = () => evaluate(`(() => {
    const form = document.querySelector('textarea[name=tried]').form
    form.elements.nextAction.value = ${JSON.stringify(nextAction)}
    form.requestSubmit()
  })()`)
  await stop(api)
  await submitValidUpdate()
  await until(() => evaluate("document.querySelector('[role=alert]')?.textContent.includes('Could not reach the Handoff API')"), 'API outage message')
  assert.equal(await evaluate("document.querySelector('textarea[name=tried]').value"), tried)
  api = await startApi()
  console.log('PASS API outage showed a readable error and kept the draft')
  await submitValidUpdate()
  const updatedScreen = `document.querySelector('#current-action')?.textContent === ${JSON.stringify(nextAction)} &&
    document.querySelectorAll('.timeline li').length === 1 &&
    document.querySelector('.timeline li').textContent.includes(${JSON.stringify(tried)})`
  await until(() => evaluate(updatedScreen), 'saved timeline entry')
  await evaluate("document.documentElement.dataset.beforeReload = 'yes'")
  await command('Page.reload', { ignoreCache: true })
  await until(() => evaluate('document.documentElement?.dataset.beforeReload === undefined && ' + updatedScreen), 'refreshed timeline')
  console.log('PASS exactly one update after refresh:', savedId)
  await evaluate("document.querySelector('main > a').click()")
  await until(() => evaluate(`document.querySelector('article[data-incident-id="${savedId}"]')?.textContent.includes(${JSON.stringify(nextAction)})`), 'updated board action')
  console.log('PASS board shows updated next action:', nextAction)

  await evaluate(`document.querySelector('article[data-incident-id="${savedId}"] h3 a').click()`)
  await until(() => evaluate("!!document.querySelector('textarea[name=note]:enabled')"), 'resolution form')
  const detailPage = await evaluate('location.href')
  const beforeResolution = await (await fetch(detailUrl)).json()
  await evaluate(`(() => {
    const field = document.querySelector('textarea[name=note]')
    field.value = '   '
    field.form.requestSubmit()
  })()`)
  await until(() => evaluate("document.querySelector('[role=alert]')?.textContent.includes('note')"), 'rejected resolution')
  assert.equal(await evaluate("document.querySelector('textarea[name=note]').value"), '   ')
  assert.deepEqual(await (await fetch(detailUrl)).json(), beforeResolution)
  console.log('PASS rejected resolution preserved the draft and stored incident')

  const recovery = 'Checkout latency returned to baseline.'
  await evaluate(`(() => {
    const field = document.querySelector('textarea[name=note]')
    field.value = ${JSON.stringify(recovery)}
    field.form.requestSubmit()
  })()`)
  const resolvedScreen = `location.href === ${JSON.stringify(detailPage)} &&
    document.querySelector('#incident-status')?.textContent === 'Resolved' &&
    !document.querySelector('form') &&
    document.querySelectorAll('.timeline li').length === 2 &&
    Array.from(document.querySelectorAll('.timeline li')).filter(entry =>
      entry.querySelector('time[datetime]') &&
      Array.from(entry.querySelectorAll('p')).some(paragraph => paragraph.textContent === ${JSON.stringify(recovery)})
    ).length === 1`
  await until(() => evaluate(resolvedScreen), 'saved resolution')
  await evaluate("document.documentElement.dataset.beforeReload = 'yes'")
  await command('Page.reload', { ignoreCache: true })
  await until(() => evaluate('document.documentElement?.dataset.beforeReload === undefined && ' + resolvedScreen), 'refreshed resolution')
  console.log('PASS resolved status and exactly one dated resolution note after refresh:', savedId)
  await evaluate("document.querySelector('main > a').click()")
  await until(() => evaluate("location.search === '' && document.querySelector('section h2')?.textContent === 'Open incidents (0)'"), 'open board after resolution')
  assert.equal(await evaluate(`!!document.querySelector('article[data-incident-id="${savedId}"]')`), false)
  console.log('PASS open board excludes resolved incident:', savedId)
  const created = await fetch(frontend + '/api/incidents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Concurrent checkout updates', service: 'Checkout API', severity: 'High',
      owner: 'Maya', nextAction: 'Check the dashboard'
    })
  })
  assert.equal(created.status, 201)
  const { _id: sharedId } = await created.json()
  const sharedPage = frontend + '/?incident=' + sharedId
  const sharedApi = frontend + '/api/incidents/' + sharedId
  const { targetId } = await command('Target.createTarget', { url: 'about:blank' })
  const secondTab = await connect(await until(async () =>
    (await listTargets()).find(target => target.id === targetId), 'second Chrome tab'))
  const updateReady = "!!document.querySelector('textarea[name=tried]:enabled')"
  const draftValues = "Array.from(document.querySelector('textarea[name=tried]').form.querySelectorAll('textarea'), field => field.value)"
  const savedAction = "document.querySelector('#current-action')?.textContent"
  const updateDraft = ['Reviewed the checkout logs', 'Check the load balancer']
  const resolvedDraft = ['Reviewed the request rate', 'Check the dashboard again']
  const firstAction = 'Check the checkout error rate'

  function fillUpdate(tab, draft) {
    return tab.evaluate(`(() => {
      const [tried, nextAction] = ${JSON.stringify(draft)}
      const form = document.querySelector('textarea[name=tried]').form
      form.elements.tried.value = tried
      form.elements.nextAction.value = nextAction
    })()`)
  }
  function submitUpdate(tab) {
    return tab.evaluate("document.querySelector('textarea[name=tried]').form.querySelector('button').click()")
  }
  async function readSharedIncident() {
    const result = await fetch(sharedApi)
    assert.equal(result.status, 200)
    return result.json()
  }
  async function openSharedIncident(tab) {
    await tab.command('Page.navigate', { url: sharedPage })
    await until(() => tab.evaluate(updateReady), 'shared incident update form')
  }

  try {
    await openSharedIncident(firstTab)
    await openSharedIncident(secondTab)
    await fillUpdate(secondTab, updateDraft)
    await fillUpdate(firstTab, ['Checked recent deploys', firstAction])
    await submitUpdate(firstTab)
    await until(() => evaluate(savedAction + ' === ' + JSON.stringify(firstAction)), 'first tab saved its action')
    const afterFirstUpdate = await readSharedIncident()
    await submitUpdate(secondTab)
    await until(() => secondTab.evaluate("document.querySelector('[role=alert]')?.textContent.includes('Review the saved next action')"), 'second tab revision conflict')
    assert.equal(await secondTab.evaluate(savedAction), firstAction)
    assert.ok(await secondTab.evaluate(`document.querySelector('textarea[name=tried]').form.querySelector('p').textContent.includes(${JSON.stringify(firstAction)})`))
    assert.deepEqual(await secondTab.evaluate(draftValues), updateDraft)
    assert.deepEqual(await readSharedIncident(), afterFirstUpdate)
    await submitUpdate(secondTab)
    await until(() => secondTab.evaluate(savedAction + ' === ' + JSON.stringify(updateDraft[1])), 'second tab explicitly resubmitted')
    const afterRetry = await readSharedIncident()
    assert.equal(afterRetry.revision, afterFirstUpdate.revision + 1)
    assert.equal(afterRetry.timeline.length, afterFirstUpdate.timeline.length + 1)
    console.log('PASS second tab preserved its draft on a revision conflict and saved only after resubmitting')

    await fillUpdate(secondTab, resolvedDraft)
    // The first tab has not seen the second tab's update, so its first resolution must be refused.
    await evaluate(`(() => {
      const field = document.querySelector('textarea[name=note]')
      field.value = ${JSON.stringify(recovery)}
      field.form.requestSubmit()
    })()`)
    await until(() => evaluate("document.querySelector('textarea[name=note]')?.form.textContent.includes('This incident changed')"), 'stale resolution conflict')
    assert.equal(await evaluate("document.querySelector('textarea[name=note]').value"), recovery)
    assert.equal(await evaluate(savedAction), updateDraft[1])
    assert.deepEqual(await readSharedIncident(), afterRetry)
    await until(() => evaluate("!!document.querySelector('textarea[name=note]:enabled')"), 'resolution form ready again')
    await evaluate("document.querySelector('textarea[name=note]').form.requestSubmit()")
    await until(() => evaluate("document.querySelector('#incident-status')?.textContent === 'Resolved'"), 'first tab resolved the shared incident')
    console.log('PASS stale tab could not resolve until it had seen the newer update')
    const afterResolve = await readSharedIncident()
    await submitUpdate(secondTab)
    await until(() => secondTab.evaluate("document.querySelector('[role=alert]')?.textContent.includes('already resolved')"), 'second tab resolution conflict')
    assert.equal(await secondTab.evaluate("document.querySelector('#incident-status').textContent"), 'Resolved')
    assert.ok(await secondTab.evaluate(`document.querySelector('.timeline li:last-child').textContent.includes(${JSON.stringify(recovery)})`))
    assert.deepEqual(await secondTab.evaluate(draftValues), resolvedDraft)
    assert.ok(await secondTab.evaluate(`(() => {
      const form = document.querySelector('textarea[name=tried]').form
      return form.elements.tried.readOnly && form.elements.nextAction.readOnly &&
        form.querySelector('button').disabled && !document.querySelector('textarea[name=note]')
    })()`))
    assert.deepEqual(await readSharedIncident(), afterResolve)
    console.log('PASS second tab showed the resolution, kept its draft copyable, and disabled submissions')

    const demo = await fetch(frontend + '/api/incidents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Queue lag', service: 'Worker', severity: 'High', owner: 'Maya', nextAction: 'Watch queue age' })
    })
    assert.equal(demo.status, 201)
    const demoUrl = frontend + '/api/incidents/' + (await demo.json())._id
    await command('Page.navigate', { url: frontend })
    await until(() => evaluate("!!document.querySelector('.prepare-link')"), 'prepare handoff link')
    await evaluate("document.querySelector('.prepare-link').click()")
    await until(() => evaluate("!!document.querySelector('input[name=sender]')"), 'handoff preview')
    await evaluate(`(() => {
      const form = document.querySelector('input[name=sender]').form
      form.elements.sender.value = 'Maya'
      form.elements.recipient.value = 'Jacob'
      form.elements.note.value = 'Review the worker queue first.'
      form.requestSubmit()
    })()`)
    await until(() => evaluate("!!document.querySelector('input[name=name]')"), 'published shift')
    assert.ok(await evaluate("document.querySelector('.snapshot').textContent.includes('Watch queue age')"))
    const update = await fetch(demoUrl + '/updates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tried: 'Added workers', nextAction: 'Check the drain rate', revision: 0 })
    })
    assert.equal(update.status, 200)
    await evaluate("document.querySelector('.brief-header button').click()")
    await until(() => evaluate("document.querySelector('.change')?.textContent.includes('Check the drain rate')"), 'live change beside snapshot')
    assert.ok(await evaluate("document.querySelector('.snapshot').textContent.includes('Watch queue age')"))
    await evaluate("const nameField = document.querySelector('input[name=name]'); nameField.value = 'Jacob'; nameField.form.requestSubmit()")
    await until(() => evaluate("document.querySelector('.receipt')?.textContent.includes('Jacob')"), 'handoff acknowledgment')
    await evaluate("document.documentElement.dataset.beforeReload = 'yes'")
    await command('Page.reload', { ignoreCache: true })
    await until(() => evaluate("document.documentElement?.dataset.beforeReload === undefined && document.querySelector('.receipt')?.textContent.includes('Jacob')"), 'stored receipt')
    assert.equal((await (await fetch(demoUrl)).json()).owner, 'Jacob')
    assert.ok(await evaluate("document.querySelector('.change').textContent.includes('Maya → Jacob')"))
    console.log('PASS published handoff retained its original action, displayed the live change, and moved ownership on acknowledgment')
    const recovered = await fetch(demoUrl + '/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'Queue drained', revision: 1 })
    })
    assert.equal(recovered.status, 200)

    if (process.argv.includes('--screenshots')) {
      const seed = launch(process.execPath, ['demo.js'], {
        cwd: join(root, 'server'),
        env: { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:27019/handoff_workflow' }
      })
      await seed.closed
      assert.equal(seed.child.exitCode, 0, seed.output)
      const folder = join(root, 'docs', 'screenshots')
      await mkdir(folder, { recursive: true })
      async function viewport(width, height) {
        await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      }
      async function capture(name) {
        await command('Page.bringToFront') // Chrome does not paint a background tab.
        const shot = await command('Page.captureScreenshot', { format: 'png' })
        await writeFile(join(folder, name), Buffer.from(shot.data, 'base64'))
      }
      await viewport(1440, 1000)
      await command('Page.navigate', { url: frontend })
      await until(() => evaluate("document.querySelectorAll('.rows article').length === 4"), 'demo queue')
      await capture('board.png')
      await evaluate("document.querySelector('.rows h3 a').click()")
      await until(() => evaluate("!!document.querySelector('#current-action')"), 'demo detail')
      await viewport(390, 844)
      await until(() => evaluate("document.querySelector('.queue').offsetWidth === 0"), 'mobile detail layout')
      await capture('mobile-detail.png')

      const post = async (path, body) => {
        const result = await fetch(frontend + '/api' + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        })
        assert.ok(result.ok, path)
        return result.json()
      }
      const checkout = (await (await fetch(frontend + '/api/queue?q=checkout')).json()).items[0]._id
      const brief = await post('/handoffs', {
        sender: 'Maya', recipient: 'Jules', publicationId: randomUUID(),
        note: 'Checkout is the one to watch. The rollback helped, but p95 has not settled yet.'
      })
      await post('/incidents/' + checkout + '/updates', {
        tried: 'p95 is still 80 ms above baseline.', nextAction: 'Check the connection pool on the checkout database.', revision: 1
      })
      await viewport(1440, 1000)
      await command('Page.navigate', { url: frontend + '/?handoff=' + brief._id })
      await until(() => evaluate("!!document.querySelector('.change')"), 'demo handoff')
      await capture('handoff.png')
      console.log('PASS desktop and mobile screenshots saved in docs/screenshots')
    }
  } finally {
    secondTab.close()
    firstTab.close()
  }
}

try {
  await run()
} finally {
  for (const proc of children.reverse()) await stop(proc)
  await rm(temp, { recursive: true, force: true })
}
