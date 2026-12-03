import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Breadcrumbs,
  Button,
  DataList,
  Dialog,
  EmptyState,
  FormField,
  FullScreenEditor,
  Input,
  LinkProvider,
  SaveBar,
  SnackbarProvider,
  Tabs,
  useFocusFirstInvalid,
  useSnackbar,
  type LinkProps,
} from '../src/index';

describe('Dialog', () => {
  it('traps focus, closes with Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Dialog
        trigger={<Button>Invite</Button>}
        title="Invite a student"
        description="We send an email."
        closeLabel="Close"
      >
        <Input aria-label="Email" />
      </Dialog>,
    );

    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const dialog = screen.getByRole('dialog', { name: 'Invite a student' });
    expect(within(dialog).getByText('We send an email.')).toBeTruthy();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Invite' }));
  });

  it('puts focus on the first field, not on the close button', async () => {
    const user = userEvent.setup();
    render(
      <Dialog trigger={<Button>Invite</Button>} title="Invite a student" closeLabel="Close">
        <Input aria-label="Email" />
      </Dialog>,
    );

    await user.click(screen.getByRole('button', { name: 'Invite' }));

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Email' }));
  });

  it('lets the page put the focus elsewhere when it closes, e.g. when its trigger is gone', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Button>Add module</Button>
        <Dialog
          trigger={<Button>Edit</Button>}
          title="Edit module"
          closeLabel="Close"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            screen.getByRole('button', { name: 'Add module' }).focus();
          }}
        >
          <Input aria-label="Name" />
        </Dialog>
      </>,
    );

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.keyboard('{Escape}');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add module' }));
  });
});

describe('Snackbar', () => {
  function Saver() {
    const { show } = useSnackbar();
    return <Button onClick={() => show('Saved')}>Save</Button>;
  }

  it('announces a message politely', async () => {
    const user = userEvent.setup();
    render(
      <SnackbarProvider closeLabel="Dismiss">
        <Saver />
      </SnackbarProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Radix announces through a hidden live region with role="status", next to the visible message.
    const regions = await screen.findAllByRole('status');
    expect(regions.some((region) => region.textContent?.includes('Saved'))).toBe(true);
  });

  it('hides a message after 5 seconds, but not while the pointer or focus is on it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(
        <SnackbarProvider closeLabel="Dismiss">
          <Saver />
        </SnackbarProvider>,
      );
      await user.click(screen.getByRole('button', { name: 'Save' }));

      await user.hover(screen.getByText('Saved'));
      await act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(screen.getByText('Saved')).toBeTruthy();
      await user.unhover(screen.getByText('Saved'));
      await user.tab();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Dismiss' }));
      await act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(screen.getByText('Saved')).toBeTruthy();
      await user.tab();
      await act(() => {
        vi.advanceTimersByTime(5000);
      });

      expect(screen.queryByText('Saved')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Tabs', () => {
  it('shows the panel of the chosen tab', async () => {
    const user = userEvent.setup();
    render(
      <Tabs
        label="Course"
        tabs={[
          { value: 'program', label: 'Program', content: <p>Lessons</p> },
          { value: 'students', label: 'Students', content: <p>People</p> },
        ]}
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Students' }));

    expect(screen.getByRole('tab', { name: 'Students' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('tabpanel').textContent).toBe('People');
  });
});

describe('Breadcrumbs', () => {
  it('marks the current page and offers a way back', () => {
    render(
      <Breadcrumbs
        label="Breadcrumbs"
        backLabel="Back to Courses"
        items={[{ label: 'Courses', href: '/courses' }, { label: 'Mindfulness' }]}
      />,
    );

    expect(screen.getByRole('navigation', { name: 'Breadcrumbs' })).toBeTruthy();
    expect(screen.getByText('Mindfulness').getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Back to Courses' }).getAttribute('href')).toBe(
      '/courses',
    );
  });

  it("navigates with the app's link component from LinkProvider", () => {
    function RouterLink(props: LinkProps) {
      return <a data-router="" {...props} />;
    }
    render(
      <LinkProvider component={RouterLink}>
        <Breadcrumbs
          label="Breadcrumbs"
          backLabel="Back to Courses"
          items={[{ label: 'Courses', href: '/courses' }, { label: 'Mindfulness' }]}
        />
      </LinkProvider>,
    );
    const links = screen.getAllByRole('link');

    expect(links).toHaveLength(2);
    expect(links.every((link) => link.hasAttribute('data-router'))).toBe(true);
  });
});

describe('EmptyState', () => {
  it('shows a title, a description and an action', () => {
    render(
      <EmptyState
        title="No courses yet"
        description="Create your first course."
        action={<Button>Create</Button>}
      />,
    );

    expect(screen.getByRole('heading', { name: 'No courses yet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
  });

  it('uses a second-level heading unless the page needs another level', () => {
    const { rerender } = render(<EmptyState title="No courses yet" />);
    expect(screen.getByRole('heading', { level: 2, name: 'No courses yet' })).toBeTruthy();

    rerender(<EmptyState title="No courses yet" headingLevel={3} />);

    expect(screen.getByRole('heading', { level: 3, name: 'No courses yet' })).toBeTruthy();
  });
});

const labels = {
  search: 'Search courses',
  previous: 'Previous page',
  next: 'Next page',
  page: (current: number, total: number) => `Page ${current} of ${total}`,
  loading: 'Loading courses',
  noResults: 'No courses match your search',
  retry: 'Try again',
};
const items = Array.from({ length: 12 }, (_, i) => ({
  id: String(i + 1),
  name: `Course ${i + 1}`,
}));

describe('DataList', () => {
  function Courses({ state = 'ready' as const }: { state?: 'ready' | 'loading' | 'error' }) {
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const filtered = items.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
    return (
      <DataList
        labels={labels}
        state={state}
        query={query}
        onQueryChange={(value) => {
          setQuery(value);
          setPage(1);
        }}
        page={page}
        pageCount={Math.max(1, Math.ceil(filtered.length / 5))}
        onPageChange={setPage}
        items={filtered.slice((page - 1) * 5, page * 5)}
        getKey={(item) => item.id}
        renderItem={(item) => <span>{item.name}</span>}
        empty={<EmptyState title="No courses yet" />}
        totalCount={items.length}
        error="Could not load courses"
        onRetry={vi.fn()}
      />
    );
  }

  it('searches, paginates and announces the page and the no-results state', async () => {
    const user = userEvent.setup();
    render(<Courses />);

    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('status').textContent).toBe('Page 2 of 3');
    const search = within(screen.getByRole('search')).getByRole('searchbox', {
      name: 'Search courses',
    });
    // The label is visually hidden; the field shows it as its placeholder (mockup CourseList).
    expect(search.getAttribute('placeholder')).toBe('Search courses');
    await user.type(search, 'zzz');

    expect(within(screen.getByRole('list')).getByText('No courses match your search')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('No courses match your search');
  });

  it('shows its own content when a search finds nothing, and announces the label', () => {
    render(
      <DataList
        labels={labels}
        state="ready"
        query="zzz"
        onQueryChange={vi.fn()}
        page={1}
        pageCount={1}
        onPageChange={vi.fn()}
        items={[]}
        getKey={(item: { id: string }) => item.id}
        renderItem={() => null}
        empty={<EmptyState title="No courses yet" />}
        totalCount={12}
        noResults={<button type="button">Clear search</button>}
      />,
    );

    expect(
      within(screen.getByRole('list')).getByRole('button', { name: 'Clear search' }),
    ).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('No courses match your search');
  });

  it('keeps focus on the search after a retry', async () => {
    const user = userEvent.setup();
    render(<Courses state="error" />);

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search courses' }));
  });

  it('shows loading and error states accessibly', () => {
    const { rerender } = render(<Courses state="loading" />);
    expect(screen.getByRole('list', { busy: true })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Loading courses');

    rerender(<Courses state="error" />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load courses');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('Form', () => {
  it('links a field error to its field, with no summary above the form', () => {
    render(
      <form>
        <FormField id="name" label="Course name" error="Enter a name">
          {(field) => <Input {...field} />}
        </FormField>
        <SaveBar saveLabel="Save" onSave={vi.fn()} disabled />
      </form>,
    );
    const input = screen.getByRole('textbox', { name: 'Course name' });

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(
      screen.getByText('Enter a name', { selector: `#${input.getAttribute('aria-describedby')}` }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows an aside (a character counter) beside the label, outside the field name', () => {
    render(
      <FormField id="name" label="Full name" aside="5/80">
        {(field) => <Input {...field} />}
      </FormField>,
    );

    expect(screen.getByRole('textbox', { name: 'Full name' })).toBeTruthy();
    expect(screen.getByText('5/80')).toBeTruthy();
  });

  it('shows the hint under the field, as in the mockups, so fields in a row line up', () => {
    render(
      <FormField id="taxId" label="NIP" hint="10 digits, no dashes.">
        {(field) => <Input {...field} />}
      </FormField>,
    );
    const input = screen.getByRole('textbox', { name: 'NIP' });
    const hint = screen.getByText('10 digits, no dashes.');

    expect(input.getAttribute('aria-describedby')).toBe(hint.id);
    expect(input.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('useFocusFirstInvalid', () => {
  /** jsdom has no layout, so it has no scrollIntoView; the mock records which element was scrolled to and how. */
  const scrolled: { element: Element; options: unknown }[] = [];
  beforeEach(() => {
    scrolled.length = 0;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: unknown) {
      scrolled.push({ element: this, options });
    };
  });

  /** A form whose errors appear only after a failed save, as in the app's forms. */
  function FailingForm({ errors }: { errors: { name?: string; city?: string } }) {
    const { ref, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
    const [saved, setSaved] = useState(false);
    return (
      <>
        <Input aria-label="Search" invalid />
        <form
          ref={ref}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(true);
            focusFirstInvalid();
          }}
        >
          <FormField id="name" label="Name" error={saved ? errors.name : undefined}>
            {(field) => <Input {...field} />}
          </FormField>
          <FormField id="city" label="City" error={saved ? errors.city : undefined}>
            {(field) => <Input {...field} />}
          </FormField>
          <SaveBar saveLabel="Save" />
        </form>
      </>
    );
  }

  it('after a failed save, focuses the first invalid field of the form and scrolls it to the middle', async () => {
    const user = userEvent.setup();
    render(<FailingForm errors={{ name: 'Enter a name', city: 'Enter a city' }} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(name);
    expect(scrolled).toEqual([{ element: name, options: { block: 'center' } }]);
  });

  it('skips valid fields: the first invalid one in page order gets the focus', async () => {
    const user = userEvent.setup();
    render(<FailingForm errors={{ city: 'Enter a city' }} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'City' }));
  });

  it('moves the focus back to the field after each failed save', async () => {
    const user = userEvent.setup();
    render(<FailingForm errors={{ name: 'Enter a name' }} />);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('textbox', { name: 'City' }));

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }));
    expect(scrolled).toHaveLength(2);
  });

  it('leaves the focus where it is when no field is invalid', async () => {
    const user = userEvent.setup();
    render(<FailingForm errors={{}} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }));
    expect(scrolled).toEqual([]);
  });
});

describe('FullScreenEditor', () => {
  it('is a modal dialog named by its title; X and Escape close it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <FullScreenEditor
        title="Lesson 1"
        closeLabel="Close editor"
        onClose={onClose}
        actions={<Button>Save</Button>}
      >
        <p>Editor body</p>
      </FullScreenEditor>,
    );
    const editor = screen.getByRole('dialog', { name: 'Lesson 1' });
    expect(editor.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await user.click(within(editor).getByRole('button', { name: 'Close editor' }));

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(within(editor).getByText('Editor body')).toBeTruthy();
    expect(screen.queryByRole('main')).toBeNull();
  });

  it('returns focus to where it was when the host closes it', async () => {
    const user = userEvent.setup();
    function Lesson() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Edit lesson</Button>
          {open ? (
            <FullScreenEditor
              title="Lesson 1"
              closeLabel="Close editor"
              onClose={() => setOpen(false)}
            >
              <p>Editor body</p>
            </FullScreenEditor>
          ) : null}
        </>
      );
    }
    render(<Lesson />);

    await user.click(screen.getByRole('button', { name: 'Edit lesson' }));
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit lesson' })),
    );
  });
});
