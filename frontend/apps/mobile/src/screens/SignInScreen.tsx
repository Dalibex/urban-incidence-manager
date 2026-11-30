import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { FormMessage } from '../components/FormMessage';
import { TextField } from '../components/TextField';
import type { AuthStackParamList } from '../navigation/AuthStack';
import { UNEXPECTED_ERROR, signInMessage } from '../session/messages';
import { useSession } from '../session/SessionContext';
import { requiredEmailError, signInPasswordError } from './account-validation';
import { QuickSignIn } from './QuickSignIn';
import { screenStyles } from './styles';

type Props = NativeStackScreenProps<AuthStackParamList, 'SignIn'>;

/** The button that started the request: it shows the loading state and the other one is off. */
type SignInPath = 'form' | 'quick';

export function SignInScreen({ navigation, route }: Props) {
  const { expired, signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signingInWith, setSigningInWith] = useState<SignInPath | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailFieldError, setEmailFieldError] = useState<string | undefined>();
  const [passwordFieldError, setPasswordFieldError] = useState<string | undefined>();
  // A ref, not the state: two events in the same frame both see the same render's state.
  const inFlight = useRef(false);
  const emailInput = useRef<TextInputInstance>(null);
  const passwordInput = useRef<TextInputInstance>(null);

  // The form and the quick sign-in share this path, so one guard stops any second request.
  async function signInWith(path: SignInPath, credentials: { email: string; password: string }) {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSigningInWith(path);
    setError(null);
    try {
      const result = await signIn(credentials);
      // On success the session changes and the navigator swaps to the tabs.
      if (!result.ok) {
        setError(signInMessage(result.failure));
      }
    } catch (unexpected) {
      // A bug or a storage failure, not a user mistake: log it and let the user retry.
      console.error(unexpected);
      setError(UNEXPECTED_ERROR);
    } finally {
      inFlight.current = false;
      setSigningInWith(null);
    }
  }

  function submit() {
    // While a sign-in runs, a second submit would only show field errors for nothing.
    if (inFlight.current) {
      return;
    }
    const emailProblem = requiredEmailError(email);
    const passwordProblem = signInPasswordError(password);
    setEmailFieldError(emailProblem);
    setPasswordFieldError(passwordProblem);
    // The server stays the authority, but a field that is obviously wrong is not worth a request.
    if (emailProblem) {
      emailInput.current?.focus();
      return;
    }
    if (passwordProblem) {
      passwordInput.current?.focus();
      return;
    }
    void signInWith('form', { email: email.trim(), password });
  }

  const notice =
    route.params?.notice ?? (expired ? 'Your session has expired. Sign in again.' : null);

  return (
    <KeyboardAvoidingView style={screenStyles.flex} behavior="padding">
      {/* The native header covers the top edge. */}
      <SafeAreaView style={screenStyles.flex} edges={['bottom', 'left', 'right']}>
        <ScrollView contentContainerStyle={screenStyles.form} keyboardShouldPersistTaps="handled">
          <FormMessage message={error ?? notice} tone={error ? 'error' : 'info'} />
          <TextField
            ref={emailInput}
            label="Email"
            required
            value={email}
            error={emailFieldError}
            validate={requiredEmailError}
            onBlur={() => setEmailFieldError(undefined)}
            onChangeText={(text) => {
              setEmail(text);
              if (requiredEmailError(text) !== emailFieldError) {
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
            required
            value={password}
            error={passwordFieldError}
            validate={signInPasswordError}
            onBlur={() => setPasswordFieldError(undefined)}
            onChangeText={(text) => {
              setPassword(text);
              if (signInPasswordError(text) !== passwordFieldError) {
                setPasswordFieldError(undefined);
              }
            }}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />
          <Button
            label="Sign in"
            loading={signingInWith === 'form'}
            loadingLabel="Signing in…"
            disabled={signingInWith === 'quick'}
            onPress={submit}
          />
          <Button
            label="Create an account"
            variant="link"
            onPress={() => navigation.navigate('SignUp')}
          />
          <QuickSignIn
            onSignIn={(credentials) => void signInWith('quick', credentials)}
            loading={signingInWith === 'quick'}
            disabled={signingInWith === 'form'}
          />
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}
