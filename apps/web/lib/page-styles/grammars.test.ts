import { describe, expect, it } from 'vitest';
import {
  aspectRatioSchema,
  boxShadowSchema,
  cornersSchema,
  filterSchema,
  formatAspectRatio,
  formatBoxShadow,
  formatCorners,
  formatFilter,
  formatGap,
  formatGradient,
  formatLengthOr,
  formatNumber,
  formatSidesOf,
  formatTextShadow,
  formatTransform,
  formatTransition,
  gapSchema,
  gradientSchema,
  lengthOrSchema,
  lengthText,
  numberSchema,
  parseLengthText,
  sidesOfSchema,
  stepLength,
  textShadowSchema,
  transformSchema,
  transitionSchema,
} from './grammars';

// PLAN 1.10 (B3), ADR 0024: the value grammars of the style panel. Like B1's (ADR 0020), each one is a schema that
// accepts only structured values within bounds, and a formatter that writes CSS from them, so stored text never
// becomes CSS.

const px = (value: number) => ({ value, unit: 'px' as const });

describe('numbers', () => {
  it('accepts a number in range, and only whole numbers when asked', () => {
    expect(numberSchema(0, 1).safeParse(0.5).success).toBe(true);
    expect(numberSchema(-10, 100, { integer: true }).safeParse(3).success).toBe(true);
    expect(numberSchema(-10, 100, { integer: true }).safeParse(3.5).success).toBe(false);
    expect(numberSchema(100, 900, { step: 100 }).safeParse(600).success).toBe(true);
    expect(numberSchema(100, 900, { step: 100 }).safeParse(650).success).toBe(false);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 2, -1, '0.5', null])('refuses %j', (value) => {
    expect(numberSchema(0, 1).safeParse(value).success).toBe(false);
  });

  it('writes plain numbers', () => {
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
    expect(formatNumber(1e-7)).toBe('0');
    expect(formatNumber(-0)).toBe('0');
  });
});

describe('lengths or keywords', () => {
  const width = lengthOrSchema({ px: [0, 4000], '%': [0, 100] }, ['auto']);

  it('accepts a length in bounds or one of the keywords', () => {
    expect(width.safeParse(px(320)).success).toBe(true);
    expect(width.safeParse('auto').success).toBe(true);
    expect(formatLengthOr('auto')).toBe('auto');
    expect(formatLengthOr({ value: 50, unit: '%' })).toBe('50%');
  });

  it.each(['none', 'auto;color:red', px(-1), { value: 50, unit: 'vw' }])('refuses %j', (value) => {
    expect(width.safeParse(value).success).toBe(false);
  });
});

describe('sides of any value', () => {
  const margin = sidesOfSchema(lengthOrSchema({ px: [-400, 400] }, ['auto']));

  it('accepts four sides, keywords and negative lengths included, and writes them in CSS order', () => {
    const sides = { top: px(-8), right: 'auto', bottom: px(0), left: 'auto' } as const;
    expect(margin.safeParse(sides).success).toBe(true);
    expect(formatSidesOf(formatLengthOr)(sides)).toBe('-8px auto 0px auto');
  });

  it('refuses a missing side or an extra key', () => {
    expect(margin.safeParse({ top: px(0), right: px(0), bottom: px(0) }).success).toBe(false);
    expect(
      margin.safeParse({ top: px(0), right: px(0), bottom: px(0), left: px(0), x: 1 }).success,
    ).toBe(false);
  });
});

describe('corners', () => {
  it('writes the four radii clockwise from the top left', () => {
    const corners = { topLeft: px(4), topRight: px(8), bottomRight: px(12), bottomLeft: px(16) };
    expect(cornersSchema({ px: [0, 1000] }).safeParse(corners).success).toBe(true);
    expect(formatCorners(corners)).toBe('4px 8px 12px 16px');
  });
});

describe('gap', () => {
  const gap = gapSchema({ px: [0, 200] });

  it('takes one length for both directions, or a row and a column gap', () => {
    expect(gap.safeParse(px(24)).success).toBe(true);
    expect(formatGap(px(24))).toBe('24px');
    expect(gap.safeParse({ row: px(8), column: px(24) }).success).toBe(true);
    expect(formatGap({ row: px(8), column: px(24) })).toBe('8px 24px');
    expect(gap.safeParse({ row: px(8) }).success).toBe(false);
  });
});

describe('aspect ratio', () => {
  it('writes a width and a height, or auto', () => {
    expect(aspectRatioSchema.safeParse({ width: 16, height: 9 }).success).toBe(true);
    expect(formatAspectRatio({ width: 16, height: 9 })).toBe('16/9');
    expect(formatAspectRatio('auto')).toBe('auto');
    expect(aspectRatioSchema.safeParse({ width: 0, height: 9 }).success).toBe(false);
  });
});

describe('shadows', () => {
  const shadow = {
    x: px(0),
    y: px(4),
    blur: px(12),
    spread: px(-2),
    color: '#0f172a33',
    inset: false,
  };

  it('writes up to four box shadows, inset ones marked, and none for an empty list', () => {
    const shadows = [shadow, { ...shadow, inset: true, color: { token: 'primary' as const } }];
    expect(boxShadowSchema.safeParse(shadows).success).toBe(true);
    expect(formatBoxShadow(shadows)).toBe(
      '0px 4px 12px -2px #0f172a33,inset 0px 4px 12px -2px var(--primary)',
    );
    expect(formatBoxShadow([])).toBe('none');
    expect(boxShadowSchema.safeParse(Array(5).fill(shadow)).success).toBe(false);
  });

  it('writes text shadows without spread', () => {
    const textShadow = { x: px(1), y: px(1), blur: px(2), color: '#000' };
    expect(textShadowSchema.safeParse([textShadow]).success).toBe(true);
    expect(formatTextShadow([textShadow])).toBe('1px 1px 2px #000');
  });

  it.each([
    [{ ...shadow, color: 'red' }],
    [{ ...shadow, blur: px(-1) }],
    [{ ...shadow, inset: 'yes' }],
    [{ ...shadow, extra: 'url(x)' }],
  ])('refuses %j', (value) => {
    expect(boxShadowSchema.safeParse(value).success).toBe(false);
  });
});

describe('filters', () => {
  it('writes the set functions in a fixed order, and none when nothing is set', () => {
    const filter = { hueRotate: 90, blur: 4, brightness: 120 };
    expect(filterSchema.safeParse(filter).success).toBe(true);
    expect(formatFilter(filter)).toBe('blur(4px) brightness(120%) hue-rotate(90deg)');
    expect(formatFilter({})).toBe('none');
  });

  it.each([{ blur: 101 }, { grayscale: 150 }, { url: 1 }, { blur: '4px' }])(
    'refuses %j',
    (value) => {
      expect(filterSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('transforms', () => {
  it('writes the set functions in a fixed order, and none when nothing is set', () => {
    const transform = { scaleX: 1.1, rotate: -5, translateY: px(-4), skewX: 10 };
    expect(transformSchema.safeParse(transform).success).toBe(true);
    expect(formatTransform(transform)).toBe(
      'translateY(-4px) rotate(-5deg) scaleX(1.1) skewX(10deg)',
    );
    expect(formatTransform({})).toBe('none');
  });

  it.each([
    { skewX: 90 },
    { scaleX: 6 },
    { rotate: '45deg' },
    { translateX: { value: 5, unit: 'vh' } },
  ])('refuses %j', (value) => {
    expect(transformSchema.safeParse(value).success).toBe(false);
  });
});

describe('transitions', () => {
  it('writes up to four transitions, and none for an empty list', () => {
    const transitions = [
      { property: 'transform', duration: 200, easing: 'ease-out', delay: 0 },
      { property: 'background-color', duration: 150, easing: 'linear', delay: 50 },
    ] as const;
    expect(transitionSchema.safeParse(transitions).success).toBe(true);
    expect(formatTransition(transitions)).toBe(
      'transform 200ms ease-out 0ms,background-color 150ms linear 50ms',
    );
    expect(formatTransition([])).toBe('none');
  });

  it.each([
    [{ property: 'width', duration: 200, easing: 'ease', delay: 0 }],
    [{ property: 'all', duration: 20_000, easing: 'ease', delay: 0 }],
    [{ property: 'all', duration: 200, easing: 'cubic-bezier(0,0,1,1)', delay: 0 }],
    [{ property: 'all', duration: 2.5, easing: 'ease', delay: 0 }],
  ])('refuses %j', (value) => {
    expect(transitionSchema.safeParse(value).success).toBe(false);
  });
});

describe('gradients', () => {
  const stops = [
    { color: '#4f46e5', position: 0 },
    { color: { token: 'accent' as const }, position: 100 },
  ];

  it('writes a linear gradient at an angle, or a radial one', () => {
    expect(gradientSchema.safeParse({ kind: 'linear', angle: 90, stops }).success).toBe(true);
    expect(formatGradient({ kind: 'linear', angle: 90, stops })).toBe(
      'linear-gradient(90deg,#4f46e5 0%,var(--accent) 100%)',
    );
    expect(formatGradient({ kind: 'radial', angle: 90, stops })).toBe(
      'radial-gradient(circle,#4f46e5 0%,var(--accent) 100%)',
    );
  });

  it('needs two to five stops', () => {
    expect(
      gradientSchema.safeParse({ kind: 'linear', angle: 0, stops: stops.slice(1) }).success,
    ).toBe(false);
    expect(
      gradientSchema.safeParse({ kind: 'linear', angle: 0, stops: [...stops, ...stops, ...stops] })
        .success,
    ).toBe(false);
  });
});

describe('lengths typed as text (the box model, B3)', () => {
  const margin = { px: [-400, 400], '%': [-50, 50], rem: [-25, 25] } as const;

  it('reads a number as pixels, a number with a unit, a comma as a decimal point, and a keyword', () => {
    expect(parseLengthText('12', margin, ['auto'])).toEqual(px(12));
    expect(parseLengthText(' -8px ', margin, ['auto'])).toEqual(px(-8));
    expect(parseLengthText('1,5rem', margin, ['auto'])).toEqual({ value: 1.5, unit: 'rem' });
    expect(parseLengthText('10 %', margin, ['auto'])).toEqual({ value: 10, unit: '%' });
    expect(parseLengthText('AUTO', margin, ['auto'])).toBe('auto');
  });

  it.each(['', 'auto', '500', '12vw', '1e3', '12px;', 'calc(1px)'])(
    'refuses %j where only pixels and percent are allowed, without keywords',
    (text) => {
      expect(parseLengthText(text, { px: [0, 400], '%': [0, 50] }, [])).toBeUndefined();
    },
  );

  it('takes the first allowed unit for a bare number when pixels are not allowed', () => {
    expect(parseLengthText('50', { '%': [0, 100] }, [])).toEqual({ value: 50, unit: '%' });
  });

  it('writes pixels as a bare number and other units with their unit', () => {
    expect(lengthText(px(12))).toBe('12');
    expect(lengthText({ value: 1.5, unit: 'rem' })).toBe('1.5rem');
    expect(lengthText('auto')).toBe('auto');
  });

  it('steps a length within its unit’s range', () => {
    expect(stepLength(px(398), 10, margin)).toEqual(px(400));
    expect(stepLength({ value: 1, unit: 'rem' }, -1, margin)).toEqual({ value: 0, unit: 'rem' });
    expect(stepLength({ value: 0.1, unit: 'rem' }, 0.2, margin)).toEqual({
      value: 0.3,
      unit: 'rem',
    });
  });
});
