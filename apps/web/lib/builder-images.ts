import { FILE_RULES } from '@openeduro/files/rules';
import type { PageImages } from '@openeduro/theme-sdk/builder/image-field';
import { fileProblem, typeList } from './media-forms';

const extensions = Object.keys(FILE_RULES.image.types);

/** The files module's rules for the builder's images: the Theme SDK knows no module (ADR 0040). */
export const BUILDER_IMAGE_RULES: Pick<PageImages, 'extensions' | 'typeNames' | 'problem'> = {
  extensions,
  typeNames: typeList(extensions),
  problem: (file) => fileProblem('image', file),
};
