import type { ReactNode } from "react";

export function AdminPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-5">
      <header>
        <h1 className="font-serif text-4xl">{title}</h1>
        <p className="mt-2 max-w-2xl text-muted">{description}</p>
      </header>
      {children}
    </div>
  );
}

export function ContractNote() {
  return (
    <p className="text-sm text-muted">
      Coming soon. This screen is waiting for the admin contract. No records are loaded.
    </p>
  );
}

export function AdminFilters({ children, label }: { children: ReactNode; label: string }) {
  return (
    <form
      className="card grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3"
      onSubmit={(event) => event.preventDefault()}
      aria-label={label}
    >
      {children}
      <p className="text-sm text-muted md:col-span-2 xl:col-span-3">
        Filters stay on this page until the admin contract can apply them.
      </p>
    </form>
  );
}

export function AdminTable({ columns, caption }: { columns: string[]; caption: string }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[40rem] text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b border-line text-muted">
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={columns.length} className="px-3 py-8 text-muted">
              No rows yet.
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
