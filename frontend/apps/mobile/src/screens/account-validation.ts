// Lenient on purpose: the server's @Email decides what is a valid address, and this check must
// never reject one it accepts. It only catches what is obviously not an email. Quoted local parts
// with spaces ("john doe"@example.com), which @Email accepts, are deliberately not supported.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/;

const NAME_MAX_LENGTH = 100;
const PASSWORD_MIN_LENGTH = 8;
// bcrypt reads 72 bytes, and a letter such as "ñ" takes two of them.
const PASSWORD_MAX_BYTES = 72;

// Length in code points, as the server counts characters, not UTF-16 units.
function length(text: string) {
  return [...text].length;
}

/** For sign-in, where the server decides whether the address is a real one. */
export function requiredEmailError(email: string): string | undefined {
  return email.trim() === '' ? 'Enter your email.' : undefined;
}

export function emailError(email: string): string | undefined {
  const trimmed = email.trim();
  if (trimmed === '') {
    return 'Enter your email.';
  }
  return EMAIL_SHAPE.test(trimmed) ? undefined : 'Enter an email such as name@example.com.';
}

export function signInPasswordError(password: string): string | undefined {
  return password === '' ? 'Enter your password.' : undefined;
}

export function nameError(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed === '') {
    return 'Enter your name.';
  }
  return length(trimmed) > NAME_MAX_LENGTH
    ? `Use at most ${NAME_MAX_LENGTH} characters.`
    : undefined;
}

export function signUpPasswordError(password: string): string | undefined {
  if (length(password) < PASSWORD_MIN_LENGTH) {
    return `Enter a password of at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  return new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES
    ? 'The password is too long. Use a shorter one.'
    : undefined;
}
