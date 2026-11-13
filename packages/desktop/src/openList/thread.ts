import { createHash } from 'node:crypto'

/** "Re:", "RE :", "Fwd:", "Réf:" and the like, in any number, at the start. */
const PREFIX = /^\s*(?:re|fw|fwd|réf|ref|tr|aw|wg)\s*:\s*/i

function bareSubject(subject: string): string {
  let text = subject.trim()
  for (let n = 0; n < 10 && PREFIX.test(text); n += 1) text = text.replace(PREFIX, '')
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** A one-way key for one thread with one person: the same subject and address always give the same key. */
export function threadKey(subject: string, address: string): string {
  return createHash('sha256').update(`thread|${bareSubject(subject)}|${address.trim().toLowerCase()}`).digest('hex').slice(0, 32)
}
