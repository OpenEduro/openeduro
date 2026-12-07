import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardTitle,
  Checkbox,
  Input,
  Progress,
  RadioCards,
  Select,
  Skeleton,
  Textarea,
} from '../src/index';

describe('Button', () => {
  it('is activated with Enter and Space, and not when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button onClick={onClick}>Save</Button>
        <Button onClick={onClick} disabled>
          Off
        </Button>
      </>,
    );

    await user.tab();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(screen.getByRole('button', { name: 'Off' }));

    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('type', 'button');
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe('Button as a link', () => {
  it('keeps link semantics and is really disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button asChild disabled>
        <a href="/courses" onClick={onClick}>
          Courses
        </a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Courses' });

    await user.click(link);

    expect(link.getAttribute('aria-disabled')).toBe('true');
    expect(link.getAttribute('tabindex')).toBe('-1');
    expect(link.getAttribute('type')).toBeNull();
  });
});

describe('Input', () => {
  it('marks an invalid field and links its error message', () => {
    render(
      <>
        <Input aria-label="Email" invalid aria-describedby="email-error" />
        <p id="email-error">Wrong</p>
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Email' });

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('email-error');
  });
});

describe('Textarea', () => {
  it('counts characters against the limit and announces the counter', async () => {
    const user = userEvent.setup();
    render(<Textarea aria-label="Bio" maxLength={10} />);
    const field = screen.getByRole('textbox', { name: 'Bio' });

    await user.type(field, 'Hello world, too long');

    expect((field as HTMLTextAreaElement).value).toBe('Hello worl');
    const counter = screen.getByText('10/10');
    expect(field.getAttribute('aria-describedby')).toBe(counter.id);
    expect(counter.getAttribute('aria-live')).toBeNull();
  });

  it('keeps the caller’s description, counts a controlled value and recounts after a form reset', async () => {
    const user = userEvent.setup();
    render(
      <form>
        <Textarea aria-label="Bio" maxLength={50} aria-describedby="hint" defaultValue="" />
        <Textarea aria-label="Fixed" maxLength={10} value="abc" readOnly />
        <Textarea aria-label="Plain" />
        <button type="reset">Reset</button>
      </form>,
    );
    const bio = screen.getByRole('textbox', { name: 'Bio' });

    await user.type(bio, 'Hello');
    expect(screen.getByText('5/50')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    expect(await screen.findByText('0/50')).toBeTruthy();
    expect(bio.getAttribute('aria-describedby')?.split(' ')[0]).toBe('hint');
    expect(screen.getByText('3/10')).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: 'Plain' }).getAttribute('aria-describedby'),
    ).toBeNull();
  });
});

describe('Select', () => {
  it('is a native select that works with the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <Select aria-label="Currency" defaultValue="pln">
        <option value="pln">PLN</option>
        <option value="eur">EUR</option>
      </Select>,
    );

    await user.selectOptions(screen.getByRole('combobox', { name: 'Currency' }), 'eur');

    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('eur');
  });
});

describe('Checkbox', () => {
  it('toggles with Space and with its label', async () => {
    const user = userEvent.setup();
    render(
      <label>
        <Checkbox /> Terms
      </label>,
    );
    const box = screen.getByRole('checkbox', { name: 'Terms' });

    box.focus();
    await user.keyboard(' ');
    expect(box.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByText('Terms'));
    expect(box.getAttribute('aria-checked')).toBe('false');
  });
});

describe('RadioCards', () => {
  function Plan() {
    const [value, setValue] = useState('start');
    return (
      <RadioCards
        aria-label="Plan"
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'start', title: 'Start', description: 'For one expert' },
          { value: 'growth', title: 'Growth', description: 'For a growing school' },
        ]}
      />
    );
  }

  // Arrow-key navigation relies on real focus handling and is covered in the browser (e2e/ui-showcase.spec.ts).
  it('selects an option by click and keeps one option checked', async () => {
    const user = userEvent.setup();
    render(<Plan />);

    await user.click(screen.getByRole('radio', { name: /Growth/ }));

    expect(screen.getByRole('radio', { name: /Growth/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /Start/ }).getAttribute('aria-checked')).toBe('false');
  });

  // Onboarding5: every card shows a radio circle, so it reads as a choice and not as a button.
  it('shows a radio circle in every card and a dot only in the checked one', async () => {
    const user = userEvent.setup();
    render(<Plan />);
    const circle = (name: RegExp) =>
      screen.getByRole('radio', { name }).querySelector('[data-radio-circle]');
    const dot = (name: RegExp) => circle(name)?.querySelector('[data-state="checked"]');

    await user.click(screen.getByRole('radio', { name: /Growth/ }));

    expect(circle(/Start/)?.getAttribute('aria-hidden')).toBe('true');
    expect(circle(/Growth/)).toBeTruthy();
    expect(dot(/Growth/)).toBeTruthy();
    expect(dot(/Start/)).toBeFalsy();
  });
});

describe('RadioCards with an error', () => {
  const options = [
    { value: 'start', title: 'Start' },
    { value: 'growth', title: 'Growth' },
  ];

  // useFocusFirstInvalid focuses the first `[aria-invalid="true"]`: a radio it can focus, which reads the error.
  it('puts the error on the radio that takes the focus: the checked one, else the first', () => {
    const { rerender } = render(
      <>
        <RadioCards
          aria-label="Plan"
          aria-required
          aria-invalid
          aria-describedby="plan-error"
          value=""
          options={options}
        />
        <p id="plan-error">Choose a plan</p>
      </>,
    );
    const group = screen.getByRole('radiogroup', { name: 'Plan' });
    const start = screen.getByRole('radio', { name: 'Start' });
    const growth = screen.getByRole('radio', { name: 'Growth' });
    expect(group.getAttribute('aria-required')).toBe('true');
    expect(group.hasAttribute('aria-invalid')).toBe(false);
    expect(group.querySelector('[aria-invalid="true"]')).toBe(start);
    expect(start.getAttribute('aria-describedby')).toBe('plan-error');
    expect(growth.hasAttribute('aria-invalid')).toBe(false);

    rerender(
      <RadioCards
        aria-label="Plan"
        aria-invalid
        aria-describedby="plan-error"
        value="growth"
        options={options}
      />,
    );
    expect(group.querySelector('[aria-invalid="true"]')).toBe(growth);
    expect(growth.getAttribute('aria-describedby')).toBe('plan-error');
    expect(start.hasAttribute('aria-describedby')).toBe(false);
  });

  it('describes the group, not a radio, while it has no error', () => {
    render(<RadioCards aria-label="Plan" aria-describedby="plan-hint" options={options} />);
    expect(screen.getByRole('radiogroup').getAttribute('aria-describedby')).toBe('plan-hint');
    expect(screen.getByRole('radio', { name: 'Start' }).hasAttribute('aria-describedby')).toBe(
      false,
    );
  });
});

describe('Progress', () => {
  it('uses max to compute the filled part', () => {
    render(<Progress aria-label="Lessons" value={5} max={10} />);

    expect(screen.getByRole('progressbar', { name: 'Lessons' }).getAttribute('aria-valuemax')).toBe(
      '10',
    );
  });

  it('exposes its value to assistive technology', () => {
    render(<Progress aria-label="Course progress" value={40} />);

    expect(
      screen.getByRole('progressbar', { name: 'Course progress' }).getAttribute('aria-valuenow'),
    ).toBe('40');
  });
});

describe('Badge, Card and Skeleton', () => {
  it('render their content', () => {
    render(
      <Card>
        <CardTitle>Course</CardTitle>
        <CardContent>
          <Badge variant="success">Published</Badge>
          <Skeleton data-testid="loading" />
        </CardContent>
      </Card>,
    );

    expect(screen.getByText('Published')).toBeTruthy();
    expect(screen.getByTestId('loading').getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Alert', () => {
  it('announces errors at once and other messages politely', () => {
    render(
      <>
        <Alert tone="error">Wrong password</Alert>
        <Alert tone="success">Password changed</Alert>
        <Alert tone="info">Link sent</Alert>
      </>,
    );

    expect(screen.getByRole('alert').textContent).toBe('Wrong password');
    expect(screen.getAllByRole('status').map((status) => status.textContent)).toEqual([
      'Password changed',
      'Link sent',
    ]);
  });
});

describe('Checkbox indeterminate', () => {
  it('shows the mixed state', () => {
    render(<Checkbox aria-label="All lessons" checked="indeterminate" />);

    expect(screen.getByRole('checkbox', { name: 'All lessons' }).getAttribute('aria-checked')).toBe(
      'mixed',
    );
  });
});

describe('tokens only (D-024)', () => {
  it('uses only colour utilities that exist as tokens', () => {
    const dir = join(process.cwd(), 'src');
    const theme = readFileSync(join(process.cwd(), '../design-tokens/theme.css'), 'utf8');
    const notColours =
      // Sizes, sides and styles, plus text-wrap (`text-pretty`, `text-balance`) and `ring-inset`.
      /^(xs|sm|base|lg|xl|\d?xl|left|right|center|0|2|4|\d+|x|y|t|b|l|r|offset|none|dashed|transparent|pretty|balance|inset)$/;
    const unknown = readdirSync(dir)
      .filter((file) => file.endsWith('.tsx') || file.endsWith('.ts'))
      .flatMap((file) =>
        [
          ...readFileSync(join(dir, file), 'utf8').matchAll(
            /\b(?:bg|text|border|outline|ring)-([a-z][a-z-]*[a-z])\b/g,
          ),
        ].map((match) => match[1] ?? ''),
      )
      .filter((name) => !notColours.test(name) && !theme.includes(`--color-${name}:`));

    expect([...new Set(unknown)]).toEqual([]);
  });

  it('uses no raw colours in component code', () => {
    // Vitest runs from the package directory; jsdom does not give import.meta.url a file: scheme.
    const dir = join(process.cwd(), 'src');
    const offenders = readdirSync(dir)
      .filter((file) => /\.(tsx?|css)$/.test(file))
      .filter((file) =>
        /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(readFileSync(join(dir, file), 'utf8')),
      );

    expect(offenders).toEqual([]);
  });
});
