import { HttpError } from "./api";

import {readyApplicationPostgres} from './db/pg-application';
import {authenticatePostgres} from './db/pg-app-auth';

/** Both the HTML form and JSON API share validation, durable throttling and audit. */
export async function authenticate(emailInput: unknown, passwordInput: unknown, previousToken?: string,secondFactor?:unknown): Promise<string> {
  if (typeof emailInput !== "string" || typeof passwordInput !== "string"
    || emailInput.length > 254 || passwordInput.length > 1024 || !emailInput.trim() || !passwordInput) {
    throw new HttpError(400, "ایمیل و گذرواژه معتبر وارد کنید.");
  }
  const email = emailInput.trim().toLowerCase();
  {const {database,schema}=await readyApplicationPostgres();return authenticatePostgres(database,schema,email,passwordInput,previousToken,secondFactor);}

// Reserve the attempt before awaiting scrypt: concurrent requests cannot bypass the limit.

// Recheck after the asynchronous hash: account changes may have happened meanwhile.

}
