import { certificatePdf } from '@openeduro/certificates/pdf';
import { currentLearner } from '../../../../../../lib/learning';
import { pdfResponse } from '../../../../../../lib/pdf-response';
import { certificateContent, ownCertificate } from '../../../../../../lib/student-certificate';

/** "Pobierz PDF": the student's own certificate, made now and not kept (ADR 0057, D5); not a revoked one. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const learner = await currentLearner();
  const certificate = learner && (await ownCertificate(learner, (await params).id));
  if (!certificate || certificate.revokedAt) return new Response(null, { status: 404 });
  const pdf = await certificatePdf({
    ...certificateContent(certificate, learner.area),
    template: certificate.template,
    color: certificate.color,
  });
  return pdfResponse(pdf, `${certificate.number}.pdf`);
}
