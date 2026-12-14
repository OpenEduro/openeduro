'use client';

import {
  Breadcrumbs,
  Button,
  ConfirmDialog,
  DataList,
  Dialog,
  EmptyState,
  FormField,
  FullScreenEditor,
  Input,
  Menu,
  Sheet,
  SnackbarProvider,
  Tabs,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const PAGE_SIZE = 5;

function SnackbarButton() {
  const t = useTranslations('web.showcase');
  const { show } = useSnackbar();
  return (
    <Button variant="outline" onClick={() => show(t('saved'))}>
      {t('showSnackbar')}
    </Button>
  );
}

function CourseList() {
  const t = useTranslations('web.showcase');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const all = Array.from({ length: 12 }, (_, i) => ({
    id: String(i + 1),
    name: t('item', { n: i + 1 }),
  }));
  const found = all.filter((course) => course.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <DataList
      labels={{
        search: t('search'),
        previous: t('previous'),
        next: t('next'),
        page: (current, total) => t('page', { current, total }),
        loading: t('loading'),
        noResults: t('noResults'),
        retry: t('retry'),
      }}
      state="ready"
      query={query}
      onQueryChange={(value) => {
        setQuery(value);
        setPage(1);
      }}
      page={page}
      pageCount={Math.max(1, Math.ceil(found.length / PAGE_SIZE))}
      onPageChange={setPage}
      items={found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
      getKey={(course) => course.id}
      renderItem={(course) => <span>{course.name}</span>}
      empty={<EmptyState title={t('emptyTitle')} />}
      totalCount={all.length}
    />
  );
}

/** The products workspace's pieces (ADR 0035): a row menu, a side sheet and a confirmation with a typed name. */
function WorkspaceDemo() {
  const t = useTranslations('web.showcase');
  const { show } = useSnackbar();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Menu
        label={t('menuLabel')}
        items={[
          { label: t('menuDuplicate'), onSelect: () => show(t('saved')) },
          { label: t('menuArchive'), onSelect: () => show(t('saved')), disabled: true },
          'separator',
          { label: t('menuDelete'), tone: 'danger', onSelect: () => setConfirming(true) },
        ]}
      />
      <Sheet
        trigger={<Button variant="outline">{t('sheetOpen')}</Button>}
        title={t('sheetOpen')}
        closeLabel={t('close')}
      >
        <p>{t('sheetBody')}</p>
      </Sheet>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('confirmTitle')}
        description={t('confirmDescription')}
        confirmLabel={t('menuDelete')}
        cancelLabel={t('cancel')}
        closeLabel={t('close')}
        tone="danger"
        typeToConfirm={{ text: t('currentCourse'), label: t('confirmType') }}
        onConfirm={async () => show(t('deleted'))}
      />
    </div>
  );
}

/** Client-side half of the component reference: dialog, snackbar, tabs, breadcrumbs, lists, forms, editor. */
export function CompositeDemo() {
  const t = useTranslations('web.showcase');
  const [editorOpen, setEditorOpen] = useState(false);
  const { ref: inviteRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLDivElement>();
  return (
    <SnackbarProvider closeLabel={t('close')}>
      <Breadcrumbs
        label={t('breadcrumbs')}
        backLabel={t('back')}
        items={[
          { label: t('courses'), href: '/dev/ui?view=courses' },
          { label: t('currentCourse') },
        ]}
      />
      <div className="flex flex-wrap gap-2">
        <Dialog
          trigger={<Button>{t('invite')}</Button>}
          title={t('invite')}
          description={t('inviteDescription')}
          closeLabel={t('close')}
          footer={<Button onClick={focusFirstInvalid}>{t('save')}</Button>}
        >
          <div ref={inviteRef}>
            <FormField id="student-name" label={t('name')} error={t('nameError')}>
              {(field) => <Input {...field} />}
            </FormField>
          </div>
        </Dialog>
        <SnackbarButton />
        <Button variant="outline" onClick={() => setEditorOpen(true)}>
          {t('openEditor')}
        </Button>
      </div>
      <Tabs
        label={t('tabsLabel')}
        tabs={[
          { value: 'program', label: t('tabProgram'), content: <p>{t('programContent')}</p> },
          { value: 'students', label: t('tabStudents'), content: <p>{t('studentsContent')}</p> },
        ]}
      />
      <EmptyState
        title={t('emptyTitle')}
        description={t('emptyDescription')}
        action={<Button>{t('create')}</Button>}
      />
      <CourseList />
      <WorkspaceDemo />
      {editorOpen ? (
        <FullScreenEditor
          title={t('editorTitle')}
          closeLabel={t('closeEditor')}
          onClose={() => setEditorOpen(false)}
          actions={<Button>{t('save')}</Button>}
        >
          <p className="p-8">{t('editorBody')}</p>
        </FullScreenEditor>
      ) : null}
    </SnackbarProvider>
  );
}
