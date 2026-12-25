// Without JSX, so that the tests, which Node runs as it is, can press its buttons.
import { createElement as h } from 'react'
import { onMac } from '../shared/backend.ts'
import type { ConflictChoice } from './conflict.ts'

const open = (dialog: HTMLDialogElement | null) => {
  if (dialog && !dialog.open) dialog.showModal()
}

/** "A file with this name is already there": keep both, overwrite or cancel. */
export function ConflictDialog({ fileName, onAnswer }: { fileName: string; onAnswer: (choice: ConflictChoice) => void }) {
  const button = (label: string, choice: ConflictChoice, className = '') =>
    h('button', { type: 'button', className, onClick: () => onAnswer(choice) }, label)
  return h(
    'dialog',
    {
      ref: open,
      className: 'conflict-dialog',
      'aria-labelledby': 'conflict-title',
      // Escape.
      onCancel: (event: { preventDefault: () => void }) => {
        event.preventDefault()
        onAnswer(null)
      },
    },
    h('h3', { id: 'conflict-title' }, 'Name already taken'),
    h('p', null, `The target folder already has a file named ${fileName}.`),
    h('div', null, button('Keep both', 'rename', 'primary'), onMac && button('Overwrite', 'overwrite', 'danger'), button('Cancel', null, 'ghost')),
  )
}
