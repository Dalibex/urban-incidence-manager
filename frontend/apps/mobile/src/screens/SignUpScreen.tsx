import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { TextField } from '../components/TextField';
import type { AuthStackParamList } from '../navigation/AuthStack';
import { UNEXPECTED_ERROR, signUpMessage } from '../session/messages';
import { useSession } from '../session/SessionContext';
import { emailError, nameError, signUpPasswordError } from './account-validation';
import { screenStyles } from './styles';

type Props = NativeStackScreenProps<AuthStackParamList, 'SignUp'>;

/** Citizens sign up here; staff accounts are created by an administrator. */
export function SignUpScreen({ navigation }: Props) {
  const { signUp, signIn } = useSession();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameFieldError, setNameFieldError] = useState<string | undefined>();
  const [emailFieldError, setEmailFieldError] = useState<string | undefined>();
  const [passwordFieldError, setPasswordFieldError] = useState<string | undefined>();
  // A ref, not the state: two events in the same frame both see the same render's state.
  const inFlight = useRef(false);
  const nameInput = useRef<TextInputInstance>(null);
  const emailInput = useRef<TextInputInstance>(null);
  const passwordInput = useRef<TextInputInstance>(null);

  async function submit() {
    if (inFlight.current) {
      return;
    }
    const nameProblem = nameError(name);
    const emailProblem = emailError(email);
    const passwordProblem = signUpPasswordError(password);
    setNameFieldError(nameProblem);
    setEmailFieldError(emailProblem);
    setPasswordFieldError(passwordProblem);
    // The server stays the authority, but a field that is obviously wrong is not worth a request.
    if (nameProblem) {
      nameInput.current?.focus();
      return;
    }
    if (emailProblem) {
      emailInput.current?.focus();
      return;
    }
    if (passwordProblem) {
      passwordInput.current?.focus();
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const credentials = { email: email.trim(), password };
      const account = await signUp({ name: name.trim(), ...credentials });
      if (!account.ok) {
        setError(signUpMessage(account.failure));
        return;
      }
      // The account exists now. If signing in fails, retrying the sign-up would only answer
      // EMAIL_ALREADY_EXISTS, so send the user to sign in instead.
      const session = await signIn(credentials);
      if (!session.ok) {
        navigation.replace('SignIn', { notice: 'Your account is ready. Sign in to continue.' });
      }
    } catch (unexpected) {
      console.error(unexpected);
      setError(UNEXPECTED_ERROR);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView style={screenStyles.flex} behavior="padding">
      {/* The native header covers the top edge. */}
      <SafeAreaView style={screenStyles.flex} edges={['bottom', 'left', 'right']}>
        <ScrollView contentContainerStyle={screenStyles.form} keyboardShouldPersistTaps="handled">
          <FormMessage message={error} />
          <TextField
            ref={nameInput}
            label="Full name"
            hint="Staff see it on the incidents you report."
            required
            value={name}
            error={nameFieldError}
            validate={nameError}
            onBlur={() => setNameFieldError(undefined)}
            onChangeText={(text) => {
              setName(text);
              if (nameError(text) !== nameFieldError) {
                setNameFieldError(undefined);
              }
            }}
            autoComplete="name"
            textContentType="name"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => emailInput.current?.focus()}
          />
          <TextField
            ref={emailInput}
            label="Email"
            required
            value={email}
            error={emailFieldError}
            validate={emailError}
            onBlur={() => setEmailFieldError(undefined)}
            onChangeText={(text) => {
              setEmail(text);
              if (emailError(text) !== emailFieldError) {
                setEmailFieldError(undefined);
              }
            }}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => passwordInput.current?.focus()}
          />
          <TextField
            ref={passwordInput}
            label="Password"
            hint="At least 8 characters."
            required
            value={password}
            error={passwordFieldError}
            validate={signUpPasswordError}
            onBlur={() => setPasswordFieldError(undefined)}
            onChangeText={(text) => {
              setPassword(text);
              if (signUpPasswordError(text) !== passwordFieldError) {
                setPasswordFieldError(undefined);
              }
            }}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          <Button
            label="Create account"
            loading={submitting}
            loadingLabel="Creating account…"
            onPress={() => void submit()}
          />
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}
