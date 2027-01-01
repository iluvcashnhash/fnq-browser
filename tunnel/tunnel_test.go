package main

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
	box "github.com/sagernet/sing-box"
	"github.com/sagernet/sing-box/adapter/certificate"
	"github.com/sagernet/sing-box/adapter/endpoint"
	"github.com/sagernet/sing-box/adapter/inbound"
	"github.com/sagernet/sing-box/adapter/outbound"
	"github.com/sagernet/sing-box/adapter/service"
	"github.com/sagernet/sing-box/dns"
	"github.com/sagernet/sing-box/dns/transport/local"
	"github.com/sagernet/sing-box/option"
	"github.com/sagernet/sing-box/protocol/anytls"
	"github.com/sagernet/sing-box/protocol/direct"
	boxhttp "github.com/sagernet/sing-box/protocol/http"
	"github.com/sagernet/sing-box/protocol/hysteria2"
	"github.com/sagernet/sing-box/protocol/shadowsocks"
	"github.com/sagernet/sing-box/protocol/socks"
	"github.com/sagernet/sing-box/protocol/trojan"
	"github.com/sagernet/sing-box/protocol/tuic"
	"github.com/sagernet/sing-box/protocol/vless"
	"github.com/sagernet/sing-box/protocol/vmess"
	singjson "github.com/sagernet/sing/common/json"
	"github.com/xtls/xray-core/app/dispatcher"
	xlog "github.com/xtls/xray-core/app/log"
	"github.com/xtls/xray-core/app/proxyman"
	_ "github.com/xtls/xray-core/app/proxyman/inbound"
	"github.com/xtls/xray-core/common/serial"
	"github.com/xtls/xray-core/core"
	"github.com/xtls/xray-core/infra/conf"
	_ "github.com/xtls/xray-core/proxy/freedom"
	_ "github.com/xtls/xray-core/proxy/vless/inbound"
)

const (
	person = "b831381d-6324-4d53-ad4f-8cda48b30811"
	secret = "a made-up password"
	where  = "way.example"
)

var certificatePEM, keyPEM string

// The made-up servers have a certificate of their own, which only this test trusts.
func TestMain(m *testing.M) {
	private, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: where}, DNSNames: []string{where}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, _ := x509.CreateCertificate(rand.Reader, template, template, &private.PublicKey, private)
	keyDER, _ := x509.MarshalPKCS8PrivateKey(private)
	certificatePEM = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	keyPEM = string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER}))
	dir, _ := os.MkdirTemp("", "fnq-tunnel")
	file := filepath.Join(dir, "roots.pem")
	_ = os.WriteFile(file, []byte(certificatePEM), 0o600)
	os.Setenv("SSL_CERT_FILE", file)
	os.Setenv("SSL_CERT_DIR", dir)
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

func freePort(t *testing.T) uint16 {
	t.Helper()
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return uint16(l.Addr().(*net.TCPAddr).Port)
}

// boxServer plays the other side with sing-box.
func boxServer(t *testing.T, in map[string]any) uint16 {
	t.Helper()
	port := freePort(t)
	in["listen"], in["listen_port"] = "127.0.0.1", port
	ins, outs, names := inbound.NewRegistry(), outbound.NewRegistry(), dns.NewTransportRegistry()
	vmess.RegisterInbound(ins)
	vless.RegisterInbound(ins)
	trojan.RegisterInbound(ins)
	shadowsocks.RegisterInbound(ins)
	hysteria2.RegisterInbound(ins)
	tuic.RegisterInbound(ins)
	anytls.RegisterInbound(ins)
	socks.RegisterInbound(ins)
	boxhttp.RegisterInbound(ins)
	direct.RegisterOutbound(outs)
	local.RegisterTransport(names)
	ctx := box.Context(context.Background(), ins, outs, endpoint.NewRegistry(), names, service.NewRegistry(), certificate.NewRegistry())
	text, _ := json.Marshal(map[string]any{"log": map[string]any{"disabled": true}, "inbounds": []any{in}, "outbounds": []any{map[string]any{"type": "direct"}}})
	options, err := singjson.UnmarshalExtendedContext[option.Options](ctx, text)
	if err != nil {
		t.Fatal(err)
	}
	server, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		t.Fatal(err)
	}
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close() })
	return port
}

// rayServer plays it with Xray, for what only Xray has.
func rayServer(t *testing.T, in map[string]any) uint16 {
	t.Helper()
	port := freePort(t)
	in["listen"], in["port"] = "127.0.0.1", port
	text, _ := json.Marshal(in)
	var detour conf.InboundDetourConfig
	if err := json.Unmarshal(text, &detour); err != nil {
		t.Fatal(err)
	}
	built, err := detour.Build()
	if err != nil {
		t.Fatal(err)
	}
	var free conf.OutboundDetourConfig
	_ = json.Unmarshal([]byte(`{"protocol":"freedom","settings":{"finalRules":[{"action":"allow"}]}}`), &free)
	out, err := free.Build()
	if err != nil {
		t.Fatal(err)
	}
	server, err := core.New(&core.Config{
		App: []*serial.TypedMessage{serial.ToTypedMessage(&xlog.Config{ErrorLogType: xlog.LogType_None, AccessLogType: xlog.LogType_None}), serial.ToTypedMessage(&dispatcher.Config{}),
			serial.ToTypedMessage(&proxyman.InboundConfig{}), serial.ToTypedMessage(&proxyman.OutboundConfig{})},
		Inbound: []*core.InboundHandlerConfig{built}, Outbound: []*core.OutboundHandlerConfig{out},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close() })
	return port
}

func serverTLS() map[string]any {
	return map[string]any{"enabled": true, "server_name": where, "certificate": strings.Split(strings.TrimSpace(certificatePEM), "\n"), "key": strings.Split(strings.TrimSpace(keyPEM), "\n")}
}

// realitySite is the foreign site that a server with Reality pretends to be.
func realitySite(t *testing.T) (string, uint16) {
	t.Helper()
	pair, err := tls.X509KeyPair([]byte(certificatePEM), []byte(keyPEM))
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewUnstartedServer(http.NotFoundHandler())
	site.TLS = &tls.Config{Certificates: []tls.Certificate{pair}, MinVersion: tls.VersionTLS13, NextProtos: []string{"h2", "http/1.1"}}
	site.EnableHTTP2 = true
	site.StartTLS()
	t.Cleanup(site.Close)
	return "127.0.0.1", uint16(site.Listener.Addr().(*net.TCPAddr).Port)
}

func realityKeys(t *testing.T) (string, string) {
	t.Helper()
	private, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(private.Bytes()), base64.RawURLEncoding.EncodeToString(private.PublicKey().Bytes())
}

// proxy starts the whole way from the text of a server to the port, as fnq-host does.
func proxy(t *testing.T, s Server) string {
	t.Helper()
	line, _ := json.Marshal(s)
	in, feed := io.Pipe()
	answers, out := io.Pipe()
	ended := make(chan error, 1)
	go func() { ended <- run(in, out); out.Close() }()
	go func() { _, _ = feed.Write(append(line, '\n')) }()
	t.Cleanup(func() {
		feed.Close()
		select {
		case <-ended:
		case <-time.After(20 * time.Second):
			t.Error("the tunnel does not end with its input")
		}
	})
	var answer struct{ Port int }
	if err := json.NewDecoder(answers).Decode(&answer); err != nil || answer.Port == 0 {
		why := <-ended
		ended <- why
		t.Fatalf("no port: %v", why)
	}
	return fmt.Sprintf("127.0.0.1:%d", answer.Port)
}

// through opens a connection over the SOCKS5 port, as the browser does.
func through(port, host string, to uint16) (net.Conn, error) {
	c, err := net.DialTimeout("tcp", port, 5*time.Second)
	if err != nil {
		return nil, err
	}
	_ = c.SetDeadline(time.Now().Add(25 * time.Second))
	_, _ = c.Write([]byte{5, 1, 0})
	answer := make([]byte, 2)
	if _, err := io.ReadFull(c, answer); err != nil {
		return nil, err
	}
	_, _ = c.Write(binary.BigEndian.AppendUint16(append([]byte{5, 1, 0, 3, byte(len(host))}, host...), to))
	reply := make([]byte, 10)
	if _, err := io.ReadFull(c, reply); err != nil {
		return nil, err
	}
	if reply[1] != 0 {
		c.Close()
		return nil, fmt.Errorf("refused with %d", reply[1])
	}
	return c, nil
}

func get(port, host string, to uint16) ([]byte, error) {
	client := http.Client{Timeout: 25 * time.Second, Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(context.Context, string, string) (net.Conn, error) { return through(port, host, to) }}}
	answer, err := client.Get("http://site.example/")
	if err != nil {
		return nil, err
	}
	defer answer.Body.Close()
	return io.ReadAll(answer.Body)
}

// page is larger than any buffer on the way, so that an end that is cut off shows.
var page = bytes.Repeat([]byte("fnq goes through. "), 60_000)

func target(t *testing.T) uint16 {
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(page) }))
	t.Cleanup(site.Close)
	return uint16(site.Listener.Addr().(*net.TCPAddr).Port)
}

func TestEveryKindOfServer(t *testing.T) {
	user := func(fields ...any) []any {
		all := map[string]any{"name": "me"}
		for i := 0; i < len(fields); i += 2 {
			all[fields[i].(string)] = fields[i+1]
		}
		return []any{all}
	}
	modern := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 16))
	checked := TLS{Kind: "tls", Name: where}
	private, public := realityKeys(t)
	reality := TLS{Kind: "reality", Name: where, PublicKey: public, ShortID: "0123abcd"}
	boxReality := func(t *testing.T) map[string]any {
		host, port := realitySite(t)
		return map[string]any{"enabled": true, "server_name": where, "reality": map[string]any{"enabled": true, "private_key": private, "short_id": []string{"0123abcd"}, "handshake": map[string]any{"server": host, "server_port": port}}}
	}
	for name, one := range map[string]struct {
		other func(t *testing.T) uint16
		mine  Server
		wrong func(s *Server)
	}{
		"vmess": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "vmess", "users": user("uuid", person)})
		},
			Server{Kind: "vmess", User: person, Method: "auto"}, func(s *Server) { s.User = "b831381d-6324-4d53-ad4f-8cda48b30812" }},
		"vmess, ws": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "vmess", "users": user("uuid", person), "transport": map[string]any{"type": "ws", "path": "/way"}})
		}, Server{Kind: "vmess", User: person, Method: "auto", Transport: Transport{Kind: "ws", Path: "/way"}}, func(s *Server) { s.Transport.Path = "/other" }},
		"trojan": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "trojan", "users": user("password", secret), "tls": serverTLS()})
		}, Server{Kind: "trojan", Password: secret, TLS: checked}, func(s *Server) { s.TLS.Name = "other.example" }},
		"trojan, grpc": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "trojan", "users": user("password", secret), "tls": serverTLS(), "transport": map[string]any{"type": "grpc", "service_name": "way"}})
		}, Server{Kind: "trojan", Password: secret, TLS: checked, Transport: Transport{Kind: "grpc", Service: "way"}}, func(s *Server) { s.Password = "other" }},
		"shadowsocks": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "shadowsocks", "method": "chacha20-ietf-poly1305", "password": secret})
		}, Server{Kind: "shadowsocks", Method: "chacha20-ietf-poly1305", Password: secret}, func(s *Server) { s.Password = "other" }},
		"shadowsocks 2022": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "shadowsocks", "method": "2022-blake3-aes-128-gcm", "password": modern})
		}, Server{Kind: "shadowsocks", Method: "2022-blake3-aes-128-gcm", Password: modern}, func(s *Server) { s.Password = base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{8}, 16)) }},
		"hysteria2": {func(t *testing.T) uint16 {
			tls := serverTLS()
			tls["alpn"] = []string{"h3"}
			return boxServer(t, map[string]any{"type": "hysteria2", "users": user("password", secret), "obfs": map[string]any{"type": "salamander", "password": "salt"}, "tls": tls})
		}, Server{Kind: "hysteria2", Password: secret, Obfuscate: "salt", TLS: TLS{Kind: "tls", Name: where, ALPN: []string{"h3"}}}, func(s *Server) { s.Password = "other" }},
		"tuic": {func(t *testing.T) uint16 {
			tls := serverTLS()
			tls["alpn"] = []string{"h3"}
			return boxServer(t, map[string]any{"type": "tuic", "users": user("uuid", person, "password", secret), "tls": tls})
		}, Server{Kind: "tuic", User: person, Password: secret, Method: "bbr", TLS: TLS{Kind: "tls", Name: where, ALPN: []string{"h3"}}}, func(s *Server) { s.Password = "other" }},
		"anytls": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "anytls", "users": user("password", secret), "tls": serverTLS()})
		}, Server{Kind: "anytls", Password: secret, TLS: checked}, func(s *Server) { s.Password = "other" }},
		"socks": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "socks", "users": []any{map[string]any{"username": "me", "password": secret}}})
		}, Server{Kind: "socks", User: "me", Password: secret}, func(s *Server) { s.Password = "other" }},
		"https proxy": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "http", "users": []any{map[string]any{"username": "me", "password": secret}}, "tls": serverTLS()})
		}, Server{Kind: "http", User: "me", Password: secret, TLS: checked}, func(s *Server) { s.Password = "other" }},
		"vless, reality and vision": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "vless", "users": user("uuid", person, "flow", "xtls-rprx-vision"), "tls": boxReality(t)})
		}, Server{Kind: "vless", User: person, Flow: "xtls-rprx-vision", TLS: reality}, func(s *Server) { _, s.TLS.PublicKey = realityKeys(t) }},
		"vless, reality and grpc": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "vless", "users": user("uuid", person), "tls": boxReality(t), "transport": map[string]any{"type": "grpc", "service_name": "way"}})
		}, Server{Kind: "vless", User: person, TLS: reality, Transport: Transport{Kind: "grpc", Service: "way"}}, func(s *Server) { s.TLS.ShortID = "ffff" }},
		"vless, ws": {func(t *testing.T) uint16 {
			return boxServer(t, map[string]any{"type": "vless", "users": user("uuid", person), "transport": map[string]any{"type": "ws", "path": "/way"}})
		}, Server{Kind: "vless", User: person, Transport: Transport{Kind: "ws", Path: "/way"}}, func(s *Server) { s.Transport.Path = "/other" }},
		"vless, reality and xhttp": {func(t *testing.T) uint16 {
			host, port := realitySite(t)
			return rayServer(t, map[string]any{"protocol": "vless", "settings": map[string]any{"clients": []any{map[string]any{"id": person}}, "decryption": "none"}, "streamSettings": map[string]any{
				"network": "xhttp", "xhttpSettings": map[string]any{"path": "/way"}, "security": "reality",
				"realitySettings": map[string]any{"target": fmt.Sprintf("%s:%d", host, port), "serverNames": []string{where}, "privateKey": private, "shortIds": []string{"0123abcd"}}}})
		}, Server{Kind: "vless", User: person, TLS: reality, Transport: Transport{Kind: "xhttp", Path: "/way"}}, func(s *Server) { s.Transport.Path = "/other" }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			site := target(t)
			mine := one.mine
			mine.Host, mine.Port = "127.0.0.1", one.other(t)
			got, err := get(proxy(t, mine), "127.0.0.1", site)
			if err != nil || !bytes.Equal(got, page) {
				t.Fatalf("%d of %d bytes: %v", len(got), len(page), err)
			}
			one.wrong(&mine)
			if got, err := get(proxy(t, mine), "127.0.0.1", site); err == nil && bytes.Equal(got, page) {
				t.Fatal("the page came without the right key")
			}
		})
	}
}

func TestWireGuardAndAmnezia(t *testing.T) {
	disguise := map[string]string{"jc": "4", "jmin": "40", "jmax": "70", "s1": "50", "s2": "100", "h1": "1234567891", "h2": "1234567892", "h3": "1234567893", "h4": "1234567894"}
	for name, amnezia := range map[string]map[string]string{"wireguard": nil, "amnezia": disguise} {
		t.Run(name, func(t *testing.T) {
			mineKey, _ := ecdh.X25519().GenerateKey(rand.Reader)
			otherKey, _ := ecdh.X25519().GenerateKey(rand.Reader)
			tunnel, inside, err := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.9.0.1")}, nil, 1280)
			if err != nil {
				t.Fatal(err)
			}
			other := device.NewDevice(tunnel, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
			t.Cleanup(other.Close)
			port := freePort(t)
			lines := fmt.Sprintf("private_key=%s\nlisten_port=%d\n", hex.EncodeToString(otherKey.Bytes()), port)
			for key, value := range amnezia {
				lines += key + "=" + value + "\n"
			}
			lines += fmt.Sprintf("public_key=%s\nallowed_ip=10.9.0.2/32\n", hex.EncodeToString(mineKey.PublicKey().Bytes()))
			if err := other.IpcSet(lines); err != nil {
				t.Fatal(err)
			}
			if err := other.Up(); err != nil {
				t.Fatal(err)
			}
			listener, err := inside.ListenTCP(&net.TCPAddr{Port: 80})
			if err != nil {
				t.Fatal(err)
			}
			go func() {
				_ = http.Serve(listener, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(page) }))
			}()
			text := base64.StdEncoding.EncodeToString
			s := Server{Kind: "wireguard", Host: "127.0.0.1", Port: port, Guard: &Guard{Address: []netip.Prefix{netip.MustParsePrefix("10.9.0.2/32")}, PrivateKey: text(mineKey.Bytes()), PublicKey: text(otherKey.PublicKey().Bytes()), Amnezia: amnezia}}
			got, err := get(proxy(t, s), "10.9.0.1", 80)
			if err != nil || !bytes.Equal(got, page) {
				t.Fatalf("%d of %d bytes: %v", len(got), len(page), err)
			}
		})
	}
}

type told struct {
	host string
	port uint16
}

func (w *told) Dial(_ context.Context, host string, port uint16) (net.Conn, error) {
	w.host, w.port = host, port
	return nil, errors.New("only asked")
}
func (*told) Close() error { return nil }

// Nothing may be written down about the places that people visit.
func TestNothingIsSaidAboutPlaces(t *testing.T) {
	old, oldErrors := os.Stdout, os.Stderr
	read, write, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout, os.Stderr = write, write
	said := make(chan []byte, 1)
	go func() { all, _ := io.ReadAll(read); said <- all }()
	for _, s := range []Server{{Kind: "vless", User: person}, {Kind: "trojan", Password: secret, TLS: TLS{Kind: "tls"}}, {Kind: "socks"}} {
		// Nobody is there, so each of them has something to complain about.
		s.Host, s.Port = "127.0.0.1", freePort(t)
		if c, err := through(proxy(t, s), "private.example", 443); err == nil {
			_, _ = io.WriteString(c, "hello")
			_, _ = io.ReadAll(c)
			c.Close()
		}
	}
	os.Stdout, os.Stderr = old, oldErrors
	write.Close()
	if all := <-said; bytes.Contains(all, []byte("private.example")) {
		t.Fatalf("%s", all)
	}
}

func TestNamesAreNotLookedUpHere(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	way := &told{}
	go serve(context.Background(), listener, way)
	if _, err := through(listener.Addr().String(), "nowhere.example", 443); err == nil || way.host != "nowhere.example" || way.port != 443 {
		t.Fatalf("%q %d %v", way.host, way.port, err)
	}
}

func TestWhatIsRefused(t *testing.T) {
	for name, line := range map[string]string{
		"a setting of a library":     `{"kind":"vless","host":"a.example","port":1,"user":"x","finalmask":{"udp":[]}}`,
		"a script":                   `{"kind":"vless","host":"a.example","port":1,"transport":{"kind":"ws","script":"os.execute()"}}`,
		"an unknown kind":            `{"kind":"tun","host":"a.example","port":1}`,
		"no port":                    `{"kind":"socks","host":"a.example"}`,
		"a host with a line break":   `{"kind":"socks","host":"a\nb","port":1}`,
		"reality without a key":      `{"kind":"vless","host":"a.example","port":1,"tls":{"kind":"reality"}}`,
		"a transport that is not in": `{"kind":"vless","host":"a.example","port":1,"transport":{"kind":"xdrive"}}`,
		"wireguard without keys":     `{"kind":"wireguard","host":"a.example","port":1}`,
	} {
		if _, err := read([]byte(line)); err == nil {
			t.Errorf("%s is taken", name)
		}
	}
	bad := &Server{Kind: "wireguard", Host: "127.0.0.1", Port: 1, Guard: &Guard{Address: []netip.Prefix{netip.MustParsePrefix("10.0.0.2/32")}, PrivateKey: base64.StdEncoding.EncodeToString(make([]byte, 32)), PublicKey: base64.StdEncoding.EncodeToString(make([]byte, 32)), Amnezia: map[string]string{"jc": "1\npublic_key=00"}}}
	if _, err := guardLines(bad); err == nil {
		t.Error("a line break gets into the settings of AmneziaWG")
	}
}
