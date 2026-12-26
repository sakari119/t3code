// oxlint-disable effecttsgo/node-builtin-import -- Check the browser challenge with Node.
import * as NodeCrypto from "node:crypto";
import {
  connectLoopbackRedirectUri,
  readConnectAuthorizeRequest,
} from "@t3tools/shared/connectAuth";
import { describe, it, expect, vi } from "vite-plus/test";
import { createConnectBrowserAuth } from "./ConnectBrowserAuth.ts";

const config = {
  publishableKey: "pk_live_" + Buffer.from("clerk.example.com$").toString("base64"),
  clientId: "desktop",
};
function fixture() {
  let data: string | null = null;
  const store = {
    getItem: () => data,
    setItem: (_key: string, value: string) => {
      data = value;
    },
    removeItem: () => {
      data = null;
    },
  };
  let now = 0;
  const endpoint = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({
      access_token: "access",
      refresh_token: "refresh",
      expires_in: 300,
      id_token:
        "header." +
        Buffer.from(JSON.stringify({ sub: "account" })).toString("base64url") +
        ".signature",
    }),
  );
  const open = vi.fn(async (href: string) => {
    const request = readConnectAuthorizeRequest(new URL(href));
    if (!request) throw new Error("Expected an authorization request");
    const redirect = connectLoopbackRedirectUri(request.loopbackPort);
    // oxlint-disable-next-line effecttsgo/global-fetch -- Act as the browser on the real local socket.
    const wrong = await fetch(redirect + "?state=wrong&code=unused");
    expect(wrong.status).toBe(400);
    // oxlint-disable-next-line effecttsgo/global-fetch -- Deliver the state that the browser received.
    await fetch(redirect + "?state=" + request.state + "&code=approved");
  });
  const start = () => createConnectBrowserAuth(config, store, () => now, endpoint, open);
  return {
    start,
    open,
    endpoint,
    expire: () => {
      now += 400000;
    },
  };
}
describe("T3 Connect browser authorization", () => {
  it("checks state, exchanges the browser code with PKCE, restores and refreshes once", async () => {
    const { start, open, endpoint, expire } = fixture();
    const auth = start();
    expect(await auth("restore")).toBeNull();
    expect(await auth("login")).toEqual({ accountId: "account" });
    const request = readConnectAuthorizeRequest(new URL(open.mock.calls[0]![0]));
    const [url, init] = endpoint.mock.calls[0]!;
    expect(url).toBe("https://clerk.example.com/oauth/token");
    const params = new URLSearchParams(String(init.body));
    expect(params.get("code")).toBe("approved");
    expect(params.get("client_id")).toBe("desktop");
    expect(
      NodeCrypto.createHash("sha256").update(params.get("code_verifier")!).digest("base64url"),
    ).toBe(request?.challenge);
    const restored = start();
    expect(await restored("restore")).toEqual({ accountId: "account" });
    expect(await restored("token")).toEqual({ accountId: "account", accessToken: "access" });
    expire();
    endpoint.mockResolvedValueOnce(Response.json({ access_token: "second", expires_in: 300 }));
    const [a, b] = await Promise.all([restored("token"), restored("token")]);
    expect(a?.accessToken).toBe("second");
    expect(a).toEqual(b);
    expect(endpoint).toHaveBeenCalledTimes(2);
    expect(String(endpoint.mock.calls[1]![1].body)).toContain("refresh_token=refresh");
    await restored("logout");
    expect(await start()("restore")).toBeNull();
  });
  it("releases the port after cancellation and clears revoked credentials", async () => {
    const { start, open, endpoint, expire } = fixture();
    const auth = start();
    const ready = Promise.withResolvers<void>();
    open.mockImplementationOnce(async () => ready.resolve());
    const attempt = auth("login");
    await ready.promise;
    await auth("cancel");
    await expect(attempt).rejects.toThrow();
    expect(endpoint).not.toHaveBeenCalled();
    await auth("login");
    expire();
    endpoint.mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }));
    expect(await auth("token")).toBeNull();
    expect(await auth("restore")).toBeNull();
  });
  it("preserves the session on temporary errors and ignores refresh after sign-out", async () => {
    const { start, endpoint, expire } = fixture();
    const auth = start();
    await auth("login");
    expire();
    endpoint.mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status: 503 }));
    await expect(auth("token")).rejects.toThrow();
    expect(await auth("restore")).toEqual({ accountId: "account" });
    const late = Promise.withResolvers<Response>();
    const ready = Promise.withResolvers<void>();
    endpoint.mockImplementationOnce(() => {
      ready.resolve();
      return late.promise;
    });
    const request = auth("token");
    await ready.promise;
    await auth("logout");
    late.resolve(Response.json({ access_token: "late", expires_in: 300 }));
    expect(await request).toBeNull();
    expect(await start()("restore")).toBeNull();
  });
});
