import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import type { z } from "zod";
import { LoginRequest } from "#shared/auth.js";
import { useAuth } from "@/auth/AuthProvider";
import { FormField } from "@/components/FormField";
import { PageShell } from "@/components/PageShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError, apiFetch } from "@/lib/api";

const MESSAGES: Record<string, string> = {
  invalid_credentials: "E-Mail oder Passwort falsch.",
  email_not_verified: "Bitte bestätige zuerst deine E-Mail-Adresse.",
  rate_limited: "Zu viele Versuche, bitte später erneut.",
  network_error: "Der Server ist nicht erreichbar.",
};

export const RESEND_SENT =
  "Falls ein unbestätigtes Konto zu dieser Adresse existiert, haben wir dir einen neuen Link geschickt. Bitte schau auch im Spam-Ordner nach.";
const RESEND_COOLDOWN_MS = 60_000;

/** „Link erneut senden“ after email_not_verified (story 84826ba9). */
function ResendVerification({ email }: { email: string }) {
  const [status, setStatus] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);

  useEffect(() => {
    if (!coolingDown) return;
    const timer = setTimeout(() => setCoolingDown(false), RESEND_COOLDOWN_MS);
    return () => clearTimeout(timer);
  }, [coolingDown]);

  const resend = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await apiFetch("/auth/resend-verification", {
        method: "POST",
        body: { email },
      });
      setFailed(false);
      setStatus(RESEND_SENT);
      setCoolingDown(true);
    } catch (e) {
      setFailed(true);
      setStatus(
        e instanceof ApiError && e.code === "rate_limited"
          ? "Zu viele Versuche, bitte später erneut."
          : "Der Link konnte nicht gesendet werden. Bitte erneut versuchen.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={busy || coolingDown}
        onClick={resend}
      >
        {busy ? "Wird gesendet …" : "Link erneut senden"}
      </Button>
      {status && (
        <p
          role="status"
          className={failed ? "text-sm text-destructive" : "text-sm"}
        >
          {status}
        </p>
      )}
    </div>
  );
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const form = useForm<
    z.input<typeof LoginRequest>,
    unknown,
    z.output<typeof LoginRequest>
  >({
    resolver: zodResolver(LoginRequest),
    defaultValues: { email: "", password: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ email, password }) => {
    setError(null);
    setUnverified(null);
    try {
      await login(email, password);
      navigate("/");
    } catch (e) {
      if (e instanceof ApiError && e.code === "email_not_verified")
        setUnverified(email);
      setError(
        (e instanceof ApiError && MESSAGES[e.code]) ||
          "Anmeldung fehlgeschlagen. Bitte erneut versuchen.",
      );
    }
  });

  return (
    <PageShell>
      <Card className="mx-auto w-full max-w-sm">
        <CardHeader>
          <CardTitle>Anmelden</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} noValidate className="grid gap-4">
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {unverified && <ResendVerification email={unverified} />}
            <FormField
              id="email"
              label="E-Mail"
              type="email"
              autoComplete="email"
              error={
                errors.email && "Bitte gib eine gültige E-Mail-Adresse ein."
              }
              {...form.register("email")}
            />
            <FormField
              id="password"
              label="Passwort"
              type="password"
              autoComplete="current-password"
              error={errors.password && "Bitte gib dein Passwort ein."}
              {...form.register("password")}
            />
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Anmeldung läuft …" : "Anmelden"}
            </Button>
            <p className="text-sm text-muted-foreground">
              Noch kein Konto?{" "}
              <Link to="/signup" className="underline underline-offset-4">
                Registrieren
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>
    </PageShell>
  );
}
