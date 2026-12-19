import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import { Icon } from "@/components/Icon";
import { Button, Field } from "@/components/ui";
import {
  signInWithGoogle,
  useGoogleSignInEnabled,
} from "@/lib/googleSignIn";
import {
  authErrorFromUrl,
  isConfigured,
  resetRedirect,
  supabase,
} from "@/lib/supabase";
import { C, R, S, T } from "@/lib/theme";

// Email + password accounts, and "Continue with Google" once the Google provider is on in Supabase
// (docs/google-sign-in.md). Google creates the account on first use, or joins an existing account
// with the same confirmed email. Sign-up needs "Allow new users to sign up" turned on in Supabase
// (Authentication > Sign In / Providers). Every user's data is kept apart by row level security.
export default function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(authErrorFromUrl);
  const google = useGoogleSignInEnabled();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [mode, setMode] = useState<"in" | "up" | "reset">("in");

  async function continueWithGoogle() {
    setGoogleBusy(true);
    setError(null);
    setInfo(null);
    const message = await signInWithGoogle();
    if (message) {
      setError(message);
      setGoogleBusy(false);
    }
    // Otherwise the page is on its way to Google; keep the spinner until it leaves.
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setInfo(null);
    if (mode === "reset") {
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo: resetRedirect },
      );
      if (error) setError(error.message);
      else
        setInfo(
          "If that email has an account, a link is on its way. Open it in Safari on this phone to choose a new password.",
        );
    } else if (mode === "in") {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) setError(error.message);
    } else {
      if (password.length < 8) {
        setBusy(false);
        return setError("Use at least 8 characters for the password.");
      }
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
      });
      if (error)
        setError(
          /not allowed|disabled/i.test(error.message)
            ? "Sign-ups are closed right now."
            : error.message,
        );
      else if (!data.session) {
        setInfo(
          "Check your email and tap the link to confirm your account, then sign in here.",
        );
        setMode("in");
      }
    }
    setBusy(false);
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: C.bg }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View
        style={{ flex: 1, justifyContent: "center", padding: S.xl, gap: S.lg }}
      >
        <View style={{ alignItems: "center", gap: S.sm, marginBottom: S.xl }}>
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              backgroundColor: C.volt,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="dumbbell" size={34} color={C.voltInk} />
          </View>
          <Text style={T.hero}>Gym Pal</Text>
          <Text style={T.dim}>Log it. Plan the next one.</Text>
        </View>
        {!isConfigured && (
          <Text style={{ color: C.danger }}>
            Supabase is not configured. Copy .env.example to .env and fill in
            the project URL and key.
          </Text>
        )}
        {google && mode !== "reset" && (
          <>
            <GoogleButton
              onPress={continueWithGoogle}
              loading={googleBusy}
              disabled={!isConfigured || busy}
            />
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: S.md }}
            >
              <View style={{ flex: 1, height: 1, backgroundColor: C.border }} />
              <Text style={T.dim}>or with email</Text>
              <View style={{ flex: 1, height: 1, backgroundColor: C.border }} />
            </View>
          </>
        )}
        <Field
          placeholder="Email"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
        />
        {mode !== "reset" && (
          <Field
            placeholder="Password"
            secureTextEntry
            autoComplete={mode === "in" ? "current-password" : "new-password"}
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={submit}
          />
        )}
        {error && <Text style={{ color: C.danger }}>{error}</Text>}
        {info && <Text style={{ color: C.volt }}>{info}</Text>}
        <Button
          title={
            mode === "in"
              ? "Sign in"
              : mode === "up"
                ? "Create account"
                : "Send reset link"
          }
          onPress={submit}
          loading={busy}
          disabled={!email || (mode !== "reset" && !password)}
        />
        {mode === "in" && (
          <Pressable
            onPress={() => (setMode("reset"), setError(null), setInfo(null))}
            hitSlop={10}
            style={{ alignItems: "center" }}
          >
            <Text style={[T.dim, { color: C.volt }]}>
              Forgot or never set a password?
            </Text>
          </Pressable>
        )}
        <Pressable
          onPress={() => (
            setMode(mode === "in" ? "up" : "in"),
            setError(null),
            setInfo(null)
          )}
          hitSlop={10}
          style={{ alignItems: "center", padding: S.sm }}
        >
          <Text style={T.dim}>
            {mode === "in" ? "New here? " : "Already have an account? "}
            <Text style={{ color: C.volt, fontWeight: "700" }}>
              {mode === "in" ? "Create an account" : "Sign in"}
            </Text>
          </Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

// Google's standard sign-in button look: white, the four-colour G, "Continue with Google".
function GoogleButton({
  onPress,
  loading,
  disabled,
}: {
  onPress: () => void;
  loading: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        minHeight: 50,
        borderRadius: R.md,
        borderWidth: 1,
        borderColor: "#747775",
        backgroundColor: "#FFFFFF",
        opacity: disabled ? 0.4 : pressed ? 0.85 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator color="#1F1F1F" />
      ) : (
        <>
          <Svg width={20} height={20} viewBox="0 0 48 48">
            <Path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <Path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <Path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <Path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </Svg>
          <Text style={{ color: "#1F1F1F", fontSize: 16, fontWeight: "600" }}>
            Continue with Google
          </Text>
        </>
      )}
    </Pressable>
  );
}
