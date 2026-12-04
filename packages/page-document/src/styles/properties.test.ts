import { describe, expect, it } from 'vitest';
import {
  GROUP_PROPERTIES,
  PROPERTIES,
  PROPERTY_NAMES,
  STYLE_GROUPS,
  styleRules,
  type PropertyName,
} from './properties';

// PLAN 1.10 (B3), ADR 0024: almost every CSS property, each from a structured value through its grammar. A value
// the schema refuses never reaches the stylesheet.

const px = (value: number) => ({ value, unit: 'px' as const });
const percent = (value: number) => ({ value, unit: '%' as const });
const sides = (top: unknown, right: unknown, bottom: unknown, left: unknown) => ({
  top,
  right,
  bottom,
  left,
});

function declarations(name: PropertyName, value: unknown): string[] {
  const parsed = PROPERTIES[name].schema.safeParse(value);
  if (!parsed.success) throw new Error(`${name} refused ${JSON.stringify(value)}`);
  return styleRules(name, parsed.data as never).map(({ declaration }) => declaration);
}

describe('the properties of stage B3', () => {
  it.each<[PropertyName, unknown, string]>([
    // Layout of a container
    ['display', 'inline-flex', 'display:inline-flex'],
    ['alignContent', 'space-between', 'align-content:space-between'],
    ['gap', { row: px(8), column: px(24) }, 'gap:8px 24px'],
    ['gridRows', 3, 'grid-template-rows:repeat(3,auto)'],
    // A child of a flex or grid container
    ['flexGrow', 1, 'flex-grow:1'],
    ['flexShrink', 0, 'flex-shrink:0'],
    ['flexBasis', percent(50), 'flex-basis:50%'],
    ['flexBasis', 'auto', 'flex-basis:auto'],
    ['alignSelf', 'center', 'align-self:center'],
    ['justifySelf', 'end', 'justify-self:end'],
    ['order', -1, 'order:-1'],
    ['gridColumnSpan', 2, 'grid-column:span 2'],
    ['gridRowSpan', 3, 'grid-row:span 3'],
    // Spacing
    ['margin', sides(px(0), 'auto', px(-16), 'auto'), 'margin:0px auto -16px auto'],
    ['borderWidth', sides(px(1), px(2), px(1), px(2)), 'border-width:1px 2px 1px 2px'],
    // Size
    ['width', percent(100), 'width:100%'],
    ['height', 'auto', 'height:auto'],
    ['minWidth', px(200), 'min-width:200px'],
    ['maxWidth', 'none', 'max-width:none'],
    ['minHeight', { value: 50, unit: 'vh' }, 'min-height:50vh'],
    ['maxHeight', px(600), 'max-height:600px'],
    ['aspectRatio', { width: 16, height: 9 }, 'aspect-ratio:16/9'],
    ['overflowX', 'auto', 'overflow-x:auto'],
    ['overflowY', 'hidden', 'overflow-y:hidden'],
    // Position
    ['position', 'sticky', 'position:sticky'],
    ['inset', sides(px(0), 'auto', 'auto', px(0)), 'inset:0px auto auto 0px'],
    ['zIndex', 10, 'z-index:10'],
    // Typography
    ['fontFamily', 'serif', 'font-family:Georgia,"Times New Roman",serif'],
    ['fontFamily', 'sans', 'font-family:var(--font-sans,system-ui,sans-serif)'],
    ['fontWeight', 600, 'font-weight:600'],
    ['fontStyle', 'italic', 'font-style:italic'],
    ['lineHeight', 1.5, 'line-height:1.5'],
    ['lineHeight', px(28), 'line-height:28px'],
    ['letterSpacing', { value: 0.05, unit: 'em' }, 'letter-spacing:0.05em'],
    ['textTransform', 'uppercase', 'text-transform:uppercase'],
    ['textDecorationLine', 'underline', 'text-decoration-line:underline'],
    ['textDecorationStyle', 'wavy', 'text-decoration-style:wavy'],
    ['textDecorationColor', { token: 'primary' }, 'text-decoration-color:var(--primary)'],
    ['whiteSpace', 'nowrap', 'white-space:nowrap'],
    ['overflowWrap', 'anywhere', 'overflow-wrap:anywhere'],
    // Background
    [
      'backgroundGradient',
      {
        kind: 'linear',
        angle: 180,
        stops: [
          { color: '#fff', position: 0 },
          { color: '#000', position: 100 },
        ],
      },
      'background-image:linear-gradient(180deg,#fff 0%,#000 100%)',
    ],
    // Border
    ['borderStyle', 'dashed', 'border-style:dashed'],
    ['borderColor', '#e2e8f0', 'border-color:#e2e8f0'],
    [
      'borderRadius',
      { topLeft: px(8), topRight: px(8), bottomRight: px(0), bottomLeft: px(0) },
      'border-radius:8px 8px 0px 0px',
    ],
    ['outlineWidth', px(2), 'outline-width:2px'],
    ['outlineStyle', 'solid', 'outline-style:solid'],
    ['outlineColor', { token: 'primary' }, 'outline-color:var(--primary)'],
    ['outlineOffset', px(2), 'outline-offset:2px'],
    // Effects
    ['opacity', 0.8, 'opacity:0.8'],
    [
      'boxShadow',
      [{ x: px(0), y: px(1), blur: px(2), spread: px(0), color: '#0000001a', inset: false }],
      'box-shadow:0px 1px 2px 0px #0000001a',
    ],
    [
      'textShadow',
      [{ x: px(0), y: px(1), blur: px(2), color: '#000' }],
      'text-shadow:0px 1px 2px #000',
    ],
    ['filter', { grayscale: 100 }, 'filter:grayscale(100%)'],
    ['backdropFilter', { blur: 8 }, 'backdrop-filter:blur(8px)'],
    ['mixBlendMode', 'multiply', 'mix-blend-mode:multiply'],
    ['cursor', 'pointer', 'cursor:pointer'],
    // Transforms and transitions
    ['transform', { translateY: px(-2), scaleX: 1.05 }, 'transform:translateY(-2px) scaleX(1.05)'],
    ['transformOrigin', 'left top', 'transform-origin:left top'],
    [
      'transition',
      [{ property: 'transform', duration: 200, easing: 'ease-out', delay: 0 }],
      'transition:transform 200ms ease-out 0ms',
    ],
  ])('%s %j writes %s', (name, value, expected) => {
    expect(declarations(name, value)).toEqual([expected]);
  });

  it.each<[PropertyName, unknown]>([
    ['zIndex', 101],
    ['zIndex', 2.5],
    ['order', 21],
    ['fontWeight', 450],
    ['opacity', 1.5],
    ['position', 'fixed;top:0'],
    ['margin', sides(px(-500), px(0), px(0), px(0))],
    ['width', 'none'],
    ['maxWidth', 'auto'],
    ['fontFamily', 'Comic Sans'],
    ['cursor', 'url(x), auto'],
    ['lineHeight', 9],
    ['gridColumnSpan', 13],
  ])('%s refuses %j', (name, value) => {
    expect(PROPERTIES[name].schema.safeParse(value).success).toBe(false);
  });

  it('writes transitions only for visitors who have not asked for reduced motion', () => {
    const rules = styleRules('transition', [
      { property: 'all', duration: 150, easing: 'ease', delay: 0 },
    ]);
    expect(rules).toEqual([
      { part: '', declaration: 'transition:all 150ms ease 0ms', motion: true },
    ]);
    expect(styleRules('transform', { rotate: 3 })).toEqual([
      { part: '', declaration: 'transform:rotate(3deg)' },
    ]);
  });

  it('has a unique name for every property', () => {
    expect(new Set(PROPERTY_NAMES).size).toBe(PROPERTY_NAMES.length);
  });
});

describe('groups', () => {
  it('puts every property in exactly one group, in the order of the stylesheet', () => {
    const grouped = STYLE_GROUPS.flatMap((group) => GROUP_PROPERTIES[group]);
    expect(grouped).toEqual(PROPERTY_NAMES);
  });
});
