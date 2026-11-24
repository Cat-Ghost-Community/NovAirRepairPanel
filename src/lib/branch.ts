/** Branch selection constants; native request services enforce database authorization. */

export const BRANCH_COOKIE = "repaid_branch";

const SWITCHER_ROLES = ["owner", "admin"];

export function canSwitchBranch(role: string): boolean {
  return SWITCHER_ROLES.includes(role);
}
