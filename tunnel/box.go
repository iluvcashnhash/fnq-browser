package main

import (
	"context"
	"net"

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
	"github.com/sagernet/sing-box/protocol/http"
	"github.com/sagernet/sing-box/protocol/hysteria2"
	"github.com/sagernet/sing-box/protocol/shadowsocks"
	"github.com/sagernet/sing-box/protocol/socks"
	"github.com/sagernet/sing-box/protocol/trojan"
	"github.com/sagernet/sing-box/protocol/tuic"
	"github.com/sagernet/sing-box/protocol/vmess"
	"github.com/sagernet/sing/common/json"
	M "github.com/sagernet/sing/common/metadata"
	N "github.com/sagernet/sing/common/network"
)

type boxWay struct{ box *box.Box }

// parts are only those that connect to a server. What listens, reads files or changes the system is not even built in.
func parts(ctx context.Context) context.Context {
	out := outbound.NewRegistry()
	vmess.RegisterOutbound(out)
	trojan.RegisterOutbound(out)
	shadowsocks.RegisterOutbound(out)
	hysteria2.RegisterOutbound(out)
	tuic.RegisterOutbound(out)
	anytls.RegisterOutbound(out)
	socks.RegisterOutbound(out)
	http.RegisterOutbound(out)
	names := dns.NewTransportRegistry()
	local.RegisterTransport(names)
	return box.Context(ctx, inbound.NewRegistry(), out, endpoint.NewRegistry(), names, service.NewRegistry(), certificate.NewRegistry())
}

func boxOutbound(s *Server) map[string]any {
	out := map[string]any{"type": s.Kind, "tag": "way", "server": s.Host, "server_port": s.Port}
	put := func(name, value string) {
		if value != "" {
			out[name] = value
		}
	}
	switch s.Kind {
	case "vmess":
		put("uuid", s.User)
		put("security", s.Method)
	case "tuic":
		put("uuid", s.User)
		put("password", s.Password)
		put("congestion_control", s.Method)
	case "shadowsocks":
		put("method", s.Method)
		put("password", s.Password)
	case "hysteria2":
		put("password", s.Password)
		if s.Obfuscate != "" {
			out["obfs"] = map[string]any{"type": "salamander", "password": s.Obfuscate}
		}
	case "socks", "http":
		put("username", s.User)
		put("password", s.Password)
	default:
		put("password", s.Password)
	}
	if s.TLS.Kind != "" {
		tls := map[string]any{"enabled": true, "server_name": s.name()}
		if s.TLS.Insecure {
			tls["insecure"] = true
		}
		if len(s.TLS.ALPN) > 0 {
			tls["alpn"] = s.TLS.ALPN
		}
		quic := s.Kind == "hysteria2" || s.Kind == "tuic"
		if print := s.TLS.Fingerprint; !quic && (print != "" || s.TLS.Kind == "reality") {
			if print == "" {
				print = "chrome"
			}
			tls["utls"] = map[string]any{"enabled": true, "fingerprint": print}
		}
		if s.TLS.Kind == "reality" {
			tls["reality"] = map[string]any{"enabled": true, "public_key": s.TLS.PublicKey, "short_id": s.TLS.ShortID}
		}
		out["tls"] = tls
	}
	if t := s.Transport; t.Kind != "" {
		way := map[string]any{"type": t.Kind}
		if t.Kind == "grpc" {
			way["service_name"] = t.Service
		} else if t.Path != "" {
			way["path"] = t.Path
		}
		if t.Host != "" && t.Kind != "grpc" {
			if t.Kind == "ws" {
				way["headers"] = map[string]any{"Host": t.Host}
			} else {
				way["host"] = t.Host
			}
		}
		out["transport"] = way
	}
	return out
}

func openBox(ctx context.Context, s *Server) (Way, error) {
	ctx = parts(ctx)
	text, err := json.Marshal(map[string]any{
		"log": map[string]any{"disabled": true},
		// Only the name of the server itself is looked up here.
		"dns":       map[string]any{"servers": []any{map[string]any{"type": "local", "tag": "here"}}},
		"route":     map[string]any{"default_domain_resolver": "here"},
		"outbounds": []any{boxOutbound(s)},
	})
	if err != nil {
		return nil, err
	}
	options, err := json.UnmarshalExtendedContext[option.Options](ctx, text)
	if err != nil {
		return nil, err
	}
	instance, err := box.New(box.Options{Context: ctx, Options: options})
	if err != nil {
		return nil, err
	}
	if err := instance.Start(); err != nil {
		_ = instance.Close()
		return nil, err
	}
	return &boxWay{instance}, nil
}

func (w *boxWay) Dial(ctx context.Context, host string, port uint16) (net.Conn, error) {
	return w.box.Outbound().Default().DialContext(ctx, N.NetworkTCP, M.ParseSocksaddrHostPort(host, port))
}
func (w *boxWay) Close() error { return w.box.Close() }
