const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export type RenderedMail = { subject: string; text: string; html: string };

/** Verification mail (story 84826ba9): plain text plus simple inline-styled HTML. */
export function verificationMail(link: string, ttlHours = 24): RenderedMail {
  const subject = "Bitte bestätige deine E-Mail-Adresse";
  const text = [
    "Hallo,",
    "",
    `bitte bestätige deine E-Mail-Adresse für den Schichtplaner. Der Link ist ${ttlHours} Stunden gültig:`,
    link,
    "",
    "Du hast dich nicht registriert? Dann ignoriere diese Mail.",
  ].join("\n");
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html lang="de">
<body style="margin:0;padding:0;background:#f5f6f8;">
<div style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1d2433;line-height:1.5;">
<p style="margin:0 0 16px;font-size:16px;font-weight:bold;color:#1d4ed8;">Schichtplaner</p>
<div style="background:#ffffff;border-radius:8px;padding:24px;">
<h1 style="margin:0 0 12px;font-size:20px;">Bestätige deine E-Mail-Adresse</h1>
<p style="margin:0 0 20px;">Bitte bestätige deine E-Mail-Adresse. Der Link ist ${ttlHours} Stunden gültig.</p>
<p style="margin:0 0 20px;"><a href="${href}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:bold;">Adresse bestätigen</a></p>
<p style="margin:0;font-size:13px;color:#555f6d;">Falls der Button nicht funktioniert, kopiere diesen Link in deinen Browser:<br><a href="${href}" style="color:#1d4ed8;word-break:break-all;">${href}</a></p>
</div>
<p style="margin:16px 0 0;font-size:12px;color:#555f6d;">Du hast dich nicht registriert? Dann ignoriere diese Mail.</p>
</div>
</body>
</html>`;
  return { subject, text, html };
}
