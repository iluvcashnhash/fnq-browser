/**
 * Stands in for Google in tests: the sign-in with PKCE, and as much of Drive as fnq uses.
 * It checks what the real one checks, so a request that Google would refuse fails here as well.
 */
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
export const CLIENT = { id: "test.apps.googleusercontent.com", secret: "not-a-real-secret" };

export async function google() {
  const files = new Map(); // id -> { id, name, mimeType, parents, body, time }
  const uploads = new Map(), codes = new Map(), refresh = new Set(), tokens = new Set();
  /** What the next requests run into. */
  const trouble = { breaks: 0, alters: 0, full: false, off: false, scope: SCOPE };
  const seen = { uploads: [], resumed: 0, revoked: 0 };
  let base;

  const say = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
  const refuse = (res, status, reason, message = reason) => say(res, status, { error: { code: status, message, errors: [{ reason }] } });
  const about = (f) => ({ id: f.id, name: f.name, size: String(f.body.length), modifiedTime: f.time, sha256Checksum: createHash("sha256").update(f.body).digest("hex") });
  async function all(req) { const parts = []; try { for await (const part of req) parts.push(part); } catch { /* it broke off */ } return Buffer.concat(parts); }

  async function answer(req, res) {
    const { pathname: path, searchParams: q } = new URL(req.url, base);
    if (path === "/auth") {
      const back = new URL(q.get("redirect_uri"));
      if (back.hostname !== "127.0.0.1" || q.get("client_id") !== CLIENT.id || q.get("scope") !== SCOPE || q.get("code_challenge_method") !== "S256" || q.get("access_type") !== "offline") return refuse(res, 400, "bad sign-in");
      const code = `4/${randomUUID()}`;
      codes.set(code, { challenge: q.get("code_challenge"), back: q.get("redirect_uri") });
      back.search = new URLSearchParams({ state: q.get("state"), code, scope: trouble.scope });
      return res.writeHead(302, { location: back.href }).end();
    }
    if (path === "/token") {
      const f = new URLSearchParams((await all(req)).toString());
      if (f.get("client_id") !== CLIENT.id || f.get("client_secret") !== CLIENT.secret) return say(res, 401, { error: "invalid_client" });
      const access_token = randomUUID();
      if (f.get("grant_type") === "refresh_token") {
        if (!refresh.has(f.get("refresh_token"))) return say(res, 400, { error: "invalid_grant" });
        tokens.add(access_token);
        return say(res, 200, { access_token, expires_in: 3599, scope: SCOPE });
      }
      const kept = codes.get(f.get("code"));
      codes.delete(f.get("code"));
      if (!kept || kept.back !== f.get("redirect_uri") || createHash("sha256").update(f.get("code_verifier")).digest("base64url") !== kept.challenge) return say(res, 400, { error: "invalid_grant" });
      const refresh_token = `1//${randomUUID()}`;
      refresh.add(refresh_token); tokens.add(access_token);
      return say(res, 200, { access_token, refresh_token, expires_in: 3599, scope: trouble.scope });
    }
    if (path === "/revoke") { refresh.delete(new URLSearchParams((await all(req)).toString()).get("token")); seen.revoked++; return say(res, 200, {}); }

    if (!tokens.has(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1])) { await all(req); return refuse(res, 401, "authError"); }
    if (trouble.off) { await all(req); return refuse(res, 403, "accessNotConfigured"); }
    if (path === "/drive/v3/about") return say(res, 200, { user: { emailAddress: "ann@example.com" } });

    if (path === "/upload/drive/v3/files" && req.method === "POST") {
      const wanted = JSON.parse(await all(req));
      if (trouble.full) return refuse(res, 403, "storageQuotaExceeded");
      const id = randomUUID();
      uploads.set(id, { ...wanted, size: Number(req.headers["x-upload-content-length"]), body: Buffer.alloc(0) });
      return say(res, 200, undefined, { location: `${base}/upload/drive/v3/files?upload_id=${id}` });
    }
    if (path === "/upload/drive/v3/files" && req.method === "PUT") {
      const up = uploads.get(q.get("upload_id"));
      if (!up) return refuse(res, 404, "notFound");
      const has = up.body.length ? { range: `bytes=0-${up.body.length - 1}` } : {};
      const range = req.headers["content-range"] ?? "";
      if (range.startsWith("bytes */")) { await all(req); return say(res, 308, undefined, has); }
      const from = Number(/^bytes (\d+)-/.exec(range)?.[1] ?? 0);
      let body = await all(req);
      if (from !== up.body.length) return refuse(res, 400, "wrong range");
      if (from > 0) seen.resumed++;
      if (trouble.breaks > 0 && body.length > 1000) {
        // Half of it has arrived when the line goes dead.
        trouble.breaks--;
        up.body = Buffer.concat([up.body, body.subarray(0, body.length >> 1)]);
        return req.socket.destroy();
      }
      if (trouble.alters > 0) { trouble.alters--; body = Buffer.from(body); body[0] ^= 1; }
      up.body = Buffer.concat([up.body, body]);
      if (up.body.length !== up.size) return say(res, 308, undefined, { range: `bytes=0-${up.body.length - 1}` });
      uploads.delete(q.get("upload_id"));
      const file = { id: randomUUID(), name: up.name, parents: up.parents, body: up.body, time: new Date().toISOString() };
      files.set(file.id, file);
      seen.uploads.push(file.name);
      return say(res, 200, about(file));
    }

    if (path === "/drive/v3/files" && req.method === "POST") {
      const file = { id: randomUUID(), body: Buffer.alloc(0), parents: ["root"], time: new Date().toISOString(), ...JSON.parse(await all(req)) };
      files.set(file.id, file);
      return say(res, 200, { id: file.id });
    }
    if (path === "/drive/v3/files") {
      const text = q.get("q");
      const parent = /^'([^']+)' in parents/.exec(text)?.[1], name = /name = '([^']+)'/.exec(text)?.[1];
      const found = [...files.values()].filter((f) => parent ? f.parents.includes(parent) : f.name === name && f.mimeType).reverse();
      // Two on a page, so that the next page is asked for as well.
      const at = Number(q.get("pageToken") ?? 0);
      return say(res, 200, { files: found.slice(at, at + 2).map(about), ...(found.length > at + 2 ? { nextPageToken: String(at + 2) } : {}) });
    }
    const file = files.get(decodeURIComponent(path.split("/")[4] ?? ""));
    if (!file) return refuse(res, 404, "notFound");
    if (req.method === "DELETE") { files.delete(file.id); return res.writeHead(204).end(); }
    const part = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
    const body = part ? file.body.subarray(Number(part[1]), Number(part[2]) + 1) : file.body;
    return res.writeHead(part ? 206 : 200, { "content-type": "application/octet-stream" }).end(body);
  }

  const server = createServer((req, res) => answer(req, res).catch((e) => { console.error("the stand-in for Google:", e); res.destroy(); }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, trouble, seen,
    names: () => [...files.values()].filter((f) => !f.mimeType).map((f) => f.name),
    /** As if the owner took fnq's access away in the Google account. */
    withdraw: () => { refresh.clear(); tokens.clear(); },
    stop: () => { server.closeAllConnections(); server.close(); },
  };
}
