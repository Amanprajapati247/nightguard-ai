import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { UserRole } from "@nightguard/shared";

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(":");
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export async function signAccessToken(user: AuthUser, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({
    email: user.email,
    name: user.name,
    role: user.role
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(key);
}

export async function verifyAccessToken(token: string, secret: string): Promise<AuthUser | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key);
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.name !== "string" ||
      (payload.role !== "admin" && payload.role !== "operator" && payload.role !== "viewer")
    ) {
      return null;
    }
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role
    };
  } catch {
    return null;
  }
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export function requireAuth(secret: string, allowedRoles?: readonly UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const header = request.headers.authorization;
    const bearer = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    const queryToken =
      typeof (request.query as Record<string, unknown> | undefined)?.token === "string"
        ? ((request.query as Record<string, unknown>).token as string)
        : undefined;
    const token = bearer || queryToken;

    if (!token) {
      return reply.code(401).send({
        error: "UNAUTHORIZED",
        message: "Authentication bearer token is required."
      });
    }

    const user = await verifyAccessToken(token, secret);
    if (!user) {
      return reply.code(401).send({
        error: "INVALID_TOKEN",
        message: "Access token is invalid or expired."
      });
    }

    if (allowedRoles && !allowedRoles.includes(user.role)) {
      return reply.code(403).send({
        error: "FORBIDDEN",
        message: `Role '${user.role}' is not permitted to perform this action.`
      });
    }

    request.authUser = user;
  };
}
