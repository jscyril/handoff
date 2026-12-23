export async function request(path, options) {
  const response = await fetch('/api' + path, options).catch(() => null)
  // The dev proxy replies with an empty body when Express is down, so JSON is not guaranteed.
  const body = await response?.json().catch(() => null)
  if (!response?.ok || !body) {
    throw Object.assign(new Error(body?.error || 'Could not reach the Handoff API. Try again in a moment.'), { body })
  }
  return body
}

export function post(path, body) {
  return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}
