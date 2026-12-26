import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";

import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex, nofollow" },
      { title: "Reset your password — ExpertsTeam Technologies" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { session, loading, passwordRecovery } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // A normal cached login session is not enough. Supabase must explicitly emit
  // PASSWORD_RECOVERY after validating the one-time email recovery link.
  const recoveryUserId = session?.user.id ?? null;
  const hasVerifiedRecovery = Boolean(recoveryUserId && passwordRecovery === true);

  async function updatePassword(): Promise<void> {
    if (!hasVerifiedRecovery) {
      toast.error("Open the latest password reset link sent to your email.");
      return;
    }
    if (password.length < 8) {
      toast.error("Use at least 8 characters for your new password.");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("The passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      // Re-check the active Supabase session immediately before changing the
      // password; updateUser is authorized by the recovery session's access token.
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !data.session || data.session.user.id !== recoveryUserId) {
        throw new Error("Your password reset session is no longer valid. Request a fresh email link.");
      }
      if (passwordRecovery !== true) {
        throw new Error("This is not an active password recovery session. Request a fresh email link.");
      }

      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      toast.success("Your password has been updated. Please sign in with your new password.");
      await supabase.auth.signOut();
      window.location.replace("/auth");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not update your password. Request a new reset link.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <div className="hero-surface flex min-h-[75vh] items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md space-y-5 p-6 glow-panel">
          <div>
            <h1 className="font-display text-2xl font-semibold">Choose a new password</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Your email reset link verifies your identity. Choose a new password you do not use on other websites.
            </p>
          </div>
          {loading || passwordRecovery === null ? (
            <p className="text-sm text-muted-foreground">Verifying your secure email reset link…</p>
          ) : hasVerifiedRecovery ? (
            <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void updatePassword(); }}>
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input id="new-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm new password</Label>
                <Input id="confirm-password" type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Updating password…" : "Update password"}
              </Button>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                This reset link is invalid, expired, or already used. Request a fresh password reset email to continue.
              </p>
              <Button className="w-full" onClick={() => window.location.replace("/auth")}>Return to sign in</Button>
            </div>
          )}
        </Card>
      </div>
    </PageShell>
  );
}
