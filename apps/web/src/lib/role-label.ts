const ROLE_LABELS: Record<string, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  cashier: 'Cajero',
  technician: 'Técnico',
  washer: 'Lavador',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}
