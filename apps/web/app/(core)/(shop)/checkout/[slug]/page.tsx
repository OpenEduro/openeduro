import { redirect } from 'next/navigation';

/** A course's checkout from before the cart (PLAN 3): the course goes into the cart (ADR 0032). */
export default async function CourseCheckoutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/checkout?add=course:${encodeURIComponent(slug)}`);
}
