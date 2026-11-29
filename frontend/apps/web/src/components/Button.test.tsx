import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button';
import { movementOutsideNoPreference, readStylesheet } from './css-motion';

describe('Button', () => {
  it('calls onPress when pressed', async () => {
    const onPress = vi.fn();
    render(<Button label="Validate incident" onPress={onPress} />);

    await userEvent.click(screen.getByRole('button', { name: 'Validate incident' }));

    expect(onPress).toHaveBeenCalledOnce();
  });

  it('is a button that does not submit a form unless asked', () => {
    render(<Button label="Save" />);

    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('type', 'button');
  });

  describe('while loading', () => {
    it('is busy, shows the loading label and keeps the label as its name', () => {
      render(<Button label="Sign in" loading loadingLabel="Signing in…" onPress={vi.fn()} />);

      const button = screen.getByRole('button', { name: 'Sign in' });
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.textContent).toContain('Signing in…');
    });

    it('does nothing on a second press', async () => {
      const onPress = vi.fn();
      render(<Button label="Sign in" loadingLabel="Signing in…" loading onPress={onPress} />);

      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      expect(onPress).not.toHaveBeenCalled();
    });

    it('does not submit its form', async () => {
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
      render(
        <form onSubmit={onSubmit}>
          <Button label="Sign in" type="submit" loadingLabel="Signing in…" loading />
        </form>,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('submits its form when it is not loading', async () => {
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
      render(
        <form onSubmit={onSubmit}>
          <Button label="Sign in" type="submit" />
        </form>,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

      expect(onSubmit).toHaveBeenCalledOnce();
    });
  });

  describe('when disabled with a reason', () => {
    it('describes the button with the reason, and does not call onPress', async () => {
      const onPress = vi.fn();
      render(
        <Button
          label="Assign"
          disabled
          disabledReason="Pick a technician first"
          onPress={onPress}
        />,
      );

      const button = screen.getByRole('button', { name: 'Assign' });
      await userEvent.click(button);

      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button).toHaveProperty('disabled', false);
      expect(
        screen.getByRole('button', { name: 'Assign', description: 'Pick a technician first' }),
      ).toBe(button);
      expect(onPress).not.toHaveBeenCalled();
    });

    it('stays focusable', async () => {
      render(<Button label="Assign" disabled />);

      await userEvent.tab();

      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Assign' }));
    });
  });

  it('stays pressable when it has a reason but is not disabled', async () => {
    const onPress = vi.fn();
    render(<Button label="Assign" disabledReason="Pick a technician first" onPress={onPress} />);

    const button = screen.getByRole('button', { name: 'Assign' });
    await userEvent.click(button);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText('Pick a technician first')).toBeNull();
  });

  it('shows no reason when it is empty', () => {
    render(<Button label="Assign" disabled disabledReason="" />);

    expect(
      screen.getByRole('button', { name: 'Assign' }).getAttribute('aria-describedby'),
    ).toBeNull();
  });

  it('moves only when the user has no preference for reduced motion', () => {
    expect(movementOutsideNoPreference(readStylesheet('Button.module.css'))).toEqual([]);
  });
});
