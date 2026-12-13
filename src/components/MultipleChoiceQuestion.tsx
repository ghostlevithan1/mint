import { memo, useMemo, useState } from 'react'
import { Check, Circle, CircleCheck, CircleX, ListChecks } from 'lucide-react'

type Choice = {
  /** Letter label, e.g. "A". */
  id: string
  text: string
}

type McqSpec = {
  /** Question prompt shown above the choices. */
  question: string
  /** Answer choices. */
  choices: Choice[]
  /** Index (0-based) into choices for the correct answer, or a letter id. */
  answer?: number | string
  /** Optional explanation revealed after answering. */
  explanation?: string
  /** Optional title for the question block. */
  title?: string
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export function parseSpec(raw: string): McqSpec | null {
  try {
    const parsed = JSON.parse(raw) as Partial<McqSpec>
    if (!parsed || typeof parsed.question !== 'string' || !parsed.question.trim()) return null
    if (!Array.isArray(parsed.choices) || parsed.choices.length < 2) return null

    const choices: Choice[] = parsed.choices
      .map((choice, index) => {
        if (typeof choice === 'string') return { id: LETTERS[index] ?? String(index), text: choice }
        if (choice && typeof choice === 'object' && 'text' in choice) {
          const text = String((choice as Choice).text ?? '').trim()
          if (!text) return null
          return { id: String((choice as Choice).id ?? LETTERS[index] ?? index), text }
        }
        return null
      })
      .filter((choice): choice is Choice => choice !== null)

    if (choices.length < 2) return null

    return {
      question: parsed.question.trim(),
      choices,
      answer: parsed.answer,
      explanation: typeof parsed.explanation === 'string' ? parsed.explanation : undefined,
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
    }
  } catch {
    return null
  }
}

function resolveCorrectIndex(spec: McqSpec): number | null {
  if (spec.answer === undefined) return null
  if (typeof spec.answer === 'number') {
    return spec.answer >= 0 && spec.answer < spec.choices.length ? spec.answer : null
  }
  const normalized = String(spec.answer).trim().toUpperCase()
  const byLetter = spec.choices.findIndex((choice) => choice.id.toUpperCase() === normalized)
  if (byLetter >= 0) return byLetter
  const numeric = Number(normalized)
  return Number.isInteger(numeric) && numeric >= 0 && numeric < spec.choices.length ? numeric : null
}

export const MultipleChoiceQuestion = memo(function MultipleChoiceQuestion({
  spec,
}: {
  spec: string
}) {
  const parsed = useMemo(() => parseSpec(spec), [spec])
  const [selected, setSelected] = useState<number | null>(null)
  const [revealed, setRevealed] = useState(false)

  if (!parsed) {
    return (
      <div className="mcq mcq-invalid" role="alert">
        <ListChecks size={15} />
        <span>This question could not be displayed. The model returned an invalid question format.</span>
      </div>
    )
  }

  const correctIndex = resolveCorrectIndex(parsed)
  const answered = selected !== null
  const isCorrect = answered && correctIndex !== null && selected === correctIndex

  const choose = (index: number) => {
    if (revealed) return
    setSelected(index)
    setRevealed(true)
  }

  const reset = () => {
    setSelected(null)
    setRevealed(false)
  }

  return (
    <div className={`mcq ${revealed ? 'is-answered' : ''} ${revealed && isCorrect ? 'is-correct' : revealed ? 'is-wrong' : ''}`}>
      <div className="mcq-head">
        <span className="mcq-badge">
          <ListChecks size={13} />
          Question
        </span>
        {parsed.title && <span className="mcq-title">{parsed.title}</span>}
      </div>

      <p className="mcq-question">{parsed.question}</p>

      <div className="mcq-choices" role="radiogroup" aria-label={parsed.question}>
        {parsed.choices.map((choice, index) => {
          const isSelected = selected === index
          const showCorrect = revealed && correctIndex === index
          const showWrong = revealed && isSelected && correctIndex !== index

          return (
            <button
              key={choice.id}
              type="button"
              className={`mcq-choice ${isSelected ? 'is-selected' : ''} ${showCorrect ? 'is-correct' : ''} ${showWrong ? 'is-wrong' : ''}`}
              onClick={() => choose(index)}
              disabled={revealed}
              role="radio"
              aria-checked={isSelected}
            >
              <span className="mcq-choice-letter">
                {showCorrect ? <CircleCheck size={15} /> : showWrong ? <CircleX size={15} /> : isSelected ? <Check size={15} /> : <Circle size={15} />}
                {choice.id}
              </span>
              <span className="mcq-choice-text">{choice.text}</span>
            </button>
          )
        })}
      </div>

      {revealed && (
        <div className="mcq-result" role="status">
          {correctIndex === null ? (
            <span className="mcq-result-note">Answer recorded.</span>
          ) : isCorrect ? (
            <span className="mcq-result-note is-correct">
              <CircleCheck size={14} /> Correct!
            </span>
          ) : (
            <span className="mcq-result-note is-wrong">
              <CircleX size={14} /> Not quite — the correct answer is {parsed.choices[correctIndex].id}.
            </span>
          )}
          {parsed.explanation && <p className="mcq-explanation">{parsed.explanation}</p>}
          <button type="button" className="mcq-reset" onClick={reset}>
            Try again
          </button>
        </div>
      )}
    </div>
  )
})