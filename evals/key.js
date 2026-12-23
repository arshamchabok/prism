// The API key comes from the environment, or is typed at a hidden prompt. It is
// only ever held in memory.

// A key with a stray character in it cannot be sent, and the error for that would
// quote the whole key into the log and the saved results. So it is refused here.
function usable(value) {
  const key = value.trim()
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('That API key has a space, line break or other stray character in it. Copy it again.')
  return key
}

export function promptHidden(label, input = process.stdin, output = process.stdout) {
  return new Promise((resolve, reject) => {
    let value = ''
    const done = error => {
      input.off('data', read)
      input.setRawMode(false)
      input.pause()
      output.write('\n')
      if (error) reject(error)
      else resolve(value.trim())
    }
    // A paste arrives as one chunk, typing as one character at a time.
    const read = chunk => {
      // Terminals wrap pasted text in these markers when asked to.
      for (const char of String(chunk).replace(/\u001b\[20[01]~/g, '')) {
        if (char === '\r' || char === '\n' || char === '\u0004') return done()
        if (char === '\u0003') return done(new Error('Cancelled.'))
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else if (char >= ' ') value += char
      }
    }
    output.write(label)
    input.setRawMode(true)
    input.setEncoding('utf8')
    input.on('data', read)
    input.resume()
  })
}

export async function apiKey(env, { input = process.stdin, output = process.stdout, ask = promptHidden } = {}) {
  if (env.ANTHROPIC_API_KEY?.trim()) return usable(env.ANTHROPIC_API_KEY)
  if (input.isTTY && output.isTTY) {
    const typed = await ask('Paste your Anthropic API key and press Enter (nothing will show): ', input, output)
    if (typed) return usable(typed)
  }
  throw new Error('Set ANTHROPIC_API_KEY in the environment for a live run.')
}
