// JSON lines from a program's output or a file, for `readline`. It also ends a line at U+2028 and U+2029, which JSON leaves
// as they are inside a string (text copied from a web page or a document has them): neither half is JSON then, and the
// message is lost. They occur only inside strings, so their escaped form is the same JSON.
import { StringDecoder } from 'node:string_decoder'
import { Transform } from 'node:stream'

const escaped = text => text.replace(/[\u2028\u2029]/g, c => (c === '\u2028' ? '\\u2028' : '\\u2029'))

/** `input` with U+2028 and U+2029 escaped; it ends, and fails, like `input`. */
export function jsonText(input) {
  const text = new StringDecoder('utf8') // a character can be split between two chunks
  const out = new Transform({
    transform(chunk, _enc, done) { done(null, escaped(text.write(chunk))) },
    flush(done) { done(null, text.end()) },
  })
  // Not `pipeline`: it makes an error of an input that is only closed early, which ends the process.
  input.on('error', e => out.destroy(e))
  return input.pipe(out)
}
