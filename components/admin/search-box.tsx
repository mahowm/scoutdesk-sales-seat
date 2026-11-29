"use client";

import { Button, Field } from "@/components/ui";

export function SearchBox({
  label,
  hint,
  value,
  onChange,
  onSearch,
  onClear,
  placeholder,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onSearch: () => void;
  onClear: () => void;
}) {
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch();
      }}
    >
      <div className="min-w-0 flex-1">
        <Field label={label} hint={hint}>
          <input className="input" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit">Search</Button>
        <Button type="button" variant="secondary" aria-label="Clear search" onClick={onClear} disabled={!value}>
          ×
        </Button>
      </div>
    </form>
  );
}
