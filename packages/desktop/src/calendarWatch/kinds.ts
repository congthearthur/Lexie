export type EventKind = 'exam' | 'health' | 'interview' | 'travel' | 'deadline' | 'other'

// English and French keywords, matched as whole words after lower-casing and removing accents.
const KEYWORDS: readonly (readonly [Exclude<EventKind, 'other'>, readonly string[]])[] = [
  ['exam', ['exam', 'exams', 'examen', 'examens', 'partiel', 'partiels', 'midterm', 'quiz', 'test', 'controle']],
  ['interview', ['interview', 'entretien']],
  ['health', ['doctor', 'dentist', 'dentiste', 'medecin', 'hospital', 'hopital', 'clinic', 'clinique', 'appointment', 'rdv', 'rendez vous', 'physio', 'dermatologue', 'orthodontist']],
  ['travel', ['flight', 'vol', 'train', 'avion']],
  ['deadline', ['deadline', 'due', 'rendu', 'echeance']],
]

const normalise = (text: string): string =>
  ` ${text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/** What sort of event a title looks like. Local rules only; anything unrecognised is 'other'. */
export function kindOf(title: string): EventKind {
  const text = normalise(title)
  for (const [kind, words] of KEYWORDS) {
    if (words.some((word) => text.includes(` ${word} `))) return kind
  }
  return 'other'
}
