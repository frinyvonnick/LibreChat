/**
 * Fork (snotra): the tenant partition a management principal works in. A single-organization
 * deployment has users without tenant; their partition is `null`, which a Mongo filter reads as
 * a null or missing `tenantId`, so it never reaches a row that has a tenant.
 */
export function getAgentManagementTenantId(user: { tenantId?: string }): string | null {
  return user.tenantId ? user.tenantId : null;
}
