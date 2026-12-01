import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { TextField } from './TextField';

describe('TextField', () => {
  it('ties a persistent label to the input', () => {
    render(<TextField label="Email" />);

    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('passes the rest of the props and the ref to the input', () => {
    const ref = createRef<HTMLInputElement>();
    render(<TextField label="Email" type="email" placeholder="you@example.com" ref={ref} />);

    const input = screen.getByLabelText('Email');
    expect(input).toHaveProperty('type', 'email');
    expect(ref.current).toBe(input);
  });

  it('marks a required field natively and visibly', () => {
    render(<TextField label="Email" required />);

    const input = screen.getByLabelText(/Email/);
    expect(input).toHaveProperty('required', true);
    expect(screen.getByText('*')).toBeTruthy();
    // The mark is not part of the label, so the field is still found, and named, by its label.
    expect(screen.getByLabelText('Email')).toBe(input);
    expect(screen.getByRole('textbox', { name: 'Email' })).toBe(input);
  });

  it('lists the hint and the error in aria-describedby and flags the field invalid', () => {
    render(<TextField label="Email" hint="Work address" error="Enter a valid email" />);

    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
    expect(
      screen.getByRole('textbox', {
        name: 'Email',
        description: 'Enter a valid email Work address',
      }),
    ).toBe(input);
  });

  it('is not invalid without an error', () => {
    render(<TextField label="Email" />);

    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBeNull();
  });

  it('keeps an aria-invalid given by the form for a message shown elsewhere', () => {
    render(<TextField label="Email" aria-invalid />);

    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps the error in a polite live region that is always in the page', () => {
    const { rerender } = render(<TextField label="Email" />);
    const region = document.querySelector('[aria-live="polite"]');
    expect(region).not.toBeNull();

    rerender(<TextField label="Email" error="Enter a valid email" />);

    expect(document.querySelector('[aria-live="polite"]')).toBe(region);
    expect(region?.textContent).toBe('Enter a valid email');
  });

  it('puts the hint under the field, after the error', () => {
    render(<TextField label="Email" hint="Work address" error="Enter a valid email" />);

    const input = screen.getByLabelText('Email');
    const error = screen.getByText('Enter a valid email');
    const hint = screen.getByText('Work address');
    expect(input.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(error.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('validate', () => {
    it('clears its message when typing makes the value valid, without a new blur', async () => {
      const validate = (value: string) => (value.includes('@') ? undefined : 'Missing @');
      render(<TextField label="Email" validate={validate} />);
      const input = screen.getByLabelText('Email');

      await userEvent.type(input, 'ana');
      await userEvent.tab();
      expect(screen.getByText('Missing @')).toBeTruthy();

      await userEvent.type(input, '@x');

      expect(screen.queryByText('Missing @')).toBeNull();
      expect(input.getAttribute('aria-invalid')).toBeNull();
    });

    it('clears its message once typing makes the value wrong in another way, and shows the new one on blur', async () => {
      const validate = (value: string) =>
        value === '' ? 'Enter your email' : value.includes('@') ? undefined : 'Missing @';
      render(<TextField label="Email" validate={validate} />);
      const input = screen.getByLabelText('Email');

      await userEvent.click(input);
      await userEvent.tab();
      expect(screen.getByText('Enter your email')).toBeTruthy();

      await userEvent.type(input, 'ana');
      expect(screen.queryByText('Enter your email')).toBeNull();
      expect(screen.queryByText('Missing @')).toBeNull();

      await userEvent.tab();
      expect(screen.getByText('Missing @')).toBeTruthy();
    });

    it('never shows a new message while typing', async () => {
      const validate = (value: string) => (value.length > 3 ? 'Too long' : undefined);
      render(<TextField label="Name" validate={validate} />);

      await userEvent.type(screen.getByLabelText('Name'), 'abcdef');

      expect(screen.queryByText('Too long')).toBeNull();
    });

    it('runs when the field is left, not on every key', async () => {
      const validate = vi.fn((value: string) => (value.includes('@') ? undefined : 'Missing @'));
      render(<TextField label="Email" validate={validate} />);

      await userEvent.type(screen.getByLabelText('Email'), 'ana');
      expect(validate).not.toHaveBeenCalled();
      expect(screen.queryByText('Missing @')).toBeNull();

      await userEvent.tab();
      expect(validate).toHaveBeenCalledTimes(1);
      expect(validate).toHaveBeenCalledWith('ana');
      expect(screen.getByText('Missing @')).toBeTruthy();
    });

    it('still runs the onBlur of the caller', async () => {
      const onBlur = vi.fn();
      render(<TextField label="Email" validate={() => undefined} onBlur={onBlur} />);

      await userEvent.click(screen.getByLabelText('Email'));
      await userEvent.tab();

      expect(onBlur).toHaveBeenCalledOnce();
    });

    it('lets the error prop win over its message', async () => {
      render(<TextField label="Email" error="Already taken" validate={() => 'Missing @'} />);

      await userEvent.click(screen.getByLabelText('Email'));
      await userEvent.tab();

      expect(screen.getByText('Already taken')).toBeTruthy();
      expect(screen.queryByText('Missing @')).toBeNull();
    });
  });
});
