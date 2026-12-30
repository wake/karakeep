// cortex: LINE Login, bound to an existing account from the settings page.
// Not part of upstream Karakeep. See cortex/README.md.
import { and, eq } from "drizzle-orm";

import type { GenericOAuthConfig } from "better-auth/plugins";

import { db } from "@karakeep/db";
import { accounts, users } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";

// Upstream's provider id, so the callback url and the sign-in button are reused.
const PROVIDER_ID = "custom";

const clientId = process.env.LINE_CHANNEL_ID;
const clientSecret = process.env.LINE_CHANNEL_SECRET;

export const LINE_ENABLED = !!(clientId && clientSecret);

// better-auth endpoints that upstream blocks and the settings page needs.
export const CORTEX_ALLOWED_PATHS = LINE_ENABLED
  ? ["/link-social", "/list-accounts", "/unlink-account"]
  : [];

// A LINE account has no email to match, and binding only ever happens from a
// signed-in session, so the email check is dropped. Implicit linking by email
// stays under upstream's own switch.
export const cortexAccountLinking = LINE_ENABLED
  ? { allowDifferentEmails: true, trustedProviders: [PROVIDER_ID] }
  : {};

interface LineProfile {
  userId?: string;
  displayName?: string;
  pictureUrl?: string;
}

async function fetchLineProfile(
  accessToken: string | null | undefined,
): Promise<LineProfile | null> {
  if (!accessToken) {
    return null;
  }
  const res = await fetch("https://api.line.me/v2/profile", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return res.ok ? ((await res.json()) as LineProfile) : null;
}

// The avatar follows LINE's on every bind and sign-in. `users.image` takes an
// external url as is.
// shortcut: a previously uploaded avatar stays behind as an unused asset, clean it up if that ever adds up.
async function setAvatar(userId: string, pictureUrl: string | undefined) {
  if (!pictureUrl) {
    return;
  }
  try {
    await db
      .update(users)
      .set({ image: pictureUrl })
      .where(eq(users.id, userId));
  } catch (e) {
    // An avatar must never fail a sign-in (e.g. a read-only database).
    console.error("cortex: failed to update the avatar from LINE:", e);
  }
}

// Binding: the account row only exists once better-auth has created it.
export async function onAccountCreated(account: {
  providerId: string;
  userId: string;
  accessToken?: string | null;
}) {
  if (!LINE_ENABLED || account.providerId !== PROVIDER_ID) {
    return;
  }
  const profile = await fetchLineProfile(account.accessToken).catch(() => null);
  await setAvatar(account.userId, profile?.pictureUrl);
}

export function lineOAuthConfig(): GenericOAuthConfig | null {
  if (!clientId || !clientSecret) {
    return null;
  }
  return {
    providerId: PROVIDER_ID,
    // No discovery url: LINE signs web-login ID tokens with HS256 while its
    // discovery document announces ES256, so better-auth would reject them.
    authorizationUrl: "https://access.line.me/oauth2/v2.1/authorize",
    tokenUrl: "https://api.line.me/oauth2/v2.1/token",
    clientId,
    clientSecret,
    scopes: ["profile"],
    redirectURI: `${serverConfig.publicUrl}/api/auth/callback/${PROVIDER_ID}`,
    pkce: true,
    tokenEndpointAuth: { method: "client_secret_post" },
    // LINE never creates users. It only signs in accounts that were bound.
    disableSignUp: true,
    accountSubject: ({ profile }) => String(profile.sub ?? ""),
    async getUserInfo(tokens) {
      const profile = await fetchLineProfile(tokens.accessToken);
      if (!profile?.userId) {
        return null;
      }
      // Sign-in: the account is already bound, so its owner is known here.
      const [owner] = await db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(
          and(
            eq(accounts.providerId, PROVIDER_ID),
            eq(accounts.accountId, profile.userId),
          ),
        )
        .limit(1);
      if (owner) {
        await setAvatar(owner.userId, profile.pictureUrl);
      }
      return {
        sub: profile.userId,
        id: profile.userId,
        name: profile.displayName,
        image: profile.pictureUrl,
        // better-auth refuses a sign-in without an email. This one can't be
        // delivered or registered, and the user is found by `sub`, not by it.
        email: `${profile.userId.toLowerCase()}@line.invalid`,
        emailVerified: false,
      };
    },
  };
}
