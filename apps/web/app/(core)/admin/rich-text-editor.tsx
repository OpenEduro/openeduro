'use client';

import { Bold, Heading2, Heading3, Italic, Link2, Link2Off, List, ListOrdered } from 'lucide-react';
import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import BoldMark from '@tiptap/extension-bold';
import ItalicMark from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Button, cn, Dialog, FormField, Input } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { linkTarget } from '../../../lib/rich-text-editor';

export interface RichTextEditorProps {
  /** Stored HTML. A value changed from outside (cancel, a save that normalised it) replaces the content. */
  value: string;
  onChange: (html: string) => void;
  /** The field's visible label, linked to the editable area. */
  labelId: string;
  describedBy?: string;
  invalid?: boolean;
}

/** What the module's allowlist keeps (ADR 0022 with headings, ADR 0035): nothing here makes markup it drops. */
const EXTENSIONS = [
  Document,
  Paragraph,
  Text,
  HardBreak,
  Heading.configure({ levels: [2, 3] }),
  BoldMark,
  ItalicMark,
  BulletList,
  OrderedList,
  ListItem,
  Link.configure({
    openOnClick: false,
    autolink: false,
    HTMLAttributes: { target: null, rel: null },
  }),
];

const EDITABLE_CLASS =
  'prose-content min-h-48 px-3 py-2 text-sm text-text-primary outline-none [&_h2]:mt-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ul]:pl-6';

/** The editable area's attributes: its label, hint or error, and whether it is invalid. */
function editableAttributes({
  labelId,
  describedBy,
  invalid,
}: Pick<RichTextEditorProps, 'labelId' | 'describedBy' | 'invalid'>): Record<string, string> {
  return {
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-labelledby': labelId,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(invalid ? { 'aria-invalid': 'true' } : {}),
    class: EDITABLE_CLASS,
  };
}

/** An empty document is stored as no description, not as `<p></p>`. */
function htmlOf(editor: Editor): string {
  return editor.isEmpty ? '' : editor.getHTML();
}

/**
 * The long description's editor (ADR 0035): headings, bold, italic, lists and links. Every toolbar button says
 * whether its format is on (`aria-pressed`); the toolbar is one tab stop and the arrows move along it.
 */
export function RichTextEditor({
  value,
  onChange,
  labelId,
  describedBy,
  invalid,
}: RichTextEditorProps) {
  const t = useTranslations('web.richText');
  const editor = useEditor({
    extensions: EXTENSIONS,
    content: value,
    immediatelyRender: false,
    editorProps: { attributes: editableAttributes({ labelId, describedBy, invalid }) },
    onUpdate: ({ editor: current }) => onChange(htmlOf(current)),
  });

  // The form owns the value: when it changes from outside (cancel, a save), the content follows. Typing changes it
  // to the editor's own HTML, so this does nothing then.
  useEffect(() => {
    if (editor && value !== htmlOf(editor))
      editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  // A new error or hint is announced from the field itself.
  useEffect(() => {
    editor?.setOptions({
      editorProps: { attributes: editableAttributes({ labelId, describedBy, invalid }) },
    });
  }, [editor, labelId, describedBy, invalid]);

  return (
    <div
      className={cn(
        'rounded-md border bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring',
        invalid ? 'border-danger-foreground' : 'border-border-strong',
      )}
    >
      {editor ? <Toolbar editor={editor} label={t('toolbar')} /> : null}
      <EditorContent editor={editor} />
    </div>
  );
}

interface ToolProps {
  label: string;
  pressed?: boolean;
  onPress: () => void;
  icon: ReactNode;
}

function Tool({ label, pressed, onPress, icon }: ToolProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      tabIndex={-1}
      aria-label={label}
      title={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      className="px-2 aria-pressed:bg-surface-muted aria-pressed:text-primary"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
    >
      {icon}
    </Button>
  );
}

/** Roving focus: the first button is the toolbar's one tab stop, the arrows, Home and End move along it. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  // Keys typed in the link dialog (a React child, rendered elsewhere) are not the toolbar's.
  if (!keys.includes(event.key) || !event.currentTarget.contains(event.target as Node)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const last = buttons.length - 1;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? last
        : event.key === 'ArrowRight'
          ? (index + 1) % buttons.length
          : (index - 1 + buttons.length) % buttons.length;
  event.preventDefault();
  buttons[next]?.focus();
}

function Toolbar({ editor, label }: { editor: Editor; label: string }) {
  const t = useTranslations('web.richText');
  const [linkOpen, setLinkOpen] = useState(false);
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h2: current.isActive('heading', { level: 2 }),
      h3: current.isActive('heading', { level: 3 }),
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      bullets: current.isActive('bulletList'),
      numbers: current.isActive('orderedList'),
      link: current.isActive('link'),
    }),
  });
  const chain = () => editor.chain().focus();

  return (
    <>
      <div
        role="toolbar"
        aria-label={label}
        className="flex flex-wrap gap-1 border-b border-border p-1"
        onKeyDown={moveFocus}
        onFocus={(event) => {
          // One tab stop: the button that last held focus is the one Tab returns to.
          event.currentTarget.querySelectorAll('button').forEach((button) => {
            button.tabIndex = button === (event.target as Node) ? 0 : -1;
          });
        }}
        ref={(node) => {
          const buttons = node ? [...node.querySelectorAll('button')] : [];
          const [first] = buttons;
          if (first && !buttons.some((button) => button.tabIndex === 0)) first.tabIndex = 0;
        }}
      >
        <Tool
          label={t('heading2')}
          pressed={state.h2}
          icon={<Heading2 aria-hidden="true" />}
          onPress={() => chain().toggleHeading({ level: 2 }).run()}
        />
        <Tool
          label={t('heading3')}
          pressed={state.h3}
          icon={<Heading3 aria-hidden="true" />}
          onPress={() => chain().toggleHeading({ level: 3 }).run()}
        />
        <Tool
          label={t('bold')}
          pressed={state.bold}
          icon={<Bold aria-hidden="true" />}
          onPress={() => chain().toggleBold().run()}
        />
        <Tool
          label={t('italic')}
          pressed={state.italic}
          icon={<Italic aria-hidden="true" />}
          onPress={() => chain().toggleItalic().run()}
        />
        <Tool
          label={t('bullets')}
          pressed={state.bullets}
          icon={<List aria-hidden="true" />}
          onPress={() => chain().toggleBulletList().run()}
        />
        <Tool
          label={t('numbers')}
          pressed={state.numbers}
          icon={<ListOrdered aria-hidden="true" />}
          onPress={() => chain().toggleOrderedList().run()}
        />
        <Tool
          label={t('link')}
          pressed={state.link}
          icon={<Link2 aria-hidden="true" />}
          onPress={() => setLinkOpen(true)}
        />
        {state.link ? (
          <Tool
            label={t('unlink')}
            icon={<Link2Off aria-hidden="true" />}
            onPress={() => chain().extendMarkRange('link').unsetLink().run()}
          />
        ) : null}
      </div>
      {linkOpen ? (
        <LinkDialog
          onClose={() => setLinkOpen(false)}
          initial={(editor.getAttributes('link').href as string | undefined) ?? ''}
          onApply={(href) => chain().extendMarkRange('link').setLink({ href }).run()}
        />
      ) : null}
    </>
  );
}

interface LinkDialogProps {
  onClose: () => void;
  /** The link under the cursor, read each time the dialog opens. */
  initial: string;
  onApply: (href: string) => void;
}

/** Mounted only while open, so each opening starts from the link under the cursor. */
function LinkDialog({ onClose, initial, onApply }: LinkDialogProps) {
  const t = useTranslations('web.richText');
  const fieldId = useId();
  const [address, setAddress] = useState(initial);
  const [error, setError] = useState(false);

  function change(next: boolean) {
    if (!next) onClose();
  }

  function apply() {
    const href = linkTarget(address);
    if (!href) {
      setError(true);
      return;
    }
    onApply(href);
    change(false);
  }

  return (
    <Dialog
      open
      onOpenChange={change}
      title={t('linkTitle')}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="outline" onClick={() => change(false)}>
            {t('cancel')}
          </Button>
          <Button onClick={apply}>{t('apply')}</Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          // The dialog is a React child of the editor's form: Enter here must not save the form behind it.
          event.stopPropagation();
          apply();
        }}
      >
        <FormField
          id={fieldId}
          label={t('address')}
          hint={error ? undefined : t('addressHint')}
          {...(error ? { error: t('addressInvalid') } : {})}
        >
          {(field) => (
            <Input
              {...field}
              value={address}
              inputMode="url"
              autoComplete="off"
              onChange={(event) => {
                setAddress(event.target.value);
                setError(false);
              }}
            />
          )}
        </FormField>
      </form>
    </Dialog>
  );
}
