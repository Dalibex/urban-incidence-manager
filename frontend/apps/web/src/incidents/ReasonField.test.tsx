import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { characterCount, ReasonField } from './ReasonField';

const TOO_LONG = 'The reason can have at most 10 characters.';

function Field(props: { error?: string; required?: boolean; initial?: string }) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <ReasonField
      label="Reason"
      value={value}
      onChange={setValue}
      maxLength={10}
      tooLong={TOO_LONG}
      error={props.error}
      required={props.required}
    />
  );
}

/** The paragraph of the count: its visible text is "n / 10", and a screen reader hears "n of 10". */
function counter(): HTMLElement {
  const paragraph = screen.getByText(/^\d+ \/ 10$/).closest('p');
  if (!paragraph) {
    throw new Error('The counter is not in a paragraph.');
  }
  return paragraph;
}

describe('characterCount', () => {
  it('counts an emoji, which takes two UTF-16 units, as one character', () => {
    expect(characterCount('😀')).toBe(1);
    expect(characterCount('a😀b')).toBe(3);
    expect(characterCount('')).toBe(0);
  });
});

describe('ReasonField', () => {
  it('counts the characters as the API does, an emoji being one', async () => {
    render(<Field />);
    expect(counter().textContent).toBe('0 / 100 of 10 characters');

    await userEvent.type(screen.getByLabelText('Reason'), 'ab😀');

    expect(counter().textContent).toBe('3 / 103 of 10 characters');
  });

  it('describes the field with its counter, which is not a live region', () => {
    render(<Field initial="abc" />);

    const field = screen.getByLabelText('Reason');
    expect(field.getAttribute('aria-describedby')).toBe(counter().id);
    expect(counter().getAttribute('aria-live')).toBeNull();
    expect(counter().closest('[aria-live]')).toBeNull();
  });

  it('accepts exactly the limit without an error', () => {
    render(<Field initial={'😀'.repeat(10)} />);

    expect(counter().textContent).toBe('10 / 1010 of 10 characters');
    expect(screen.getByLabelText('Reason').getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText(TOO_LONG)).toBeNull();
  });

  it('shows the error once the text is one character over the limit', () => {
    render(<Field initial={'😀'.repeat(11)} />);

    const field = screen.getByLabelText('Reason');
    const error = screen.getByText(TOO_LONG);
    expect(counter().textContent).toBe('11 / 1011 of 10 characters');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe(`${error.id} ${counter().id}`);
  });

  it('shows the error of the form instead of the length error', () => {
    render(<Field error="Write why." initial={'a'.repeat(11)} />);

    expect(screen.getByText('Write why.')).toBeTruthy();
    expect(screen.queryByText(TOO_LONG)).toBeNull();
  });

  it('keeps the error line in the page while there is no error, as a polite live region', () => {
    const { rerender } = render(<Field />);
    const field = screen.getByLabelText('Reason');
    const describedBy = field.getAttribute('aria-describedby') ?? '';
    // Without an error the field is described by its counter only, and the empty line is there.
    expect(describedBy).toBe(counter().id);
    const line = document.querySelector('p[aria-live="polite"]');
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe('');

    rerender(<Field error="Write why." />);

    expect(document.querySelector('p[aria-live="polite"]')).toBe(line);
    expect(line?.textContent).toBe('Write why.');
  });

  it('marks a required field visibly but not to a screen reader, and sets aria-required', () => {
    render(<Field required />);

    const field = screen.getByLabelText(/^Reason/);
    expect(field.getAttribute('aria-required')).toBe('true');
    const mark = screen.getByText('*');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no mark and no aria-required when it is optional', () => {
    render(<Field />);

    expect(screen.getByLabelText('Reason').getAttribute('aria-required')).toBeNull();
    expect(screen.queryByText('*')).toBeNull();
  });
});
