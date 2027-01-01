import { certificateLook, type CertificateTemplate } from '@openeduro/certificates/rules';
import { certificateTexts, type CertificateContent } from '@openeduro/certificates/texts';

/**
 * A certificate on the screen (mockups CertificateEditor, StudentCertificate): the words and colours of its PDF, which
 * also has the QR code. Its colours are the certificate's own, not the interface's (ADR 0057).
 */
export function CertificateView({
  template,
  color,
  content,
}: {
  template: CertificateTemplate;
  color: string;
  content: CertificateContent;
}) {
  const look = certificateLook(template, color);
  const texts = certificateTexts(content);
  return (
    <div className="@container">
      <article
        lang={content.language}
        aria-label={`${texts.kind}: ${texts.heading}`}
        className="relative flex aspect-[297/210] flex-col items-center justify-center gap-[1.6cqw] rounded-lg border border-border px-[max(1rem,7cqw)] py-[max(1.75rem,6cqw)] text-center text-[max(0.75rem,1.9cqw)] leading-snug shadow-sm"
        style={{ backgroundColor: look.paper, color: look.quiet }}
      >
        {look.bar ? (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[2.2cqw] rounded-t-lg"
            style={{ backgroundColor: look.bar }}
          />
        ) : null}
        {look.frame ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[2.6cqw] border-2"
            style={{ borderColor: look.frame }}
          />
        ) : null}
        <p className="tracking-wider uppercase">{texts.kind}</p>
        <p
          className="text-[max(1.125rem,4.2cqw)] leading-tight font-semibold text-balance wrap-anywhere"
          style={{ color: look.heading }}
        >
          {texts.heading}
        </p>
        <p>{texts.awarded}</p>
        <p
          className="text-[max(1.0625rem,3.6cqw)] leading-tight wrap-anywhere"
          style={{ color: look.ink }}
        >
          {texts.name}
        </p>
        <p className="wrap-anywhere">{texts.completed}</p>
        <p className="font-semibold wrap-anywhere" style={{ color: look.ink }}>
          {texts.issuedBy}
        </p>
        <p className="mt-[1cqw] text-[max(0.6875rem,1.5cqw)] wrap-anywhere">
          {texts.number} · {texts.validity} · {texts.verify}
        </p>
        <p className="text-[max(0.6875rem,1.3cqw)]">{texts.disclaimer}</p>
      </article>
    </div>
  );
}
