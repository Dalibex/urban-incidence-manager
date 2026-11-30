import { describe, expect, it } from 'vitest';

import { messageWhileTyping } from './field-message';

describe('messageWhileTyping', () => {
  it('keeps the message shown while it still applies', () => {
    expect(messageWhileTyping('Enter your email.', 'Enter your email.')).toBe('Enter your email.');
  });

  it('drops it once the value is right', () => {
    expect(messageWhileTyping('Enter your email.', undefined)).toBeUndefined();
  });

  it('drops it once the value is wrong in another way, without showing the new message', () => {
    expect(
      messageWhileTyping('Enter your email.', 'Enter an email such as name@example.com.'),
    ).toBeUndefined();
  });

  it('shows nothing new when no message was shown', () => {
    expect(messageWhileTyping(undefined, 'Enter your email.')).toBeUndefined();
  });
});
