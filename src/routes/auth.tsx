import { APP_URL, appUrl } from "@/lib/app-url";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PageShell } from "@/components/layout/page-shell";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { uploadWithProgress } from "@/lib/upload";
import { AuthTurnstile, isTurnstileEnabled } from "@/components/auth-turnstile";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Sign in or join — ExpertsTeam Technologies" },
      {
        name: "description",
        content:
          "Create your ExpertsTeam account with email or Google to upload files, watch videos and join the community.",
      },
      { property: "og:title", content: "Sign in or join — ExpertsTeam Technologies" },
      { property: "og:description", content: "Join the ExpertsTeam creator community." },
    ],
  }),
  component: AuthPage,
});

function getPasswordChecks(value: string) {
  return {
    length: value.length >= 12,
    lowercase: /[a-z]/.test(value),
    uppercase: /[A-Z]/.test(value),
    number: /[0-9]/.test(value),
    symbol: /[^A-Za-z0-9]/.test(value),
  };
}

function isStrongPassword(value: string): boolean {
  const checks = getPasswordChecks(value);
  const characterTypes = [checks.lowercase, checks.uppercase, checks.number, checks.symbol].filter(Boolean).length;
  return checks.length && characterTypes >= 3;
}

function AuthPage() {
  const { user } = useAuth();
  const getPostAuthPath = useCallback(() => {
    const requested = new URLSearchParams(window.location.search).get("next");
    if (!requested) return "/dashboard";
    try {
      const target = new URL(requested, window.location.origin);
      return target.origin === window.location.origin
        ? target.pathname + target.search + target.hash
        : "/dashboard";
    } catch {
      return "/dashboard";
    }
  }, []);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [resetCaptchaToken, setResetCaptchaToken] = useState("");
  const [resetCaptchaKey, setResetCaptchaKey] = useState(0);
  const turnstileEnabled = isTurnstileEnabled();
  const [authTab, setAuthTab] = useState<"signin" | "signup">("signin");
  // The address is unknown while the server renders this page.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "signup") setAuthTab("signup");
  }, []);
  const signupFlow = useRef(false);
  const [signupResult, setSignupResult] = useState<{
    email: string;
    needsConfirmation: boolean;
  } | null>(null);

  useEffect(() => {
    if (!user || signupFlow.current) return;
    window.location.replace(getPostAuthPath());
  }, [user, getPostAuthPath]);

  async function sendPasswordReset(): Promise<void> {
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      toast.error("Enter a valid email address first.");
      return;
    }
    if (turnstileEnabled && !resetCaptchaToken) {
      toast.error("Complete the Cloudflare security check first.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: appUrl("/reset-password"),
        ...(resetCaptchaToken ? { captchaToken: resetCaptchaToken } : {}),
      });
      if (error) throw error;
      setResetEmailSent(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send the password reset email.");
    } finally {
      setBusy(false);
      setResetCaptchaToken("");
      setResetCaptchaKey((value) => value + 1);
    }
  }

  async function resendConfirmation(): Promise<void> {
    if (!signupResult?.email) return;
    if (turnstileEnabled && !captchaToken) {
      toast.error("Complete the Cloudflare security check first.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.resend({ type: "signup", email: signupResult.email, options: { emailRedirectTo: appUrl("/auth"), ...(captchaToken ? { captchaToken } : {}) } });
      if (error) throw error;
      toast.success("If confirmation is still required, a new email has been sent.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not resend the confirmation email.");
    } finally {
      setBusy(false);
      setCaptchaToken("");
      setCaptchaResetKey((value) => value + 1);
    }
  }

  async function signIn(): Promise<void> {
    if (turnstileEnabled && !captchaToken) {
      toast.error("Complete the Cloudflare security check first.");
      return;
    }
    setBusy(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password, ...(captchaToken ? { options: { captchaToken } } : {}) });
      if (error) throw error;
      toast.success("Welcome to ExpertsTeam Technologies!");
      window.location.assign(getPostAuthPath());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not sign in. Please try again.");
    } finally {
      setBusy(false);
      setCaptchaToken("");
      setCaptchaResetKey((value) => value + 1);
    }
  }

  async function signUp(): Promise<void> {
    if (!isStrongPassword(password)) {
      toast.error("Use at least 12 characters and a mix of uppercase, lowercase, numbers, and symbols (at least 3 of these 4 types).");
      return;
    }
    if (username.trim().length < 3) {
      toast.error("Pick a username with at least 3 characters.");
      return;
    }
    if (turnstileEnabled && !captchaToken) {
      toast.error("Complete the Cloudflare security check first.");
      return;
    }
    setBusy(true);

    signupFlow.current = true;
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: (() => {
            const returnTo = new URL("/auth", APP_URL);
            returnTo.searchParams.set("next", getPostAuthPath());
            return returnTo.toString();
          })(),
          ...(captchaToken ? { captchaToken } : {}),
          data: {
            username: username.trim(),
            display_name: username.trim(),
            ...(new URLSearchParams(window.location.search).get("ref")?.trim()
              ? { referral_code: new URLSearchParams(window.location.search).get("ref")!.trim().toUpperCase() }
              : {}),
          },
        },
      });
      if (error) throw error;
      if (!data.user) throw new Error("Supabase did not return a new account.");
      if (avatarFile && data.session) {
        try {
          const avatarUrl = await uploadWithProgress({
            file: avatarFile, userId: data.user.id, category: "lesson", onProgress: () => undefined,
          });
          const { error: profileError } = await supabase
            .from("profiles")
            .update({ avatar_url: avatarUrl })
            .eq("id", data.user.id);
          if (profileError) throw profileError;
        } catch (avatarError) {
          toast.error(
            avatarError instanceof Error
              ? "Account created. Add your profile photo later from your profile settings."
              : "Account created. You can add your photo later.",
          );
        }
      }
      setSignupResult({ email: email.trim(), needsConfirmation: !data.session });
    } catch (error) {
      signupFlow.current = false;

      toast.error(
        error instanceof Error ? error.message : "Could not create your account. Please try again.",
      );
    } finally {
      setBusy(false);
      setCaptchaToken("");
      setCaptchaResetKey((value) => value + 1);
    }
  }

  async function google(): Promise<void> {
    setBusy(true);

    try {
      // Supabase sends Google OAuth through the project's configured provider
      // callback: https://btphazswhmkkuuyulqpt.supabase.co/auth/v1/callback.
      // After Supabase validates the Google response, return to our own branded
      // /auth route and let getPostAuthPath safely route the signed-in user.
      const returnTo = new URL("/auth", APP_URL);
      returnTo.searchParams.set("next", getPostAuthPath());
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: returnTo.toString() },
      });
      if (error) throw error;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Google sign-in failed. Please try again.",
      );
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <div className="hero-surface min-h-[80vh] px-4 py-16">
        <Card
          className="animate-rise mx-auto w-full max-w-[384px] p-5 glow-panel"
          style={{ width: "100%", maxWidth: "384px" }}
        >
          <h1 className="font-display text-2xl font-semibold">Welcome to ExpertsTeam Technologies</h1>
          <p className="text-sm text-muted-foreground">
            Create an account to join ExpertsTeam. Admin and creator access are assigned separately.
          </p>

          <Button
            variant="secondary"
            className="mt-4 w-full"
            onClick={() => void google()}
            disabled={busy}
          >
            <svg aria-hidden="true" viewBox="0 0 48 48" className="mr-2 h-5 w-5 shrink-0">
              <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5Z" />
              <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.4-4.8 7.1l7.5 5.8c4.4-4.1 7-10.1 7-17.4Z" />
              <path fill="#FBBC05" d="M10.4 28.7a14.6 14.6 0 0 1 0-9.4l-7.8-6.1a24 24 0 0 0 0 21.6l7.8-6.1Z" />
              <path fill="#34A853" d="M24 48c6.5 0 12-2.1 16-6.1l-7.5-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48Z" />
            </svg>
            Continue with Google
          </Button>

          <div className="my-2 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or use email{" "}
            <span className="h-px flex-1 bg-border" />
          </div>

          <Tabs value={authTab} onValueChange={(value) => setAuthTab(value as "signin" | "signup")}>
            <TabsList className="w-full">
              <TabsTrigger value="signin" className="flex-1">
                Sign in
              </TabsTrigger>
              <TabsTrigger value="signup" className="flex-1">
                Sign up
              </TabsTrigger>
            </TabsList>

            <TabsContent value="signin" className="pt-4">
              <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void signIn(); }}>
              <div className="space-y-2">
                <Label htmlFor="signin-email">Email</Label>
                <Input
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signin-password">Password</Label>
                <Input
                  id="signin-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="flex justify-end -mt-2">
                <Button type="button" variant="link" className="h-auto px-0 text-xs" onClick={() => { setResetEmailSent(false); setForgotPasswordOpen(true); }}>Forgot password?</Button>
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                Sign in
              </Button>
              </form>
            </TabsContent>

            <TabsContent value="signup" className="pt-4">
              <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void signUp(); }}>
              <div className="space-y-2">
                <Label htmlFor="signup-username">Username</Label>
                <Input
                  id="signup-username"
                  autoComplete="username"
                  minLength={3}
                  required
                  maxLength={24}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signup-email">Email</Label>
                <Input
                  id="signup-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signup-password">Password</Label>
                <Input
                  id="signup-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                {password.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-border/70 bg-secondary/20 p-2 text-xs">
                    <p className={isStrongPassword(password) ? "font-medium text-emerald-500" : "text-muted-foreground"}>
                      {isStrongPassword(password) ? "Strong password" : "Use at least 12 characters and meet 3 of the 4 character-type checks"}
                    </p>
                    {Object.entries(getPasswordChecks(password)).map(([key, passed]) => (
                      <p key={key} className={passed ? "text-emerald-500" : "text-muted-foreground"}>
                        {passed ? "✓" : "○"} {key === "length" ? "At least 12 characters" : key === "lowercase" ? "Lowercase letter" : key === "uppercase" ? "Uppercase letter" : key === "number" ? "Number" : "Symbol"}
                      </p>
                    ))}
                  </div>
                )}
              </div>
              <div className="space-y-2 rounded-xl border border-border/70 bg-secondary/30 p-3">
                <Label htmlFor="signup-avatar">
                  Profile photo{" "}
                  <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <input
                  id="signup-avatar"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    if (selected && selected.size > 5 * 1024 * 1024) {
                      toast.error("Choose a profile photo smaller than 5 MB.");
                      event.target.value = "";
                      return;
                    }
                    setAvatarFile(selected);
                  }}
                  className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-xs file:font-semibold file:text-primary-foreground"
                />
                <p className="text-xs text-muted-foreground">
                  {avatarFile
                    ? avatarFile.name
                    : "Add a photo now, or skip and add one later from your profile."}
                </p>
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                Create account
              </Button>
              </form>
            </TabsContent>
          </Tabs>
          <AuthTurnstile onToken={setCaptchaToken} resetKey={captchaResetKey} />
        </Card>
      </div>
      <Dialog
        open={!!signupResult}
        onOpenChange={(open) => {
          if (!open) {
            const shouldContinueToDestination = !signupResult?.needsConfirmation;
            setSignupResult(null);
            signupFlow.current = false;

            if (shouldContinueToDestination) window.location.replace(getPostAuthPath());
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {signupResult?.needsConfirmation ? "Check your email" : "Your account is ready!"}
            </DialogTitle>
            <DialogDescription>
              {signupResult?.needsConfirmation
                ? `We created your account. Follow the confirmation link sent to ${signupResult.email} to finish signing in.`
                : "Your ExpertsTeam account was created successfully. You can now explore your dashboard."}
            </DialogDescription>
          </DialogHeader>
          <Button
            className="w-full sm:w-auto"
            onClick={() => {
              const shouldContinueToDestination = !signupResult?.needsConfirmation;
              setSignupResult(null);
              signupFlow.current = false;

              if (shouldContinueToDestination) window.location.replace(getPostAuthPath());
            }}
          >
            {signupResult?.needsConfirmation ? "Back to sign in" : "Continue to ExpertsTeam"}
          </Button>
          {signupResult?.needsConfirmation && (
            <Button type="button" variant="outline" className="w-full" onClick={() => void resendConfirmation()} disabled={busy}>
              Resend confirmation email
            </Button>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={forgotPasswordOpen} onOpenChange={setForgotPasswordOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reset your password</DialogTitle>
            <DialogDescription>
              {resetEmailSent
                ? "If an account exists for this email, a password reset link has been sent. Check your inbox and spam folder."
                : "Enter your account email and we’ll send you a secure password reset link."}
            </DialogDescription>
          </DialogHeader>
          {!resetEmailSent ? (
            <div className="space-y-3">
              <AuthTurnstile onToken={setResetCaptchaToken} resetKey={resetCaptchaKey} />
              <div className="space-y-2">
                <Label htmlFor="reset-email">Email address</Label>
                <Input id="reset-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              <Button className="w-full" onClick={() => void sendPasswordReset()} disabled={busy}>
                {busy ? "Sending..." : "Send reset link"}
              </Button>
            </div>
          ) : (
            <Button className="w-full" onClick={() => setForgotPasswordOpen(false)}>Back to sign in</Button>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
