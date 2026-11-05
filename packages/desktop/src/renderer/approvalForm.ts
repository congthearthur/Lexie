import type { ProposalField } from '@ultron/core/policy'
import { TONES, type Tone } from '../approval/input'
import { describeLocalValue, isPastLocalValue } from './when'

const TONE_LABELS: Readonly<Record<Tone, string>> = {
  shorter: 'Shorter',
  warmer: 'Warmer',
  more_formal: 'More formal',
  fix_typos: 'Fix typos',
}

type FieldControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

export const PAST_NOTE = 'That time is in the past.'

export interface EditForm {
  readonly element: HTMLFormElement
  readonly values: () => Record<string, string>
  /** The multiline field Revise rewrites, if the proposal has one. */
  readonly messageControl: HTMLInputElement | HTMLTextAreaElement | undefined
  readonly selectedTone: () => Tone | undefined
  readonly instruction: () => string
  readonly onRevise: (handler: () => void) => void
  /** Only proposals with a message to rewrite have a Revise row. */
  readonly reviseButton: HTMLButtonElement | undefined
}

function buildSelect(field: ProposalField): HTMLSelectElement {
  const select = document.createElement('select')
  const options = field.options ?? []
  for (const value of options.includes(field.value) ? options : [field.value, ...options]) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    select.append(option)
  }
  select.value = field.value
  return select
}

function buildInput(field: ProposalField): HTMLInputElement | HTMLTextAreaElement {
  if (field.editable === 'multiline') {
    const area = document.createElement('textarea')
    area.rows = 4
    area.value = field.value
    return area
  }
  const input = document.createElement('input')
  if (field.editable === 'datetime') input.type = 'datetime-local'
  input.value = field.value
  return input
}

/** The date in plain words under the picker, following whatever the picker holds. */
function buildWhenHint(picker: HTMLInputElement): HTMLElement {
  const hint = document.createElement('span')
  hint.className = 'ac-when-line'
  const words = document.createElement('span')
  words.className = 'ac-when'
  const past = document.createElement('span')
  past.className = 'ac-past'
  past.textContent = PAST_NOTE
  hint.append(words, past)
  const update = (): void => {
    words.textContent = describeLocalValue(picker.value)
    past.hidden = !isPastLocalValue(picker.value, new Date())
  }
  picker.addEventListener('input', update)
  picker.addEventListener('change', update)
  update()
  return hint
}

function buildField(field: ProposalField): { label: HTMLLabelElement; control: FieldControl } {
  const label = document.createElement('label')
  label.className = 'draft-field'
  const caption = document.createElement('span')
  caption.textContent = field.label
  const control: FieldControl = field.editable === 'list' ? buildSelect(field) : buildInput(field)
  control.dataset.key = field.key
  label.append(caption, control)
  if (control instanceof HTMLInputElement && field.editable === 'datetime') label.append(buildWhenHint(control))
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
  let instruction: HTMLInputElement | undefined
  let reviseButton: HTMLButtonElement | undefined
  if (messageKey !== undefined) {
    element.append(buildChips((next) => (tone = next)))
    const row = document.createElement('div')
    row.className = 'ac-revise'
    instruction = document.createElement('input')
    instruction.type = 'text'
    instruction.placeholder = 'Tell Ultron what to change…'
    instruction.setAttribute('aria-label', 'Tell Ultron what to change')
    reviseButton = document.createElement('button')
    reviseButton.type = 'button'
    reviseButton.className = 'ac-revise-button'
    reviseButton.textContent = 'Revise'
    row.append(instruction, reviseButton)
    element.append(row)
  }

  return {
    element,
    values: () => Object.fromEntries([...controls].map(([key, control]) => [key, control.value])),
    messageControl: messageKey === undefined ? undefined : (controls.get(messageKey) as HTMLInputElement | HTMLTextAreaElement | undefined),
    selectedTone: () => tone,
    instruction: () => instruction?.value.trim() ?? '',
    onRevise: (handler) => reviseButton?.addEventListener('click', handler),
    reviseButton,
  }
}
