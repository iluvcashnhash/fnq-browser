/**
 * Reads what VPN services and friends hand out: links, lists of links, and files of WireGuard and AmneziaWG.
 * Only fields that fnq knows are taken over, into the same form as in tunnel/server.go. Whatever else a link holds is
 * left out, or the link is refused if the connection would not work or not be safe without it.
 */

/** `code` becomes a text for people, `error_<code>`. */
const refuse = (code) => { throw Object.assign(new Error(code), { code }); };
const text = (base64) => {
  const plain = base64.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(plain), (c) => c.charCodeAt(0)));
};
const decoded = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const without = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && !v.length)));
const yes = (v) => v === "1" || v === "true" || v === true;
const list = (v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);

/** `scheme://user:password@host:port?fields#name`. The browser's own URL reads hosts of unknown schemes too loosely. */
function parts(link) {
  const [, scheme, rest] = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/is.exec(link) ?? refuse("vpn_link");
  const [before, ...name] = rest.split("#");
  const [address, query = ""] = before.split(/\?(.*)/s);
  const at = address.lastIndexOf("@");
  const [, host, port] = /^(\[[0-9a-f:.]+\]|[^:/[\]]+)(?::(\d{1,5}))?\/?$/i.exec(address.slice(at + 1)) ?? [];
  return { scheme: scheme.toLowerCase(), user: at < 0 ? "" : address.slice(0, at), host: host?.replace(/^\[|\]$/g, ""), port: Number(port), fields: new URLSearchParams(query), name: decoded(name.join("#")).trim(), whole: address };
}
function place({ host, port }, usual) {
  const at = port || usual;
  if (!host || !(at > 0 && at < 65536)) refuse("vpn_address");
  return { host, port: at };
}
const split = (user) => { const [name, ...rest] = user.split(":"); return [decoded(name), decoded(rest.join(":"))]; };

const TRANSPORTS = { tcp: "", raw: "", "": "", ws: "ws", websocket: "ws", grpc: "grpc", gun: "grpc", httpupgrade: "httpupgrade", h2: "http", http: "http", xhttp: "xhttp", splithttp: "xhttp" };
function transport(type, { path, host, service, mode, header }) {
  const kind = TRANSPORTS[(type ?? "").toLowerCase()];
  // QUIC and mKCP of Xray, and plain TCP that pretends to be a web page: old, rare, and not in the tunnel.
  if (kind === undefined || (kind === "" && header && header !== "none")) refuse("vpn_transport");
  return kind ? without({ kind, path: kind === "grpc" ? "" : path, host, service: kind === "grpc" ? service : "", mode: mode === "auto" || mode === "gun" ? "" : mode }) : undefined;
}
const secured = (kind, f) => without({ kind, name: f.get("sni") || f.get("peer") || "", alpn: list(f.get("alpn")), fingerprint: f.get("fp") || "", public_key: f.get("pbk") || "", short_id: f.get("sid") || "", spider: f.get("spx") || "",
  insecure: ["allowInsecure", "insecure", "allow_insecure", "skip-cert-verify"].some((n) => yes(f.get(n))) });
const over = (f) => transport(f.get("type") || f.get("net"), { path: f.get("path") || "", host: f.get("host") || f.get("authority") || "", service: f.get("serviceName") || "", mode: f.get("mode") || "", header: f.get("headerType") });

function vless(p) {
  const f = p.fields, security = f.get("security") || "none";
  if (!["none", "tls", "reality"].includes(security)) refuse("vpn_kind");
  return { kind: "vless", ...place(p), user: decoded(p.user) || refuse("vpn_key"), flow: f.get("flow") || "", encryption: f.get("encryption") === "none" ? "" : f.get("encryption") || "",
    tls: security === "none" ? undefined : secured(security, f), transport: over(f) };
}
const trojan = (p) => ({ kind: "trojan", ...place(p, 443), password: decoded(p.user) || refuse("vpn_key"),
  tls: p.fields.get("security") === "none" ? undefined : secured(p.fields.get("security") === "reality" ? "reality" : "tls", p.fields), transport: over(p.fields) });
function vmess(p) {
  let j;
  try { j = JSON.parse(text(p.whole)); } catch { refuse("vpn_link"); }
  const grpc = j.net === "grpc";
  return { name: String(j.ps ?? ""), kind: "vmess", ...place({ host: String(j.add ?? "").trim(), port: Number(j.port) }), user: j.id || refuse("vpn_key"), method: j.scy || "auto",
    tls: j.tls === "tls" ? without({ kind: "tls", name: j.sni || j.host || "", alpn: list(j.alpn), fingerprint: j.fp || "", insecure: yes(j.allowInsecure) }) : undefined,
    transport: transport(j.net, { path: grpc ? "" : j.path || "", host: grpc ? "" : j.host || "", service: grpc ? j.path || "" : "", mode: grpc && j.type === "multi" ? "multi" : "", header: grpc ? "none" : j.type }) };
}
function shadowsocks(p) {
  if (p.fields.get("plugin")) refuse("vpn_plugin");
  let at = p, user = decoded(p.user);
  // The oldest form hides the address as well.
  if (!user) { at = parts(`ss://${text(p.whole)}`); user = at.user; }
  else if (!user.includes(":")) user = text(user);
  const [method, ...password] = user.split(":");
  if (!method || !password.length) refuse("vpn_key");
  return { kind: "shadowsocks", ...place(at), method: method.toLowerCase(), password: password.join(":") };
}
function hysteria2(p) {
  const f = p.fields, obfs = f.get("obfs");
  if (obfs && obfs !== "salamander") refuse("vpn_transport");
  // Several ports to jump between are not known to the tunnel.
  return { kind: "hysteria2", ...place(p, 443), password: decoded(p.user) || refuse("vpn_key"), obfuscate: obfs ? f.get("obfs-password") || refuse("vpn_key") : "", tls: { ...secured("tls", f), alpn: list(f.get("alpn") || "h3") } };
}
function tuic(p) {
  const [user, password] = split(p.user);
  return { kind: "tuic", ...place(p, 443), user: user || refuse("vpn_key"), password, method: p.fields.get("congestion_control") || "", tls: { ...secured("tls", p.fields), alpn: list(p.fields.get("alpn") || "h3") } };
}
const anytls = (p) => ({ kind: "anytls", ...place(p, 443), password: decoded(p.user) || refuse("vpn_key"), tls: secured("tls", p.fields) });
const proxy = (kind, usual, tls) => (p) => {
  // Some programs hide name and password of a proxy in Base64.
  const [user, password] = split(p.user && !p.user.includes(":") ? (() => { try { return text(p.user); } catch { return p.user; } })() : p.user);
  return { kind, ...place(p, usual), user, password, tls: tls ? secured("tls", p.fields) : undefined };
};
const SCHEMES = { vless, trojan, vmess, ss: shadowsocks, hysteria2, hy2: hysteria2, tuic, anytls, socks: proxy("socks", 1080), socks5: proxy("socks", 1080), socks5h: proxy("socks", 1080), http: proxy("http", 80), https: proxy("http", 443, true) };

function fromLink(link) {
  const p = parts(link.trim());
  const read = Object.hasOwn(SCHEMES, p.scheme) ? SCHEMES[p.scheme] : refuse(p.scheme === "vpn" ? "vpn_amnezia_key" : "vpn_kind");
  const server = read(p);
  return without({ ...server, name: (server.name || p.name || server.host).slice(0, 80) });
}

const DISGUISES = ["jc", "jmin", "jmax", "s1", "s2", "s3", "s4", "h1", "h2", "h3", "h4", "i1", "i2", "i3", "i4", "i5"];
/** A file of WireGuard, or of AmneziaWG, which has a few lines more. Routes in it do not matter: a mask has no other way out. */
function fromFile(file, name) {
  const sections = { interface: [], peer: [] };
  let now;
  for (const raw of file.split(/\r?\n/)) {
    const line = raw.replace(/^\s*[#;].*$/, "").trim();
    const head = /^\[(\w+)\]$/.exec(line)?.[1].toLowerCase();
    if (head) { (sections[head] ?? refuse("vpn_file")).push(now = {}); continue; }
    const [, key, value] = /^(\w+)\s*=\s*(.*)$/.exec(line) ?? [];
    if (key && now) now[key.toLowerCase()] = now[key.toLowerCase()] ? `${now[key.toLowerCase()]},${value.trim()}` : value.trim();
  }
  const [own] = sections.interface, [peer] = sections.peer;
  if (sections.interface.length !== 1 || sections.peer.length !== 1 || !own.privatekey || !peer.publickey || !own.address) refuse("vpn_file");
  const [, host, port] = /^(\[[0-9a-f:.]+\]|[^:]+):(\d{1,5})$/i.exec(peer.endpoint ?? "") ?? refuse("vpn_address");
  // A name among the servers for names is a domain to search in, which a browser does not need.
  const dns = list(own.dns).filter((a) => /^[\d.]+$|:/.test(a));
  const amnezia = without(Object.fromEntries(DISGUISES.map((d) => [d, own[d]])));
  return without({ name: name || host, kind: "wireguard", ...place({ host: host.replace(/^\[|\]$/g, ""), port: Number(port) }), guard: without({
    address: list(own.address).map((a) => (a.includes("/") ? a : `${a}/${a.includes(":") ? 128 : 32}`)), dns, mtu: Number(own.mtu) || undefined, private_key: own.privatekey, public_key: peer.publickey, preshared_key: peer.presharedkey,
    keepalive: Number(peer.persistentkeepalive) || undefined, amnezia: Object.keys(amnezia).length ? amnezia : undefined }) });
}

/**
 * Everything that somebody has pasted or dropped. `servers` can be used, and `failed` has the code of what is wrong
 * with each of the others, without its text, because that may hold a key.
 */
export function readServers(input, name = "") {
  let whole = input.trim();
  if (/^\[interface\]/im.test(whole)) {
    try { return { servers: [fromFile(whole, name)], failed: [] }; } catch (e) { return { servers: [], failed: [e.code ?? "vpn_file"] }; }
  }
  // A whole list often comes in Base64.
  if (!whole.includes("://")) { try { const list = text(whole); if (list.includes("://")) whole = list; } catch { /* then it is no list either */ } }
  const servers = [], failed = [];
  for (const line of whole.split(/\s*[\r\n]+\s*/).filter((l) => l && !/^[#;]/.test(l))) {
    try { servers.push(fromLink(line)); } catch (e) { failed.push(e.code ?? "vpn_link"); }
  }
  return { servers, failed };
}

const KINDS = { vless: "VLESS", vmess: "VMess", trojan: "Trojan", shadowsocks: "Shadowsocks", hysteria2: "Hysteria2", tuic: "TUIC", anytls: "AnyTLS", socks: "SOCKS5", http: "HTTPS", wireguard: "WireGuard" };
export const kindOf = (s) => (s.guard?.amnezia ? "AmneziaWG" : s.kind === "http" && !s.tls ? "HTTP" : `${KINDS[s.kind]}${s.tls?.kind === "reality" ? " Reality" : ""}${s.transport?.kind === "xhttp" ? " XHTTP" : ""}`);
/** Whether somebody on the way could read along: a server that is not checked, or a proxy without any encryption. */
export const unsafe = (s) => Boolean(s.tls?.insecure) || (["socks", "http"].includes(s.kind) && !s.tls) || (s.kind === "vless" && !s.tls && !s.encryption);
