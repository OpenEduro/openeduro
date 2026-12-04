import {
  ALIGN_CONTENTS,
  ALIGN_ITEMS,
  ALIGN_SELVES,
  BLEND_MODES,
  BORDER_STYLES,
  CURSORS,
  DISPLAYS,
  FLEX_DIRECTIONS,
  FLEX_WRAPS,
  FONT_FAMILY_NAMES,
  FONT_STYLES,
  JUSTIFY_CONTENTS,
  JUSTIFY_SELVES,
  OVERFLOWS,
  OVERFLOW_WRAPS,
  POSITIONS,
  TEXT_ALIGNS,
  TEXT_DECORATION_LINES,
  TEXT_DECORATION_STYLES,
  TEXT_TRANSFORMS,
  TRANSFORM_ORIGINS,
  WHITE_SPACES,
  type PropertyName,
} from '@openeduro/page-document/styles/properties';

/** The properties chosen from a list of keywords, with their keywords in the order the panel offers them. */
export const KEYWORD_OPTIONS = {
  display: DISPLAYS,
  flexDirection: FLEX_DIRECTIONS,
  flexWrap: FLEX_WRAPS,
  justifyContent: JUSTIFY_CONTENTS,
  alignItems: ALIGN_ITEMS,
  alignContent: ALIGN_CONTENTS,
  alignSelf: ALIGN_SELVES,
  justifySelf: JUSTIFY_SELVES,
  overflowX: OVERFLOWS,
  overflowY: OVERFLOWS,
  position: POSITIONS,
  fontFamily: FONT_FAMILY_NAMES,
  fontStyle: FONT_STYLES,
  textAlign: TEXT_ALIGNS,
  textTransform: TEXT_TRANSFORMS,
  textDecorationLine: TEXT_DECORATION_LINES,
  textDecorationStyle: TEXT_DECORATION_STYLES,
  whiteSpace: WHITE_SPACES,
  overflowWrap: OVERFLOW_WRAPS,
  borderStyle: BORDER_STYLES,
  outlineStyle: BORDER_STYLES,
  mixBlendMode: BLEND_MODES,
  cursor: CURSORS,
  transformOrigin: TRANSFORM_ORIGINS,
} as const satisfies Partial<Record<PropertyName, readonly string[]>>;

export type KeywordProperty = keyof typeof KEYWORD_OPTIONS;
export const KEYWORD_PROPERTIES = Object.keys(KEYWORD_OPTIONS) as KeywordProperty[];

/** A keyword's message key (`web.builder.options.<property>.<key>`): message keys have no dashes or spaces. */
export const optionKey = (keyword: string): string =>
  keyword.replace(/[- ]([a-z])/g, (_, letter: string) => letter.toUpperCase());
