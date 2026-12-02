import { getAuth } from '../../../../lib/auth';

// Better Auth serves every /api/auth/* endpoint; this route only hands the request over (CLAUDE.md, invariant 2).
export function GET(request: Request): Promise<Response> {
  return getAuth().handler(request);
}

export function POST(request: Request): Promise<Response> {
  return getAuth().handler(request);
}
