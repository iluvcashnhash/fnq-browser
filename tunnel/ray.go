package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"

	"github.com/xtls/xray-core/app/dispatcher"
	"github.com/xtls/xray-core/app/log"
	"github.com/xtls/xray-core/app/proxyman"
	_ "github.com/xtls/xray-core/app/proxyman/outbound"
	xnet "github.com/xtls/xray-core/common/net"
	"github.com/xtls/xray-core/common/serial"
	"github.com/xtls/xray-core/core"
	"github.com/xtls/xray-core/infra/conf"
	_ "github.com/xtls/xray-core/proxy/trojan"
	_ "github.com/xtls/xray-core/proxy/vless/outbound"
	_ "github.com/xtls/xray-core/proxy/vmess/outbound"
	_ "github.com/xtls/xray-core/transport/internet/grpc"
	_ "github.com/xtls/xray-core/transport/internet/httpupgrade"
	_ "github.com/xtls/xray-core/transport/internet/reality"
	_ "github.com/xtls/xray-core/transport/internet/splithttp"
	_ "github.com/xtls/xray-core/transport/internet/tcp"
	_ "github.com/xtls/xray-core/transport/internet/tls"
	_ "github.com/xtls/xray-core/transport/internet/websocket"
)

type rayWay struct {
	ray *core.Instance
}

func rayOutbound(s *Server) (map[string]any, error) {
	settings := map[string]any{"address": s.Host, "port": s.Port}
	switch s.Kind {
	case "vless":
		settings["id"] = s.User
		settings["flow"] = s.Flow
		settings["encryption"] = s.Encryption
		if s.Encryption == "" {
			settings["encryption"] = "none"
		}
	case "vmess":
		settings["id"] = s.User
		settings["security"] = s.Method
	case "trojan":
		settings["password"] = s.Password
	}
	stream := map[string]any{"network": "raw"}
	t := s.Transport
	switch t.Kind {
	case "ws", "httpupgrade":
		stream["network"] = t.Kind
		stream[t.Kind+"Settings"] = map[string]any{"path": t.Path, "host": t.Host}
	case "grpc":
		stream["network"] = "grpc"
		stream["grpcSettings"] = map[string]any{"serviceName": t.Service, "authority": t.Host, "multiMode": t.Mode == "multi"}
	case "xhttp":
		way := map[string]any{"path": t.Path, "host": t.Host}
		if t.Mode != "" {
			way["mode"] = t.Mode
		}
		stream["network"], stream["xhttpSettings"] = "xhttp", way
	case "http":
		// It was taken out of Xray, and XHTTP took its place.
		return nil, errors.New("this server uses a transport that VLESS no longer has")
	}
	print := s.TLS.Fingerprint
	if print == "" {
		print = "chrome"
	}
	switch s.TLS.Kind {
	case "tls":
		if s.TLS.Insecure {
			return nil, errors.New("this server cannot be checked, and VLESS does not allow that")
		}
		tls := map[string]any{"serverName": s.name(), "fingerprint": print}
		if len(s.TLS.ALPN) > 0 {
			tls["alpn"] = s.TLS.ALPN
		}
		stream["security"], stream["tlsSettings"] = "tls", tls
	case "reality":
		stream["security"] = "reality"
		stream["realitySettings"] = map[string]any{"serverName": s.name(), "fingerprint": print, "publicKey": s.TLS.PublicKey, "shortId": s.TLS.ShortID, "spiderX": s.TLS.Spider}
	}
	return map[string]any{"protocol": s.Kind, "tag": "way", "settings": settings, "streamSettings": stream}, nil
}

func openRay(_ context.Context, s *Server) (Way, error) {
	out, err := rayOutbound(s)
	if err != nil {
		return nil, err
	}
	text, err := json.Marshal(out)
	if err != nil {
		return nil, err
	}
	var detour conf.OutboundDetourConfig
	if err := json.Unmarshal(text, &detour); err != nil {
		return nil, err
	}
	built, err := detour.Build()
	if err != nil {
		return nil, err
	}
	ray, err := core.New(&core.Config{
		App: []*serial.TypedMessage{
			// Without this it writes down where people go.
			serial.ToTypedMessage(&log.Config{ErrorLogType: log.LogType_None, AccessLogType: log.LogType_None}),
			serial.ToTypedMessage(&dispatcher.Config{}), serial.ToTypedMessage(&proxyman.OutboundConfig{}),
		},
		Outbound: []*core.OutboundHandlerConfig{built},
	})
	if err != nil {
		return nil, err
	}
	if err := ray.Start(); err != nil {
		_ = ray.Close()
		return nil, err
	}
	return &rayWay{ray}, nil
}

func (w *rayWay) Dial(_ context.Context, host string, port uint16) (net.Conn, error) {
	// The context belongs to the connection here, not only to its beginning, so that of the call must not end it.
	return core.Dial(context.Background(), w.ray, xnet.TCPDestination(xnet.ParseAddress(host), xnet.Port(port)))
}
func (w *rayWay) Close() error { return w.ray.Close() }
