import {
  emailError,
  nameError,
  requiredEmailError,
  signInPasswordError,
  signUpPasswordError,
} from './account-validation';

const PASSWORD_TOO_SHORT = 'Enter a password of at least 8 characters.';
const PASSWORD_TOO_LONG = 'The password is too long. Use a shorter one.';
const NAME_TOO_LONG = 'Use at most 100 characters.';

describe('requiredEmailError', () => {
  it.each(['', '   ', '\t\n'])('asks for the email when it is blank (%j)', (email) => {
    expect(requiredEmailError(email)).toBe('Enter your email.');
  });

  it('leaves the shape to the server', () => {
    expect(requiredEmailError('not an email')).toBeUndefined();
  });
});

describe('emailError', () => {
  it.each(['', '   '])('asks for the email when it is blank (%j)', (email) => {
    expect(emailError(email)).toBe('Enter your email.');
  });

  it.each(['abc', 'a b@c', 'a@', '@b', 'a@@b'])('rejects %j', (email) => {
    expect(emailError(email)).toBe('Enter an email such as name@example.com.');
  });

  it.each(['a@b', '  lucia.martin@example.com  ', 'a+tag@sub.example.com'])(
    'accepts %j',
    (email) => {
      expect(emailError(email)).toBeUndefined();
    },
  );
});

describe('signInPasswordError', () => {
  it('asks for the password when it is empty', () => {
    expect(signInPasswordError('')).toBe('Enter your password.');
  });

  it('accepts a password of any length, spaces included', () => {
    expect(signInPasswordError(' ')).toBeUndefined();
    expect(signInPasswordError('x')).toBeUndefined();
  });
});

describe('nameError', () => {
  it.each(['', '   '])('asks for the name when it is blank (%j)', (name) => {
    expect(nameError(name)).toBe('Enter your name.');
  });

  it('accepts exactly 100 characters', () => {
    expect(nameError('a'.repeat(100))).toBeUndefined();
  });

  it('rejects 101 characters', () => {
    expect(nameError('a'.repeat(101))).toBe(NAME_TOO_LONG);
  });

  it('does not count the spaces around the name', () => {
    expect(nameError(`  ${'a'.repeat(100)}  `)).toBeUndefined();
  });

  it('counts an emoji as one character', () => {
    expect(nameError('😀'.repeat(100))).toBeUndefined();
    expect(nameError('😀'.repeat(101))).toBe(NAME_TOO_LONG);
  });
});

describe('signUpPasswordError', () => {
  it('rejects 7 characters', () => {
    expect(signUpPasswordError('1234567')).toBe(PASSWORD_TOO_SHORT);
  });

  it('accepts 8 characters', () => {
    expect(signUpPasswordError('12345678')).toBeUndefined();
  });

  it('rejects an empty password', () => {
    expect(signUpPasswordError('')).toBe(PASSWORD_TOO_SHORT);
  });

  it('takes the password as typed, spaces included', () => {
    expect(signUpPasswordError('       a')).toBeUndefined();
    expect(signUpPasswordError('   a   ')).toBe(PASSWORD_TOO_SHORT);
  });

  it('accepts 72 bytes and rejects 73', () => {
    expect(signUpPasswordError('a'.repeat(72))).toBeUndefined();
    expect(signUpPasswordError('a'.repeat(73))).toBe(PASSWORD_TOO_LONG);
  });

  it('counts the bytes, not the characters: 36 two-byte characters pass, 37 do not', () => {
    expect(signUpPasswordError('ñ'.repeat(36))).toBeUndefined();
    expect(signUpPasswordError('ñ'.repeat(37))).toBe(PASSWORD_TOO_LONG);
  });

  it('counts an emoji as one character', () => {
    expect(signUpPasswordError('😀'.repeat(7))).toBe(PASSWORD_TOO_SHORT);
    expect(signUpPasswordError('😀'.repeat(8))).toBeUndefined();
  });
});
