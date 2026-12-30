// cortex: LINE Login, bound to an existing account from the settings page.
// Not part of upstream Karakeep. See cortex/README.md.
import type { GenericOAuthConfig } from "better-auth/plugins";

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
      if (!tokens.accessToken) {
        return null;
      }
      const res = await fetch("https://api.line.me/v2/profile", {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
      });
      if (!res.ok) {
        return null;
      }
      const profile = (await res.json()) as {
        userId?: string;
        displayName?: string;
        pictureUrl?: string;
      };
      if (!profile.userId) {
        return null;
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
