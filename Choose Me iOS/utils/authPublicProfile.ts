/** Do not turn a private Apple relay address into a public profile identifier. */
type AuthProfileIdentity = {
  displayName?: string | null;
  email?: string | null;
  providerData?: ReadonlyArray<{providerId?: string}>;
};
export const isPrivateRelayEmail = (email: string | null | undefined): boolean =>
  typeof email === 'string' && /@privaterelay\.appleid\.com$/i.test(email.trim());

export function publicAuthDisplayName(user: AuthProfileIdentity): string {
  const address = user.email?.trim() ?? '';
  const localPart = address.split('@')[0] || '';
  const name = user.displayName?.trim() ?? '';
  const apple = user.providerData?.some(x => x.providerId === 'apple.com') === true;
  const relay = isPrivateRelayEmail(address);
  const nameIsEmail = Boolean(name && (name === address || isPrivateRelayEmail(name)));
  const nameIsAlias = relay && Boolean(name && name.toLowerCase() === localPart.toLowerCase());
  if (name && !nameIsEmail && !nameIsAlias) return name;
  // Apple allows private addresses. Do not use the local part as a nickname.
  if (apple || relay) return 'Utilisateur';
  return localPart || 'Utilisateur';
}
