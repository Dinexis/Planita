import { describe, expect, it } from "vitest";
import { verificationMail } from "./templates.js";

// story 84826ba9 — verification mail template
describe("verificationMail", () => {
  const link = "https://app.test/verify-email?token=abc&x=1";

  it("has subject, text with link and validity, and an HTML version", () => {
    const mail = verificationMail(link);
    expect(mail.subject).toBe("Bitte bestätige deine E-Mail-Adresse");
    expect(mail.text).toContain(link);
    expect(mail.text).toContain("24 Stunden");
    expect(mail.text).toContain(
      "Du hast dich nicht registriert? Dann ignoriere diese Mail.",
    );
    expect(mail.html).toContain("Bestätige deine E-Mail-Adresse");
    expect(mail.html).toContain("Adresse bestätigen");
    expect(mail.html).toContain("max-width:560px");
    expect(mail.html).toContain("Schichtplaner");
  });

  it("escapes the link in the HTML", () => {
    const mail = verificationMail('https://app.test/?t="><script>');
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&quot;&gt;&lt;script&gt;");
    expect(verificationMail(link).html).toContain("token=abc&amp;x=1");
  });

  it("uses the given validity", () => {
    expect(verificationMail(link, 48).text).toContain("48 Stunden");
  });
});
