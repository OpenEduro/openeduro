import { describe, expect, it } from 'vitest';
import {
  contrastOf,
  hidesFocus,
  pasteStyles,
  resolveStyle,
  sanitizeStyles,
  withStyle,
  withoutStyle,
  type Styles,
} from './model';

// PLAN 1.10 (B1), ADR 0020: a block's styles per device and state, as stored in the page's JSON.

const px = (value: number) => ({ value, unit: 'px' as const });

const heading: Styles = {
  desktop: { normal: { fontSize: px(44), color: '#0f172a' }, hover: { color: '#4338ca' } },
  tablet: { normal: { fontSize: px(38) } },
  mobile: { normal: { textAlign: 'center' } },
  wide: { normal: { fontSize: px(52) } },
};

describe('resolveStyle (what the CSS cascade shows)', () => {
  it('takes the device’s own value, then the devices it inherits from', () => {
    expect(resolveStyle(heading, 'mobile', 'normal', 'fontSize')).toEqual({
      value: px(38),
      device: 'tablet',
      state: 'normal',
    });
    expect(resolveStyle(heading, 'ultraWide', 'normal', 'fontSize')).toEqual({
      value: px(52),
      device: 'wide',
      state: 'normal',
    });
    expect(resolveStyle(heading, 'tablet', 'normal', 'textAlign')).toBeUndefined();
  });

  it('lets an active (pressed) look fall back to the hover look, which a press also matches', () => {
    const button: Styles = {
      desktop: { normal: { color: '#000000' }, hover: { color: '#111111' } },
      mobile: { active: { color: '#222222' } },
    };
    expect(resolveStyle(button, 'desktop', 'active', 'color')).toMatchObject({
      value: '#111111',
      state: 'hover',
    });
    expect(resolveStyle(button, 'mobile', 'active', 'color')).toMatchObject({
      value: '#222222',
      state: 'active',
    });
    expect(resolveStyle(button, 'mobile', 'focus', 'color')).toMatchObject({
      value: '#000000',
      state: 'normal',
    });
  });

  it('lets a state fall back to the normal look, as a :hover rule without the property does', () => {
    expect(resolveStyle(heading, 'mobile', 'hover', 'color')).toEqual({
      value: '#4338ca',
      device: 'desktop',
      state: 'hover',
    });
    expect(resolveStyle(heading, 'tablet', 'hover', 'fontSize')).toEqual({
      value: px(38),
      device: 'tablet',
      state: 'normal',
    });
  });
});

describe('editing', () => {
  it('sets and removes one value without changing the rest or the original', () => {
    const changed = withStyle(heading, 'mobile', 'hover', 'color', '#ffffff');
    expect(changed.mobile).toEqual({
      normal: { textAlign: 'center' },
      hover: { color: '#ffffff' },
    });

    const restored = withoutStyle(changed, 'mobile', 'hover', 'color');
    expect(restored).toEqual(heading);
    expect(heading.mobile).toEqual({ normal: { textAlign: 'center' } });
  });

  it('drops a device that no longer has any value', () => {
    expect(withoutStyle(heading, 'mobile', 'normal', 'textAlign')).not.toHaveProperty('mobile');
  });
});

describe('sanitizeStyles (a stored page is untrusted)', () => {
  it('keeps valid values and drops everything else', () => {
    expect(
      sanitizeStyles({
        desktop: {
          normal: { fontSize: px(44), textAlign: 'left; color: red', behavior: 'url(x)' },
          hover: { color: 'red' },
          visited: { color: '#000' },
        },
        print: { normal: { display: 'none' } },
        __proto__: { normal: { display: 'none' } },
      }),
    ).toEqual({ desktop: { normal: { fontSize: px(44) } } });
  });

  it('keeps a table’s sizes in the normal look only: they size its parts, not a state', () => {
    const sizes = [{ value: 30, unit: '%' }];
    expect(
      sanitizeStyles({
        desktop: {
          normal: { columnWidths: sizes },
          hover: { columnWidths: sizes, rowHeights: [] },
        },
      }),
    ).toEqual({ desktop: { normal: { columnWidths: sizes } } });
  });

  it('reads only own keys: neither an inherited device nor a "__proto__" key', () => {
    const inherited = Object.create({ desktop: { normal: { display: 'none' } } }) as unknown;
    const ownProto: unknown = JSON.parse(
      '{"__proto__": {"normal": {"display": "none"}}, "desktop": {"normal": {"display": "none"}}}',
    );

    expect(sanitizeStyles(inherited)).toEqual({});
    expect(sanitizeStyles(ownProto)).toEqual({ desktop: { normal: { display: 'none' } } });
  });

  it.each([null, 'x', 42, ['desktop']])('reads %j as no styles', (raw) => {
    expect(sanitizeStyles(raw)).toEqual({});
  });
});

describe('contrastOf (WCAG 1.4.3 in the editor)', () => {
  it('measures the text against its own background on the device and state', () => {
    const button: Styles = {
      desktop: {
        normal: { color: { token: 'primaryForeground' }, backgroundColor: { token: 'primary' } },
        hover: { backgroundColor: '#a5b4fc' },
      },
    };
    expect(contrastOf(button, 'desktop', 'normal')).toBeCloseTo(6.29, 1);
    expect(contrastOf(button, 'mobile', 'hover')).toBeLessThan(4.5);
  });

  it('falls back to the block’s base look for a colour it does not set', () => {
    const base = {
      color: { token: 'primaryForeground' },
      backgroundColor: { token: 'primary' },
    } as const;
    expect(contrastOf({}, 'desktop', 'normal', base)).toBeGreaterThan(4.5);
    expect(
      contrastOf({ desktop: { hover: { backgroundColor: '#a5b4fc' } } }, 'desktop', 'hover', base),
    ).toBeLessThan(4.5);
  });

  it('takes the worse of the light and the dark theme', () => {
    // Dark text on the theme's surface: fine in the light theme, unreadable in the dark one.
    const card: Styles = {
      desktop: { normal: { color: '#0f172a', backgroundColor: { token: 'surface' } } },
    };
    expect(contrastOf(card, 'desktop', 'normal')).toBeLessThan(4.5);
  });

  it('says nothing when a colour is missing or see-through', () => {
    expect(contrastOf(heading, 'desktop', 'normal')).toBeUndefined();
    expect(
      contrastOf(
        { desktop: { normal: { color: '#000000', backgroundColor: '#ffffff80' } } },
        'desktop',
        'normal',
      ),
    ).toBeUndefined();
  });
});

describe('pasteStyles (styles copied from one block onto another, B3)', () => {
  it('keeps every device and state of the properties the other block offers, and names the others', () => {
    const copied: Styles = {
      desktop: { normal: { gap: px(24), color: '#0f172a', opacity: 0.8 }, hover: { opacity: 1 } },
      mobile: { normal: { gridColumns: 1 } },
    };

    const pasted = pasteStyles(copied, ['color', 'opacity']);

    expect(pasted.styles).toEqual({
      desktop: { normal: { color: '#0f172a', opacity: 0.8 }, hover: { opacity: 1 } },
    });
    expect(pasted.skipped).toEqual(['gap', 'gridColumns']);
  });

  it('pastes nothing that is not a valid style', () => {
    const pasted = pasteStyles(
      { desktop: { normal: { color: 'red', opacity: 2 } } } as unknown as Styles,
      ['color', 'opacity'],
    );
    expect(pasted).toEqual({ styles: {}, skipped: [] });
  });
});

describe('hidesFocus (WCAG 2.4.7 in the editor, B3)', () => {
  it('warns when the keyboard focus look only removes the outline', () => {
    expect(hidesFocus({ desktop: { focus: { outlineStyle: 'none' } } }, 'tablet')).toBe(true);
    expect(hidesFocus({ desktop: { focus: { outlineWidth: px(0) } } }, 'desktop')).toBe(true);
  });

  it('accepts a focus look that shows the focus another way, or keeps the outline', () => {
    expect(
      hidesFocus(
        { desktop: { focus: { outlineStyle: 'none', backgroundColor: '#e0e7ff' } } },
        'desktop',
      ),
    ).toBe(false);
    expect(hidesFocus({ desktop: { focus: { outlineColor: '#4338ca' } } }, 'desktop')).toBe(false);
    expect(hidesFocus({}, 'desktop')).toBe(false);
  });

  it('looks at the focus look the device shows, inherited ones included', () => {
    const styles: Styles = {
      desktop: { focus: { outlineStyle: 'none', boxShadow: [] } },
      mobile: { focus: { outlineStyle: 'solid' } },
    };
    expect(hidesFocus(styles, 'mobile')).toBe(false);
    // An empty shadow list shows nothing.
    expect(hidesFocus(styles, 'desktop')).toBe(true);
  });
});
