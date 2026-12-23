// Server-sent events, both directions. The Worker reads Anthropic's stream and
// writes its own; the browser reads the Worker's.

export const sseEvent = (event, data = {}) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

export const isEventStream = value => value?.split(';')[0].trim().toLowerCase() === 'text/event-stream'

// Yields { event, data } with data already parsed. Network chunks fall anywhere,
// including inside a character or between \r and \n, so nothing is read until
// its line is whole. An unfinished event at the end is dropped, as the format
// requires. Leaving the loop early cancels the source.
export async function* readEvents(body) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let event = ''
  let data = []
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let match
      while ((match = /\r\n|\n|\r(?!$)/.exec(buffer))) {
        const line = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        if (line === '') {
          if (data.length) yield { event: event || 'message', data: JSON.parse(data.join('\n')) }
          event = ''
          data = []
        } else if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

// Feeds on JSON text in pieces and reports each object that sits directly in the
// outermost array as soon as its closing brace arrives: onItem(item, index).
// The same objects are returned from the call that completed them.
// Before that, onField(key, value, index) reports each of its own string values
// as they close. Works for both {"personas":[...]} and a bare array.
// onHead(object) reports whatever came before that array, once, as it opens.
export function createItemScanner({ onItem = () => {}, onField = () => {}, onHead = () => {} } = {}) {
  const stack = []
  let item = null
  let index = 0
  let head = ''
  // Depth of the open item, where in it the last string began, and the key
  // whose value comes next.
  let depth = 0
  let began = 0
  let key = null
  let inString = false
  let escaped = false
  return text => {
    const complete = []
    for (const char of text) {
      if (item !== null) item += char
      else if (head !== null) head += char
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') {
          inString = false
          if (item === null || stack.length !== depth) continue
          const value = JSON.parse(item.slice(began))
          if (key === null) key = value
          else onField(key, value, index)
        }
      } else if (char === '"') {
        inString = stack.length > 0
        if (item !== null) began = item.length - 1
      } else if (char === ',') { if (stack.length === depth) key = null }
      else if (char === '{' || char === '[') {
        const starts = char === '{' && item === null && stack.at(-1) === '['
        stack.push(char)
        if (char === '[' && head !== null) {
          // Closed by hand: the array and the object around it are still open.
          if (stack.length === 2) onHead(JSON.parse(`${head}]}`))
          head = null
        }
        if (starts) { item = char; depth = stack.length; key = null }
      } else if (char === '}' || char === ']') {
        stack.pop()
        if (char === '}' && item !== null && stack.length === depth - 1) {
          const whole = JSON.parse(item)
          item = null
          complete.push(whole)
          onItem(whole, index++)
        }
      }
    }
    return complete
  }
}
