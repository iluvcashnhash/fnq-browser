/** Links and files of VPN servers. All keys and addresses are made up. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf, readServers, unsafe } from "../../extension/lib/mask/servers.js";

const ID = "b831381d-6324-4d53-ad4f-8cda48b30811", KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const b64 = (s) => Buffer.from(s).toString("base64");
const one = (link) => { const { servers, failed } = readServers(link); assert.deepEqual(failed, [], link); assert.equal(servers.length, 1); return servers[0]; };
const why = (link) => { const { servers, failed } = readServers(link); assert.deepEqual(servers, [], link); return failed[0]; };

test("VLESS with Reality, Vision, XHTTP and others", () => {
  assert.deepEqual(one(`vless://${ID}@a.example:443?type=tcp&security=reality&pbk=PUB&sid=0123&fp=chrome&sni=site.example&flow=xtls-rprx-vision&spx=%2F&encryption=none#%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F`),
    { name: "Германия", kind: "vless", host: "a.example", port: 443, user: ID, flow: "xtls-rprx-vision", tls: { kind: "reality", name: "site.example", fingerprint: "chrome", public_key: "PUB", short_id: "0123", spider: "/" } });
  const x = one(`vless://${ID}@[2001:db8::1]:8443?type=xhttp&path=%2Fway&host=cdn.example&mode=packet-up&security=tls&sni=cdn.example&alpn=h2,http/1.1`);
  assert.deepEqual([x.host, x.port, x.name, x.transport, x.tls.alpn], ["2001:db8::1", 8443, "2001:db8::1", { kind: "xhttp", path: "/way", host: "cdn.example", mode: "packet-up" }, ["h2", "http/1.1"]]);
  assert.equal(kindOf(x), "VLESS XHTTP");
  assert.deepEqual(one(`vless://${ID}@a.example:443?type=grpc&serviceName=way&security=tls`).transport, { kind: "grpc", service: "way" });
});

test("VMess, Trojan and Shadowsocks in their several forms", () => {
  const vmess = one(`vmess://${b64(JSON.stringify({ v: "2", ps: "Дом", add: "b.example", port: "8443", id: ID, aid: 0, net: "ws", type: "none", host: "h.example", path: "/p", tls: "tls", sni: "" }))}`);
  assert.deepEqual(vmess, { name: "Дом", kind: "vmess", host: "b.example", port: 8443, user: ID, method: "auto", tls: { kind: "tls", name: "h.example" }, transport: { kind: "ws", path: "/p", host: "h.example" } });
  const trojan = one("trojan://p%40ss%3Aword@c.example:443?sni=c.example&type=ws&path=%2Fx#T");
  assert.deepEqual([trojan.password, trojan.tls, trojan.transport], ["p@ss:word", { kind: "tls", name: "c.example" }, { kind: "ws", path: "/x" }]);
  const ss = { name: "S", kind: "shadowsocks", host: "d.example", port: 8388, method: "aes-256-gcm", password: "pa:ss/word" };
  for (const link of [`ss://${b64("aes-256-gcm:pa:ss/word")}@d.example:8388#S`, `ss://${b64("aes-256-gcm:pa:ss/word").replace(/=+$/, "")}@d.example:8388/#S`, `ss://${b64("aes-256-gcm:pa:ss/word@d.example:8388")}#S`, "ss://aes-256-gcm:pa%3Ass%2Fword@d.example:8388#S"]) assert.deepEqual(one(link), ss, link);
});

test("Hysteria2, TUIC, AnyTLS and proxies", () => {
  assert.deepEqual(one("hy2://secret@e.example:8443?obfs=salamander&obfs-password=salt&sni=e.example&insecure=1#H"),
    { name: "H", kind: "hysteria2", host: "e.example", port: 8443, password: "secret", obfuscate: "salt", tls: { kind: "tls", name: "e.example", insecure: true, alpn: ["h3"] } });
  assert.deepEqual(one(`tuic://${ID}:pw@f.example:443?congestion_control=bbr`), { name: "f.example", kind: "tuic", host: "f.example", port: 443, user: ID, password: "pw", method: "bbr", tls: { kind: "tls", alpn: ["h3"] } });
  assert.deepEqual(one("anytls://pw@g.example?sni=x.example"), { name: "g.example", kind: "anytls", host: "g.example", port: 443, password: "pw", tls: { kind: "tls", name: "x.example" } });
  assert.deepEqual(one("socks5://me:pw@10.0.0.1:1080"), { name: "10.0.0.1", kind: "socks", host: "10.0.0.1", port: 1080, user: "me", password: "pw" });
  assert.deepEqual(one("https://me:pw@p.example:8443"), { name: "p.example", kind: "http", host: "p.example", port: 8443, user: "me", password: "pw", tls: { kind: "tls" } });
});

const conf = (more = "", peer = "") => `# made up\n[Interface]\nPrivateKey = ${KEY}\nAddress = 10.8.0.2/32, fd00::2\nDNS = 1.1.1.1, lan.example\n${more}\n[Peer]\nPublicKey = ${KEY}\nAllowedIPs = 10.0.0.0/8\nEndpoint = w.example:51820\nPersistentKeepalive = 25\n${peer}`;
test("files of WireGuard and AmneziaWG", () => {
  const { servers: [plain] } = readServers(conf(), "home");
  assert.deepEqual(plain, { name: "home", kind: "wireguard", host: "w.example", port: 51820, guard: { address: ["10.8.0.2/32", "fd00::2/128"], dns: ["1.1.1.1"], private_key: KEY, public_key: KEY, keepalive: 25 } });
  const { servers: [hidden] } = readServers(conf("Jc = 4\nJmin = 40\nJmax = 70\nS1 = 50\nH1 = 1234567891\nI1 = <b 0xc0ff>\nPostUp = rm -rf /\n"));
  assert.deepEqual(hidden.guard.amnezia, { jc: "4", jmin: "40", jmax: "70", s1: "50", h1: "1234567891", i1: "<b 0xc0ff>" });
  assert.doesNotMatch(JSON.stringify(hidden), /rm -rf/, "commands in a file are never kept");
  assert.deepEqual([kindOf(plain), kindOf(hidden)], ["WireGuard", "AmneziaWG"]);
  assert.deepEqual(readServers(conf("", `[Peer]\nPublicKey = ${KEY}\n`)).failed, ["vpn_file"], "two servers in one file");
});

test("a list may come in Base64, and one bad line does not spoil the others", () => {
  const list = `vless://${ID}@a.example:443?security=tls#A\r\n\r\nnonsense\nssr://old\ntrojan://pw@b.example:443#B\n`;
  for (const input of [list, b64(list)]) {
    const { servers, failed } = readServers(input);
    assert.deepEqual([servers.map((s) => s.name), failed], [["A", "B"], ["vpn_link", "vpn_kind"]]);
  }
});

test("what the tunnel cannot do is refused with a reason", () => {
  assert.equal(why(`ss://${b64("aes-256-gcm:x")}@a.example:1?plugin=v2ray-plugin`), "vpn_plugin");
  assert.equal(why(`vless://${ID}@a.example:443?type=kcp`), "vpn_transport");
  assert.equal(why(`vless://${ID}@a.example:443?type=tcp&headerType=http`), "vpn_transport");
  assert.equal(why("vless://@a.example:443"), "vpn_key");
  assert.equal(why(`vless://${ID}@a.example`), "vpn_address");
  assert.equal(why(`vless://${ID}@a.example:99999`), "vpn_address");
  assert.equal(why("vpn://AAAA"), "vpn_amnezia_key");
  assert.equal(why("constructor://x@a.example:1"), "vpn_kind");
  assert.equal(why("vmess://not-base64!"), "vpn_link");
});

test("it is said when others could read along", () => {
  const safe = { [`vless://${ID}@a.example:443?security=reality&pbk=P`]: false, [`vless://${ID}@a.example:80?type=ws`]: true, "socks5://a.example:1080": true, "https://a.example:443": false, "trojan://p@a.example:443?allowInsecure=1": true };
  for (const [link, expected] of Object.entries(safe)) assert.equal(unsafe(one(link)), expected, link);
});
