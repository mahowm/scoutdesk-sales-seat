import { factorLabel } from "@/lib/auth/authenticators";
import { Field } from "@/components/ui";

/** Shown only when two or more verified authenticators can sign in. One factor renders nothing. */
export function AuthenticatorPicker({
  factors,
  value,
  onChange,
}: {
  factors: readonly { id: string; friendly_name?: string | null }[];
  value: string;
  onChange: (id: string) => void;
}) {
  if (factors.length < 2) return null;
  return (
    <Field label="Which authenticator?">
      <select className="select" value={value} onChange={(event) => onChange(event.target.value)}>
        {factors.map((factor) => (
          <option key={factor.id} value={factor.id}>{factorLabel(factor)}</option>
        ))}
      </select>
    </Field>
  );
}
