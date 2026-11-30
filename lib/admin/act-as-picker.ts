export const NO_CLIENT_USERS = "No client users yet";
export const STAFF_ONLY = "That's a staff account. Act as works for client users.";
export const NO_MATCH = "No matching client users.";

export function actAsPickerMessage(input: {
  search: string;
  rows: { type: string | null }[];
  directoryHasClientUsers: boolean;
}): { message: string | null; offerPreregister: boolean } {
  const clients = input.rows.filter((row) => row.type === "client_user");
  if (clients.length > 0) return { message: null, offerPreregister: false };
  const search = input.search.trim();
  const onlyStaff = input.rows.length > 0 && input.rows.every((row) => row.type === "staff");
  if (search && onlyStaff) {
    return { message: STAFF_ONLY, offerPreregister: !input.directoryHasClientUsers };
  }
  if (!input.directoryHasClientUsers) return { message: NO_CLIENT_USERS, offerPreregister: true };
  if (search) return { message: NO_MATCH, offerPreregister: false };
  return { message: null, offerPreregister: false };
}
