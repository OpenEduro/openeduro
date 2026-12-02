import { Search } from 'lucide-react';

/** The topbar's global search: a search landmark that sends `q` to the results page with GET. */
export function TopbarSearch({
  action,
  label,
  placeholder,
  defaultValue,
}: {
  action: string;
  label: string;
  placeholder: string;
  defaultValue?: string;
}) {
  return (
    <form role="search" action={action} method="get" className="w-full">
      <label className="flex h-11 items-center gap-3 rounded-full bg-surface-muted px-4 text-text-secondary focus-within:outline-2 focus-within:outline-ring">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <input
          type="search"
          name="q"
          aria-label={label}
          placeholder={placeholder}
          defaultValue={defaultValue}
          className="min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-secondary"
        />
      </label>
    </form>
  );
}
