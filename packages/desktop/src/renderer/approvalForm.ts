import type { ProposalField } from '@ultron/core/policy'
import { TONES, type Tone } from '../approval/input'

const TONE_LABELS: Readonly<Record<Tone, string>> = {
  shorter: 'Shorter',
  warmer: 'Warmer',
  more_formal: 'More formal',
  fix_typos: 'Fix typos',
}

type FieldControl = HTMLInputElement | HTMLTextAreaElement

export interface EditForm {
  readonly element: HTMLFormElement
  readonly values: () => Record<string, string>
  /** The multiline field Revise rewrites, if the proposal has one. */
  readonly messageControl: FieldControl | undefined
  readonly selectedTone: () => Tone | undefined
  readonly instruction: () => string
  readonly onRevise: (handler: () => void) => void
  readonly reviseButton: HTMLButtonElement
}

function buildField(field: ProposalField): { label: HTMLLabelElement; control: FieldControl } {
  const label = document.createElement('label')
  label.className = 'draft-field'
  const caption = document.createElement('span')
  caption.textContent = field.label
  const control: FieldControl =
    field.editable === 'multiline' ? document.createElement('textarea') : document.createElement('input')
  if (control instanceof HTMLTextAreaElement) control.rows = 4
  control.value = field.value
  control.dataset.key = field.key
  label.append(caption, control)
  return { label, control }
}

function buildChips(onChange: (tone: Tone | undefined) => void): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'draft-chips'
  for (const tone of TONES) {
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.className = 'draft-chip'
    chip.textContent = TONE_LABELS[tone]
    chip.dataset.tone = tone
    chip.setAttribute('aria-pressed', 'false')
    chip.addEventListener('click', () => {
      const turningOn = chip.getAttribute('aria-pressed') !== 'true'
      row.querySelectorAll('.draft-chip').forEach((other) => other.setAttribute('aria-pressed', 'false'))
      chip.setAttribute('aria-pressed', String(turningOn))
      onChange(turningOn ? tone : undefined)
    })
    row.append(chip)
  }
  return row
}

/** Builds the edit view for a proposal's editable fields, tone chips and the Revise row. */
export function buildEditForm(proposal: { readonly fields: readonly ProposalField[] }): EditForm {
  const element = document.createElement('form')
  element.addEventListener('submit', (event) => event.preventDefault())

  const controls = new Map<string, FieldControl>()
  for (const field of proposal.fields.filter((f) => f.editable !== undefined)) {
    const { label, control } = buildField(field)
    controls.set(field.key, control)
    element.append(label)
  }
  const messageKey = proposal.fields.find((f) => f.editable === 'multiline')?.key

  let tone: Tone | undefined
  element.append(buildChips((next) => (tone = next)))

  const row = document.createElement('div')
  row.className = 'ac-revise'
  const instruction = document.createElement('input')
  instruction.type = 'text'
  instruction.placeholder = 'Tell Ultron what to change…'
  instruction.setAttribute('aria-label', 'Tell Ultron what to change')
  const reviseButton = document.createElement('button')
  reviseButton.type = 'button'
  reviseButton.className = 'ac-revise-button'
  reviseButton.textContent = 'Revise'
  row.append(instruction, reviseButton)
  element.append(row)

  return {
    element,
    values: () => Object.fromEntries([...controls].map(([key, control]) => [key, control.value])),
    messageControl: messageKey === undefined ? undefined : controls.get(messageKey),
    selectedTone: () => tone,
    instruction: () => instruction.value.trim(),
    onRevise: (handler) => reviseButton.addEventListener('click', handler),
    reviseButton,
  }
}
