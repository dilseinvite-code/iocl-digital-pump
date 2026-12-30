/** Operator-facing outlet type; preserve legacy API/database enum values. */
export function outletTypeDisplay(type: string | null | undefined): string {
  return type === 'A_SITE' ? 'DODO' : (type ?? '');
}
