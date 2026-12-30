import type { HeadingLevel } from './content';
import type { BlockType, RootSettings } from './document';

/**
 * The builder blocks a lesson's content may hold (ADR 0031): the pages' blocks of today, listed here so a block added
 * to pages later reaches lessons only when it is added to this list too.
 */
export const LESSON_BLOCK_TYPES = [
  'Container',
  'Heading',
  'Text',
  'Quote',
  'DefinitionList',
  'Divider',
  'Table',
  'Details',
  'Icon',
  'Button',
  'Image',
] as const satisfies readonly BlockType[];
export type LessonBlockType = (typeof LESSON_BLOCK_TYPES)[number];

/**
 * The document settings a lesson keeps: its classes and custom CSS. A page's search engine fields (title, description,
 * sharing image, `noindex`) belong to the course's pages, not to a lesson, so they are dropped when it is saved.
 */
export const LESSON_ROOT_FIELDS = [
  'classes',
  'css',
] as const satisfies readonly (keyof RootSettings)[];

/** A lesson's content starts at h2: the lesson's title is the page's h1. */
export const LESSON_HEADING_LEVELS = [
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
] as const satisfies readonly HeadingLevel[];
