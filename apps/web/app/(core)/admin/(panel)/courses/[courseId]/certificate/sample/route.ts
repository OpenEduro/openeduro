import { addMonths, certificateNumber } from '@openeduro/certificates/rules';
import { certificatePdf } from '@openeduro/certificates/pdf';
import { pdfResponse } from '../../../../../../../../lib/pdf-response';
import { loadCourse } from '../../course';
import { loadCertificate } from '../load';

/** "Pobierz przykładowy PDF": the saved settings on a made-up certificate. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ courseId: string }> },
): Promise<Response> {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const { settings, sample } = await loadCertificate(tenantId, course);
  const { validMonths, prefix, ...look } = settings;
  const number = certificateNumber(prefix, sample.issuedOn.slice(0, 4), 1);
  const pdf = await certificatePdf({
    ...look,
    ...sample,
    number,
    expiresOn: validMonths === null ? null : addMonths(sample.issuedOn, validMonths),
  });
  return pdfResponse(pdf, `${number}.pdf`);
}
