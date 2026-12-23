const limits = {
  title: 200, service: 100, severity: 20, owner: 100, nextAction: 2000, tried: 4000, note: 4000,
  sender: 100, recipient: 100, name: 100
}

// Returns trimmed values, or the first problem as a message for the client.
export function readText(body, names) {
  const values = {}
  for (const name of names) {
    const value = body?.[name]
    if (typeof value !== 'string' || !value.trim()) return { error: name + ' must contain text.' }
    values[name] = value.trim()
    if (values[name].length > limits[name]) {
      return { error: name + ' must be at most ' + limits[name] + ' characters.' }
    }
  }
  return { values }
}
