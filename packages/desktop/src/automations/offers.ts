import path from 'node:path'
import type { GateResult } from '../approval/gate'
import { addMessage, retireChips, setNote, type Chip, type ChipId, type ThreadStore } from '../chat/thread'
import { oneLine } from '../connectors/text'
import type { ProposalRequest } from './proposal'

const LEFT_ALONE = "Okay, I'll leave it."
const FAILED = "That didn't go through."
const MAX_FOLDER_NAME = 60
const PILE_SIZE = 30

const CHIPS: readonly Chip[] = [
  { id: 'yes', label: 'Yes', primary: true },
  { id: 'noThanks', label: 'No thanks', primary: false },
]

/** What "Yes, keep it tidy" asks the automations tool to set up for one folder. The owner's card is the only way it is saved. */
export const TIDY_OFFER_INPUT = (folder: string): Readonly<Record<string, string | number>> => ({
  name: `Keep ${folder} tidy`,
  watch: 'files.file_count_over',
  details: JSON.stringify({ folder, count: PILE_SIZE, kind: 'screenshot' }),
  action: 'files.move',
  action_details: JSON.stringify({ root: '{{data.folder}}' }),
  times_a_day: 1,
})

export interface FolderOffersDeps {
  readonly thread: ThreadStore
  readonly now: () => number
  readonly newId: () => string
  /** An offer was just posted: bring the notch up so the owner sees it. */
  readonly onOffered?: () => void
  /** Does a rule already watch this folder (by its name)? */
  readonly isWatched: (folderName: string) => boolean
  /** Shows the owner's card for one tool call and carries it out if approved. */
  readonly propose: (request: ProposalRequest) => Promise<GateResult | 'gone'>
}

export interface FolderOffers {
  /** A folder was just added: offer once to keep it tidy. */
  folderAdded(folderPath: string): void
  /** Handles Yes / No thanks on one of these offers. False when the message is not one of them. */
  chip(messageId: string, chip: ChipId): Promise<boolean>
}

export function createFolderOffers(deps: FolderOffersDeps): FolderOffers {
  /** chat message id -> the folder it is about. Memory only. */
  const offers = new Map<string, string>()
  const offered = new Set<string>()
  const messageOf = (id: string) => deps.thread.get().messages.find((item) => item.id === id)

  return {
    folderAdded(folderPath) {
      const name = oneLine(path.basename(folderPath)).slice(0, MAX_FOLDER_NAME)
      if (name === '' || offered.has(name) || deps.isWatched(name)) return
      offered.add(name)
      const id = deps.newId()
      const at = deps.now()
      const text = `Want me to keep ${name} tidy? I'd tell you when screenshots pile up and offer to sort them into a folder.`
      // marked as data: a folder name is never read by a turn that has tools as Lexie's own words
      deps.thread.apply((thread) => addMessage(thread, { id, from: 'ultron', text, at, chips: CHIPS, streaming: false, fromAutomation: true }, at))
      offers.set(id, name)
      deps.onOffered?.()
    },
    async chip(messageId, which) {
      const folder = offers.get(messageId)
      if (folder === undefined) return false
      const message = messageOf(messageId)
      if (!message || message.chips.length === 0) return true
      if (which === 'noThanks') {
        deps.thread.apply((thread) => retireChips(thread, messageId, LEFT_ALONE))
        return true
      }
      if (which !== 'yes') return true
      deps.thread.apply((thread) => retireChips(thread, messageId, 'Setting it up…'))
      let verdict: GateResult | 'gone'
      try {
        verdict = await deps.propose({ connector: 'automations', tool: 'create', input: TIDY_OFFER_INPUT(folder) })
      } catch (error) {
        console.error('[ultron] Folder offer failed', error instanceof Error ? error.name : 'unknown')
        verdict = 'failed'
      }
      deps.thread.apply((thread) => setNote(thread, messageId, verdict === 'done' ? 'Set up' : verdict === 'denied' ? LEFT_ALONE : FAILED))
      return true
    },
  }
}
