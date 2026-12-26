// oxlint-disable effecttsgo/node-builtin-import -- Electron owns the loopback listener and the PKCE verifier.
import type { storage } from "@clerk/electron/storage";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import type { DesktopBridge } from "@t3tools/contracts/ipc";
import {
  buildConnectAuthorizeRequestUrl,
  CONNECT_OAUTH_LOOPBACK_PORT,
  connectLoopbackRedirectUri,
  DEFAULT_HOSTED_APP_URL,
} from "@t3tools/shared/connectAuth";
import { clerkFrontendApiUrlFromPublishableKey } from "@t3tools/shared/relayAuth";
import * as Schema from "effect/Schema";

export interface BrowserAuthConfig {
  readonly clientId: string;
  readonly publishableKey: string;
  readonly hostedAppUrl?: string;
}

type BrowserAuthStorage = ReturnType<typeof storage>;

const Session = Schema.Struct({
  accountId: Schema.NonEmptyString,
  accessToken: Schema.NonEmptyString,
  refreshToken: Schema.NullOr(Schema.String),
  expiresAt: Schema.Number,
});
type Session = typeof Session.Type;

const TokenResponse = Schema.Struct({
  access_token: Schema.NonEmptyString,
  expires_in: Schema.Number,
  refresh_token: Schema.optional(Schema.String),
  id_token: Schema.optional(Schema.String),
});

const decodeSession = Schema.decodeSync(Schema.fromJsonString(Session));
const decodeSubject = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ sub: Schema.NonEmptyString })),
);
const decodeResponse = Schema.decodeUnknownSync(TokenResponse);

const redirectUri = connectLoopbackRedirectUri(CONNECT_OAUTH_LOOPBACK_PORT);

async function authorize(
  hostedAppUrl: string,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
) {
  const state = NodeCrypto.randomBytes(32).toString("base64url");
  const verifier = NodeCrypto.randomBytes(32).toString("base64url");
  const challenge = NodeCrypto.createHash("sha256").update(verifier).digest("base64url");
  const url = buildConnectAuthorizeRequestUrl({
    hostedAppUrl,
    state,
    challenge,
    loopbackPort: CONNECT_OAUTH_LOOPBACK_PORT,
  });
  if (new URL(url).protocol !== "https:") throw new Error("T3 Connect requires HTTPS.");
  const callback = Promise.withResolvers<string>();
  const server = NodeHttp.createServer((req, res) => {
    const request = URL.parse(req.url ?? "/", redirectUri);
    res.setHeader("Connection", "close");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      !request ||
      req.method !== "GET" ||
      req.headers.host !== new URL(redirectUri).host ||
      request.origin + request.pathname !== redirectUri ||
      request.searchParams.get("state") !== state
    ) {
      res.writeHead(400).end();
      return;
    }
    const code = request.searchParams.get("code");
    if (!code || request.searchParams.has("error")) {
      res.writeHead(400).end("T3 Connect sign-in failed. Return to T3 Custom.");
      callback.reject(new Error("T3 Connect authorization failed."));
      return;
    }
    res.end("Return to T3 Custom to finish sign-in.", () => callback.resolve(code));
  });
  const abort = () => callback.reject(signal.reason);
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  try {
    server.once("error", callback.reject);
    server.listen(CONNECT_OAUTH_LOOPBACK_PORT, "127.0.0.1", () => {
      if (!signal.aborted) void open(url).catch(callback.reject);
    });
    return {
      grant_type: "authorization_code",
      code: await callback.promise,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    };
  } finally {
    signal.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
  }
}

export function createConnectBrowserAuth(
  config: BrowserAuthConfig,
  store: BrowserAuthStorage,
  now: () => number,
  requestToken: (url: string, init: RequestInit) => Promise<Response>,
  open: (url: string) => Promise<void>,
): NonNullable<DesktopBridge["connectBrowserAuth"]> {
  const endpoint = clerkFrontendApiUrlFromPublishableKey(config.publishableKey) + "/oauth/token";
  const key = NodeCrypto.createHash("sha256")
    .update(endpoint + "|" + config.clientId)
    .digest("hex");
  let pending: AbortController | undefined;
  let refresh: Promise<Session | null> | undefined;
  let generation = 0;

  async function exchange(
    params: Record<string, string>,
    previous: Session | null,
    signal: AbortSignal,
    version: number,
  ) {
    const response = await requestToken(endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, client_id: config.clientId }).toString(),
    });
    const data: unknown = await response.json();
    if (
      previous &&
      response.status === 400 &&
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      data.error === "invalid_grant"
    ) {
      if (generation === version) await store.removeItem(key);
      return null;
    }
    if (!response.ok) throw new Error("T3 Connect rejected the sign-in request.");
    const token = decodeResponse(data);
    // Use the subject from the token endpoint for the local account label. The relay checks access.
    const payload = token.id_token?.split(".")[1];
    const subject = payload
      ? decodeSubject(Buffer.from(payload, "base64url").toString("utf8")).sub
      : previous?.accountId;
    if (!subject || (previous && previous.accountId !== subject))
      throw new Error("T3 Connect account mismatch.");
    const session = {
      accountId: subject,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? previous?.refreshToken ?? null,
      expiresAt: now() + token.expires_in * 1000,
    };
    signal.throwIfAborted();
    if (version !== generation) return null;
    await store.setItem(key, JSON.stringify(session));
    if (signal.aborted && version === generation && !previous) {
      await store.removeItem(key);
      return null;
    }
    return version === generation ? session : null;
  }

  async function read(version: number) {
    const saved = await store.getItem(key);
    if (!saved || version !== generation) return null;
    const session = decodeSession(saved);
    if (session.expiresAt > now() + 60000) return session;
    if (!session.refreshToken) return null;
    return exchange(
      { grant_type: "refresh_token", refresh_token: session.refreshToken },
      session,
      AbortSignal.timeout(15000),
      version,
    );
  }

  return async (action) => {
    if (action === "logout" || action === "cancel") {
      pending?.abort();
      if (action === "logout") {
        generation++;
        refresh = undefined;
        await store.removeItem(key);
      }
      return null;
    }
    if (action === "login") {
      if (pending) throw new Error("A sign-in request is already active.");
      pending = new AbortController();
      const signal = AbortSignal.any([pending.signal, AbortSignal.timeout(600000)]);
      const version = ++generation;
      try {
        const params = await authorize(config.hostedAppUrl ?? DEFAULT_HOSTED_APP_URL, open, signal);
        const session = await exchange(params, null, signal, version);
        return session && { accountId: session.accountId };
      } finally {
        pending = undefined;
      }
    }
    if (action === "restore") {
      const saved = await store.getItem(key);
      if (!saved) return null;
      const session = decodeSession(saved);
      if (!session.refreshToken && session.expiresAt <= now()) return null;
      return { accountId: session.accountId };
    }
    const version = generation;
    const request = (refresh ??= read(version));
    try {
      const session = await request;
      return session && version === generation
        ? { accountId: session.accountId, accessToken: session.accessToken }
        : null;
    } finally {
      if (refresh === request) refresh = undefined;
    }
  };
}
