import { decryptCredential } from "./secrets";

export { STATUS_FA, statusFa } from "@/lib/status-fa";

export {DEFAULT_STATUSES} from './repair-status-definitions';

export function decryptSecret(payload: string): string {
  return decryptCredential(payload);
}
