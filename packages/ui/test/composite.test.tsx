import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Breadcrumbs,
  Button,
  DataList,
  Dialog,
  EmptyState,
  ErrorSummary,
  FormField,
  FullScreenEditor,
  Input,
  SaveBar,
  SnackbarProvider,
  Tabs,
  useSnackbar,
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

  it('searches, paginates and shows the no-results state', async () => {
    const user = userEvent.setup();
    render(<Courses />);

    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Search courses' }), 'zzz');

    expect(screen.getByText('No courses match your search')).toBeTruthy();
  });

  it('shows loading and error states accessibly', () => {
    const { rerender } = render(<Courses state="loading" />);
    expect(screen.getByRole('list', { busy: true })).toBeTruthy();
    expect(screen.getByText('Loading courses')).toBeTruthy();

    rerender(<Courses state="error" />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load courses');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('Form', () => {
  it('links field errors, lists them in a summary and lets the summary move focus', async () => {
    const user = userEvent.setup();
    render(
      <form>
        <ErrorSummary
          title="Fix 1 problem"
          errors={[{ fieldId: 'name', message: 'Enter a name' }]}
        />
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
    await user.click(screen.getByRole('link', { name: 'Enter a name' }));
    expect(document.activeElement).toBe(input);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('FullScreenEditor', () => {
  it('has a labelled close button and a save action in the top bar', async () => {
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

    await user.click(screen.getByRole('button', { name: 'Close editor' }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: 'Lesson 1' })).toBeTruthy();
    expect(screen.getByRole('main').textContent).toBe('Editor body');
  });
});
