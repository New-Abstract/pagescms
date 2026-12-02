/**
 * Webstudio: who may receive a sign-in code by email, and how often.
 *
 * Only people the CMS knows get a code: existing accounts, people with an
 * open invite or a collaborator spot, and addresses in SIGNIN_ALLOWED_EMAILS
 * (comma separated; "@example.com" allows a whole domain). Strangers get the
 * same "check your mail" screen, but no mail is sent, so nobody can use the
 * CMS to spam addresses or use up the Resend quota.
 *
 * On top of that: at most 5 codes per address and 20 per IP per hour.
 */

import { and, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  collaboratorInviteTable,
  collaboratorTable,
  otpSendTable,
  userTable,
} from "@/db/schema";

const MAX_PER_EMAIL_PER_HOUR = 5;
const MAX_PER_IP_PER_HOUR = 20;

const matchesAllowList = (email: string, list: string | undefined) => {
  if (!list) return false;
  return list
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => (entry.startsWith("@") ? email.endsWith(entry) : email === entry));
};

const isKnownEmail = async (email: string) => {
  if (matchesAllowList(email, process.env.SIGNIN_ALLOWED_EMAILS)) return true;

  const [user, collaborator, invite] = await Promise.all([
    db.query.userTable.findFirst({
      columns: { id: true },
      where: sql`lower(${userTable.email}) = ${email}`,
    }),
    db.query.collaboratorTable.findFirst({
      columns: { id: true },
      where: sql`lower(${collaboratorTable.email}) = ${email}`,
    }),
    db.query.collaboratorInviteTable.findFirst({
      columns: { id: true },
      where: and(
        sql`lower(${collaboratorInviteTable.email}) = ${email}`,
        gt(collaboratorInviteTable.expiresAt, new Date()),
      ),
    }),
  ]);

  return Boolean(user || collaborator || invite);
};

const countSince = async (column: "email" | "ip", value: string, since: Date) => {
  const target = column === "email" ? otpSendTable.email : otpSendTable.ip;
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(otpSendTable)
    .where(and(eq(target, value), gt(otpSendTable.createdAt, since)));
  return row?.count ?? 0;
};

const getRequestIp = (request: Request | undefined) => {
  if (!request) return null;
  return (
    request.headers.get("cf-connecting-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || null
  );
};

/**
 * Returns true when a sign-in code may be mailed to this address now, and
 * records the send. Returns false (and logs why) otherwise.
 */
const allowSignInCode = async (rawEmail: string, request?: Request) => {
  const email = rawEmail.trim().toLowerCase();

  if (!(await isKnownEmail(email))) {
    console.warn("[auth] sign-in code not sent: unknown address");
    return false;
  }

  const ip = getRequestIp(request);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [perEmail, perIp] = await Promise.all([
    countSince("email", email, hourAgo),
    ip ? countSince("ip", ip, hourAgo) : Promise.resolve(0),
  ]);

  if (perEmail >= MAX_PER_EMAIL_PER_HOUR || perIp >= MAX_PER_IP_PER_HOUR) {
    console.warn("[auth] sign-in code not sent: too many requests", { perEmail, perIp });
    return false;
  }

  await db.insert(otpSendTable).values({ email, ip });

  // Housekeeping: rows are only needed for an hour.
  if (Math.random() < 0.1) {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await db.delete(otpSendTable).where(lt(otpSendTable.createdAt, dayAgo));
  }

  return true;
};

export { allowSignInCode, isKnownEmail, matchesAllowList };
