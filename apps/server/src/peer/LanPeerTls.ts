// oxlint-disable effecttsgo/node-builtin-import -- Node owns the HTTP socket and TLS handshake.
import * as NodeCrypto from "node:crypto";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeTls from "node:tls";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Undici from "undici";

import type { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { loadUndici } from "../outboundHttp.ts";
import { acceptsPrivateNetworkConnection } from "../startupAccess.ts";

const name = "t3-peer.invalid";
const identity = Schema.fromJsonString(Schema.Struct({ cert: Schema.String, key: Schema.String }));

export const isLanHost = (host: string) =>
  NodeNet.isIPv4(host) && /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);

export async function createIdentity() {
  const { default: forge } = await import("node-forge");
  const keys = await new Promise<{ publicKey: string; privateKey: string }>((resolve, reject) =>
    NodeCrypto.generateKeyPair(
      "rsa",
      {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      },
      (error, publicKey, privateKey) =>
        error ? reject(error) : resolve({ publicKey, privateKey }),
    ),
  );
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey);
  cert.serialNumber = "01" + NodeCrypto.randomBytes(16).toString("hex");
  cert.validity.notBefore.setMinutes(cert.validity.notBefore.getMinutes() - 10);
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + 10);
  cert.setSubject([{ name: "commonName", value: name }]);
  cert.setIssuer(cert.subject.attributes);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "subjectAltName", altNames: [{ type: 2, value: name }] },
    { name: "extKeyUsage", serverAuth: true },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(keys.privateKey), forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: keys.privateKey };
}

export const loadIdentity = Effect.fn("LanPeerTls.loadIdentity")(function* (
  store: ServerSecretStore["Service"],
) {
  const key = "peer-lan-identity";
  const existing = yield* store.get(key);
  if (Option.isSome(existing)) {
    return yield* Schema.decodeEffect(identity)(new TextDecoder().decode(existing.value));
  }
  const created = yield* Effect.tryPromise({
    try: createIdentity,
    catch: () => ({ _tag: "PeerCertificateCreationFailed" as const }),
  });
  yield* store.set(key, new TextEncoder().encode(yield* Schema.encodeEffect(identity)(created)));
  return created;
});

// CONNECT upgrades this socket only. It cannot open a connection to another address.
export function attachPeerTls(server: NodeNet.Server, keys: { cert: string; key: string }) {
  const tls = NodeTls.createServer(
    { ...keys, minVersion: "TLSv1.3", handshakeTimeout: 5000 },
    (socket) => server.emit("connection", socket),
  );
  const accept = (req: NodeHttp.IncomingMessage, socket: NodeNet.Socket, head: Buffer) => {
    if (
      socket instanceof NodeTls.TLSSocket ||
      !acceptsPrivateNetworkConnection(socket) ||
      req.url !== socket.localAddress?.replace(/^::ffff:/i, "") + ":" + socket.localPort ||
      head.length !== 0
    ) {
      socket.destroy();
      return;
    }
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    tls.emit("connection", socket);
  };
  server.on("connect", accept);
  return () => server.off("connect", accept);
}

// Only the authenticated device catalog supplies the certificate. Never learn it from a probe.
export const pinnedFetch = (origin: string, certificate: string): typeof globalThis.fetch => {
  const undici = loadUndici();
  return (async (input, init) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.origin !== origin || url.protocol !== "https:" || !isLanHost(url.hostname)) {
      throw new Error("Invalid LAN link destination.");
    }
    const proxy = new undici.ProxyAgent({
      uri: "http://" + url.hostname + ":" + (url.port || "443"),
      requestTls: {
        ca: certificate,
        servername: name,
        rejectUnauthorized: true,
        minVersion: "TLSv1.3",
      },
      allowH2: false,
    });
    try {
      return await undici.fetch(url, {
        ...init,
        redirect: "manual",
        dispatcher: proxy,
      } as Undici.RequestInit);
    } finally {
      // Graceful close lets active thread streams finish.
      void proxy.close().catch(() => undefined);
    }
  }) as typeof globalThis.fetch;
};
