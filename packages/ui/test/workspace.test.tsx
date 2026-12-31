import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, ConfirmDialog, Menu, Sheet, Thumbnail } from '../src/index';

// ADR 0035: the products panel's row menu, filter sheet, confirmations and covers.

describe('Menu', () => {
  it('names its groups, and the arrows go through all of them', async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    render(
      <Menu
        label="Dodaj"
        items={[
          { group: 'Akcje', items: [{ label: 'Tag', onSelect: vi.fn() }] },
          { group: 'Czekanie', items: [{ label: 'Czekaj', onSelect: pick }] },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Dodaj' }));
    const waiting = screen.getByRole('group', { name: 'Czekanie' });
    expect(within(waiting).getAllByRole('menuitem')).toHaveLength(1);
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(pick).toHaveBeenCalledOnce();
  });

  it('opens from the keyboard, moves with the arrows, runs an item and returns the focus', async () => {
    const user = userEvent.setup();
    const duplicate = vi.fn();
    render(
      <Menu
        label="Akcje: Ebook"
        items={[
          { label: 'Duplikuj', onSelect: duplicate },
          { label: 'Kopiuj link', onSelect: () => undefined },
          'separator',
          { label: 'Usuń', onSelect: () => undefined, tone: 'danger' },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Akcje: Ebook' });
    trigger.focus();
    await user.keyboard('{Enter}');
    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Duplikuj', 'Kopiuj link', 'Usuń']);
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(duplicate).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes with Escape and shows a disabled item without running it', async () => {
    const user = userEvent.setup();
    const publish = vi.fn();
    render(
      <Menu label="Akcje" items={[{ label: 'Opublikuj', onSelect: publish, disabled: true }]} />,
    );
    await user.click(screen.getByRole('button', { name: 'Akcje' }));
    const item = screen.getByRole('menuitem', { name: 'Opublikuj' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    await user.click(item);
    expect(publish).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Sheet', () => {
  it('is a dialog from the side, with its title, content and a close button', async () => {
    const user = userEvent.setup();
    render(
      <Sheet trigger={<Button>Filtry</Button>} title="Filtry" closeLabel="Zamknij">
        <p>Status</p>
      </Sheet>,
    );
    await user.click(screen.getByRole('button', { name: 'Filtry' }));
    const sheet = screen.getByRole('dialog', { name: 'Filtry' });
    expect(within(sheet).getByText('Status')).toBeTruthy();
    await user.click(within(sheet).getByRole('button', { name: 'Zamknij' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  function Harness({ typed, onConfirm }: { typed?: string; onConfirm: () => Promise<void> }) {
    const [open, setOpen] = useState(true);
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Usunąć Ebook?"
        description="Tego nie da się cofnąć."
        confirmLabel="Usuń"
        cancelLabel="Anuluj"
        closeLabel="Zamknij"
        tone="danger"
        {...(typed ? { typeToConfirm: { text: typed, label: 'Wpisz nazwę' } } : {})}
        onConfirm={onConfirm}
      />
    );
  }

  it('confirms once, and closes when the action is done', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve());
    render(<Harness onConfirm={onConfirm} />);
    await user.click(screen.getByRole('button', { name: 'Usuń' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits for the typed name before it lets the action run', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn(() => Promise.resolve());
    render(<Harness typed="Ebook" onConfirm={onConfirm} />);
    const confirm = screen.getByRole('button', { name: 'Usuń' });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox', { name: 'Wpisz nazwę' }), 'Ebook');
    expect(confirm.getAttribute('aria-disabled')).toBeNull();
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('stays open when the action fails, so its message can show', async () => {
    const user = userEvent.setup();
    render(<Harness onConfirm={() => Promise.reject(new Error('refused'))} />);
    await user.click(screen.getByRole('button', { name: 'Usuń' }));
    expect(screen.getByRole('dialog', { name: 'Usunąć Ebook?' })).toBeTruthy();
  });
});

describe('Thumbnail', () => {
  it('shows the cover with its text alternative, or a placeholder hidden from screen readers', () => {
    const { rerender, container } = render(
      <Thumbnail src="/media/okladka.webp" alt="" fallback={<span>E</span>} />,
    );
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('/media/okladka.webp');
    expect(image?.getAttribute('alt')).toBe('');
    rerender(<Thumbnail src={null} alt="" fallback={<span>E</span>} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  });
});
