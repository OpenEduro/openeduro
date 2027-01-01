import type { BundleItemKind } from '@openeduro/products/rules';

// What the product editor's page hands to its client components (PLAN 3, mockup ProductEditor).

/** A file of a file product, with a signed, short-lived download link while it is ready (invariant 11). */
export interface ProductFileView {
  id: string;
  name: string;
  /** Null when the files module no longer has it. */
  size: number | null;
  url: string | null;
}

/** A type of meetings a product may give (ADR 0058). */
export interface MeetingTypeOption {
  id: string;
  name: string;
  minutes: number;
}

/** A course or a product of the platform that a bundle may hold. */
export interface BundleCandidate {
  kind: BundleItemKind;
  refId: string;
  title: string;
}
