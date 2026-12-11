import { dispatchRoutes, dispatchStatus } from "@/lib/admin/pipeline-dispatch";

/** One compact line. The agent name is the tooltip on that route. */
export function DispatchRoutes({ value }: { value: unknown }) {
  const routes = dispatchRoutes(value);
  if (routes.length === 0) return <>—</>;
  return (
    <span>
      {routes.map((route, index) => (
        <span key={`${route.clientId ?? "default"}-${index}`} title={route.agent ?? undefined}>
          {index > 0 ? " · " : null}
          {route.label}: {dispatchStatus(route.enabled)}
        </span>
      ))}
    </span>
  );
}
