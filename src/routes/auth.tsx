import { APP_URL } from "@/lib/app-url";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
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

function AuthPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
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
  const [primaryGoal, setPrimaryGoal] = useState("");
  const [experienceLevel, setExperienceLevel] = useState("");
  const [assistanceStyle, setAssistanceStyle] = useState("");
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [authTab, setAuthTab] = useState<"signin" | "signup">("signin");
  const signupFlow = useRef(false);
  const [signupResult, setSignupResult] = useState<{
    email: string;
    needsConfirmation: boolean;
  } | null>(null);

  useEffect(() => {
    if (!user || signupFlow.current) return;
    const onboarding = user.user_metadata?.onboarding;
    if (
      !onboarding ||
      typeof onboarding !== "object" ||
      !("primary_goal" in onboarding) ||
      !("experience_level" in onboarding) ||
      !("assistance_style" in onboarding)
    ) {
      setNeedsOnboarding(true);
      return;
    }
    window.location.replace(getPostAuthPath());
  }, [user, navigate, getPostAuthPath]);

  async function completeOnboarding(): Promise<void> {
    if (!primaryGoal || !experienceLevel || !assistanceStyle) {
      toast.error("Please answer all three quick questions.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({
        data: {
          onboarding: {
            primary_goal: primaryGoal,
            experience_level: experienceLevel,
            assistance_style: assistanceStyle,
            completed_at: new Date().toISOString(),
          },
        },
      });
      if (error) throw error;
      setNeedsOnboarding(false);
      window.location.replace(getPostAuthPath());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save your preferences. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function signIn(): Promise<void> {
    setBusy(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      toast.success("Welcome to ExpertsTeam Technologies!");
      window.location.assign(getPostAuthPath());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function signUp(): Promise<void> {
    if (password.length < 6) {
      toast.error("Use at least 6 characters for your password.");
      return;
    }
    if (username.trim().length < 3) {
      toast.error("Pick a username with at least 3 characters.");
      return;
    }
    if (!primaryGoal || !experienceLevel || !assistanceStyle) {
      toast.error("Please answer the three quick questions so we can personalize ExpertsTeam.");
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
            const returnTo = new URL("/auth", window.location.origin);
            returnTo.searchParams.set("next", getPostAuthPath());
            return returnTo.toString();
          })(),
          data: {
            username: username.trim(),
            display_name: username.trim(),
            onboarding: {
              primary_goal: primaryGoal,
              experience_level: experienceLevel,
              assistance_style: assistanceStyle,
              completed_at: new Date().toISOString(),
            },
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
          className="animate-rise mx-auto w-full max-w-[320px] p-5 glow-panel"
          style={{ width: "100%", maxWidth: "320px" }}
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

            <TabsContent value="signin" className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="signin-email">Email</Label>
                <Input
                  id="signin-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signin-password">Password</Label>
                <Input
                  id="signin-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <Button className="w-full" onClick={() => void signIn()} disabled={busy}>
                Sign in
              </Button>
            </TabsContent>

            <TabsContent value="signup" className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="signup-username">Username</Label>
                <Input
                  id="signup-username"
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
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="signup-password">Password</Label>
                <Input
                  id="signup-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
                <div>
                  <p className="text-sm font-semibold">Make ExpertsTeam yours</p>
                  <p className="text-xs text-muted-foreground">Three quick questions to personalize your experience.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-goal">1. What brings you here?</Label>
                  <select id="signup-goal" required value={primaryGoal} onChange={(event) => setPrimaryGoal(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Choose one</option>
                    <option value="build_apps">Build websites and apps</option>
                    <option value="learn">Learn coding and technology</option>
                    <option value="create">Create content and grow a community</option>
                    <option value="earn">Complete tasks and earn rewards</option>
                    <option value="explore">Explore AI and digital tools</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-experience">2. Your experience level?</Label>
                  <select id="signup-experience" required value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Choose one</option>
                    <option value="beginner">I'm just starting</option>
                    <option value="intermediate">I know the basics</option>
                    <option value="advanced">I'm experienced</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-assistance">3. How would you like ExpertsTeam to help?</Label>
                  <select id="signup-assistance" required value={assistanceStyle} onChange={(event) => setAssistanceStyle(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value="">Choose one</option>
                    <option value="step_by_step">Guide me step by step</option>
                    <option value="build_for_me">Build it for me</option>
                    <option value="learn_while_building">Teach me while we build</option>
                  </select>
                </div>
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
              <Button className="w-full" onClick={() => void signUp()} disabled={busy}>
                Create account
              </Button>
            </TabsContent>
          </Tabs>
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
        </DialogContent>
      </Dialog>
      <Dialog
        open={needsOnboarding}
        onOpenChange={(open) => {
          if (open) setNeedsOnboarding(true);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Welcome to ExpertsTeam Technologies</DialogTitle>
            <DialogDescription>Answer three quick questions so we can personalize your experience.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="welcome-goal">1. What brings you here?</Label>
              <select id="welcome-goal" value={primaryGoal} onChange={(event) => setPrimaryGoal(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose one</option>
                <option value="build_apps">Build websites and apps</option>
                <option value="learn">Learn coding and technology</option>
                <option value="create">Create content and grow a community</option>
                <option value="earn">Complete tasks and earn rewards</option>
                <option value="explore">Explore AI and digital tools</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="welcome-experience">2. Your experience level?</Label>
              <select id="welcome-experience" value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose one</option>
                <option value="beginner">I'm just starting</option>
                <option value="intermediate">I know the basics</option>
                <option value="advanced">I'm experienced</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="welcome-assistance">3. How would you like ExpertsTeam to help?</Label>
              <select id="welcome-assistance" value={assistanceStyle} onChange={(event) => setAssistanceStyle(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose one</option>
                <option value="step_by_step">Guide me step by step</option>
                <option value="build_for_me">Build it for me</option>
                <option value="learn_while_building">Teach me while we build</option>
              </select>
            </div>
          </div>
          <Button className="w-full" onClick={() => void completeOnboarding()} disabled={busy}>
            {busy ? "Saving..." : "Continue to ExpertsTeam"}
          </Button>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
