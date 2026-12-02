'use client';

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
  SnackbarProvider,
  Tabs,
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

/** Client-side half of the component reference: dialog, snackbar, tabs, breadcrumbs, lists, forms, editor. */
export function CompositeDemo() {
  const t = useTranslations('web.showcase');
  const [editorOpen, setEditorOpen] = useState(false);
  const [saveAttempts, setSaveAttempts] = useState(0);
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
          onOpenChange={(open) => {
            if (!open) setSaveAttempts(0);
          }}
          footer={
            <Button onClick={() => setSaveAttempts((attempts) => attempts + 1)}>{t('save')}</Button>
          }
        >
          <ErrorSummary
            title={t('errorSummary')}
            errors={[{ fieldId: 'student-name', message: t('nameError') }]}
            focusKey={saveAttempts}
          />
          <FormField id="student-name" label={t('name')} error={t('nameError')}>
            {(field) => <Input {...field} />}
          </FormField>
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
