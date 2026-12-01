import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FormMessage } from './FormMessage';

describe('FormMessage', () => {
  it('keeps an empty polite region without a message, so a later message is read', () => {
    const { rerender } = render(<FormMessage message={null} />);
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');

    rerender(<FormMessage message="The code is wrong" />);

    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toContain('The code is wrong');
  });

  it.each(['error', 'info', 'success'] as const)(
    'is a polite status for %s, never an alert',
    (tone) => {
      render(<FormMessage message="Saved" tone={tone} />);

      expect(screen.getByRole('status').textContent).toContain('Saved');
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('is an error by default', () => {
    render(<FormMessage message="The code is wrong" />);

    expect(screen.getByRole('status').textContent).toContain('Error:');
  });

  it('tells the tone with a word, not only with color', () => {
    const { rerender } = render(<FormMessage message="Saved" tone="error" />);
    const error = screen.getByRole('status').textContent;
    rerender(<FormMessage message="Saved" tone="success" />);
    const success = screen.getByRole('status').textContent;
    rerender(<FormMessage message="Saved" tone="info" />);
    const info = screen.getByRole('status').textContent;

    expect(new Set([error, success, info]).size).toBe(3);
  });
});
