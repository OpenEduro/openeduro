import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppShell, SidebarNav, TopbarSearch, type SidebarNavProps } from '../src/index';

const nav: SidebarNavProps = {
  label: 'Main menu',
  currentPath: '/admin',
  create: { label: 'Create', href: '/admin/courses/new' },
  top: [{ label: 'Dashboard', href: '/admin' }],
  groups: [
    {
      label: 'Content',
      items: [
        { label: 'Courses', href: '/admin/courses' },
        { label: 'Products', href: '/admin/products' },
      ],
    },
    { label: 'Sales', items: [{ label: 'Orders', href: '/admin/orders' }] },
  ],
  bottom: [{ label: 'Settings', href: '/admin/settings' }],
};

describe('SidebarNav', () => {
  it('names the menu and each group, and offers the create action first', () => {
    render(<SidebarNav {...nav} />);
    const menu = screen.getByRole('navigation', { name: 'Main menu' });

    expect(within(menu).getAllByRole('link')[0]?.textContent).toBe('Create');
    expect(within(menu).getByRole('list', { name: 'Content' })).toBeTruthy();
    expect(
      within(within(menu).getByRole('list', { name: 'Sales' })).getByRole('link', {
        name: 'Orders',
      }),
    ).toBeTruthy();
    expect(within(menu).getByRole('link', { name: 'Settings' })).toBeTruthy();
  });

  it('marks the current page, and the section of a page deeper inside it', () => {
    const { rerender } = render(<SidebarNav {...nav} />);
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe(
      'page',
    );

    rerender(<SidebarNav {...nav} currentPath="/admin/courses/42" />);

    expect(screen.getByRole('link', { name: 'Courses' }).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('link', { name: 'Create' }).getAttribute('aria-current')).toBeNull();
  });

  it('marks an item for the other sections it lists as its own', () => {
    const groups = [
      {
        label: 'Content',
        items: [{ label: 'Products', href: '/admin/products', also: ['/admin/courses'] }],
      },
    ];
    const { rerender } = render(
      <SidebarNav {...nav} groups={groups} currentPath="/admin/courses/42" />,
    );
    expect(screen.getByRole('link', { name: 'Products' }).getAttribute('aria-current')).toBe(
      'true',
    );

    rerender(<SidebarNav {...nav} groups={groups} currentPath="/admin/products" />);
    expect(screen.getByRole('link', { name: 'Products' }).getAttribute('aria-current')).toBe(
      'page',
    );

    // A path that only starts the same is another section.
    rerender(<SidebarNav {...nav} groups={groups} currentPath="/admin/courses-archive" />);
    expect(screen.getByRole('link', { name: 'Products' }).getAttribute('aria-current')).toBeNull();
  });

  it('does not mark the dashboard on panel pages that have no menu item', () => {
    render(<SidebarNav {...nav} currentPath="/admin/account" />);

    expect(screen.getAllByRole('link').filter((link) => link.hasAttribute('aria-current'))).toEqual(
      [],
    );
  });

  it('keeps element ids unique when the menu is rendered twice (sidebar and drawer)', () => {
    render(
      <>
        <SidebarNav {...nav} />
        <SidebarNav {...nav} />
      </>,
    );
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('leaves the usage slot empty unless a build fills it', () => {
    const { rerender } = render(<SidebarNav {...nav} />);
    expect(screen.queryByTestId('usage')).toBeNull();

    rerender(<SidebarNav {...nav} usage={<p data-testid="usage">312/500</p>} />);

    expect(within(screen.getByRole('navigation')).getByTestId('usage').textContent).toBe('312/500');
  });

  it('hides the frame of a usage slot that renders nothing', () => {
    const Nothing = () => null;
    render(<SidebarNav {...nav} usage={<Nothing />} />);
    const frame = screen.getByRole('navigation').lastElementChild;

    expect(frame?.matches(':empty')).toBe(true);
    expect(frame?.classList.contains('empty:hidden')).toBe(true);
  });
});

describe('TopbarSearch', () => {
  it('is a labelled search landmark that sends the query to the results page', () => {
    render(<TopbarSearch action="/admin/search" label="Search" placeholder="Search courses" />);
    const form = screen.getByRole('search');

    expect(form.getAttribute('action')).toBe('/admin/search');
    expect(form.getAttribute('method')).toBe('get');
    expect(within(form).getByRole('searchbox', { name: 'Search' }).getAttribute('name')).toBe('q');
  });
});

describe('AppShell', () => {
  const labels = { skipToContent: 'Skip to content', openMenu: 'Menu', closeMenu: 'Close menu' };

  function Shell() {
    return (
      <AppShell
        labels={labels}
        brand={<a href="/admin">OpenEduro</a>}
        search={<TopbarSearch action="/admin/search" label="Search" placeholder="Search" />}
        actions={<a href="/admin/account">Account</a>}
        sidebar={<SidebarNav {...nav} />}
      >
        <h1>Hello</h1>
      </AppShell>
    );
  }

  it('starts with a skip link to the main content', async () => {
    const user = userEvent.setup();
    render(<Shell />);

    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(document.activeElement).toBe(skip);

    expect(skip.getAttribute('href')).toBe(`#${screen.getByRole('main').id}`);
    expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Hello' })).toBeTruthy();
    expect(screen.getByRole('banner')).toBeTruthy();
  });

  it('opens the menu as a drawer that closes with Escape, after a link, and returns focus', async () => {
    const user = userEvent.setup();
    render(<Shell />);
    const open = screen.getByRole('button', { name: 'Menu' });

    await user.click(open);
    const drawer = screen.getByRole('dialog', { name: 'Menu' });
    expect(within(drawer).getByRole('navigation', { name: 'Main menu' })).toBeTruthy();
    // On the narrowest screens the topbar has no room for the search, so the drawer carries it too.
    expect(within(drawer).getByRole('search')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(open));

    await user.click(open);
    await user.click(
      within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('link', { name: 'Orders' }),
    );

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes the drawer after a link in the usage slot, followed with the keyboard', async () => {
    const user = userEvent.setup();
    render(
      <AppShell
        labels={labels}
        brand={<a href="/admin">OpenEduro</a>}
        sidebar={<SidebarNav {...nav} usage={<a href="#details">Details</a>} />}
      >
        <h1>Hello</h1>
      </AppShell>,
    );
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    const link = within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('link', {
      name: 'Details',
    });

    link.focus();
    await user.keyboard('{Enter}');

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
