export type Session = {
  user: {
    id: number;
    name: string;
    email: string;
    role: string;
    roles?: readonly string[];
    branch_id: number | null;
    avatar_color: string;
  };
};

const SESSION_COOKIE = "repaid_session";

export function sessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.REPAID_COOKIE_SECURE === "0" ? false : process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 7,
    path: "/",
  };
}

// ---- RBAC ----

export {ROLE_LABELS,ROLE_PERMISSIONS} from './auth-roles';

/** قالب‌های آماده دسترسی — رشته‌های perm جدا شده با فاصله */
export {PERM_TEMPLATES} from './permission-catalog';
