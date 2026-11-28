"use client";

import { Loader2, MailCheck } from "lucide-react";
import { useState } from "react";
import { useAppLocale } from "@/components/app-locale-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { REAUTH_OTP_LENGTH } from "@/lib/auth/reauth-otp";

async function readError(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error;
  } catch {
    return undefined;
  }
}

export function VerifyEmailCard({
  email,
  onVerified,
}: {
  email: string;
  onVerified: () => void;
}) {
  const { t } = useAppLocale();
  const { toast } = useToast();
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [code, setCode] = useState("");

  const sendCode = async () => {
    setSending(true);
    try {
      const res = await fetch("/api/auth/send-verification", { method: "POST" });
      if (!res.ok) {
        toast({
          title: t("portal.verify.sendFailed"),
          description: await readError(res),
          variant: "destructive",
        });
        return;
      }
      setSent(true);
    } finally {
      setSending(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== REAUTH_OTP_LENGTH) return;
    setVerifying(true);
    try {
      const res = await fetch("/api/student/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nonce: code }),
      });
      if (!res.ok) {
        toast({
          title: t("portal.verify.failed"),
          description: await readError(res),
          variant: "destructive",
        });
        return;
      }
      onVerified();
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader className="text-center">
        <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <MailCheck className="h-6 w-6 text-primary" />
        </div>
        <CardTitle className="font-heading text-xl">{t("portal.verify.title")}</CardTitle>
        <CardDescription>{t("portal.verify.body", { email })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {sent && (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-center text-xs text-muted-foreground">
            {t("portal.verify.sent", { email })}
          </p>
        )}
        {sent ? (
          <form onSubmit={verify} className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="portal-otp">{t("portal.verify.codeLabel")}</Label>
              <Input
                id="portal-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={REAUTH_OTP_LENGTH}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                className="text-center font-mono text-lg tracking-[0.4em]"
                autoFocus
              />
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={verifying || code.length !== REAUTH_OTP_LENGTH}
            >
              {verifying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("portal.verify.submit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={sendCode}
              disabled={sending}
            >
              {t("portal.verify.resend")}
            </Button>
          </form>
        ) : (
          <Button className="w-full" onClick={sendCode} disabled={sending}>
            {sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("portal.verify.send")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
