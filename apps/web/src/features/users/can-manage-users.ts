export function canManageUsers(role: string | undefined): boolean {
  return role === 'owner' || role === 'admin';
}
