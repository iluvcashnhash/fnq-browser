package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"regexp"
	"slices"
)

// Server is all that fnq knows of one. Settings of the libraries are never taken over from a link or a file: some of
// them read files, run scripts or open further addresses. Only what is named here can get to them.
type Server struct {
	Kind       string    `json:"kind"`
	Host       string    `json:"host"`
	Port       uint16    `json:"port"`
	User       string    `json:"user,omitempty"`
	Password   string    `json:"password,omitempty"`
	Method     string    `json:"method,omitempty"`
	Flow       string    `json:"flow,omitempty"`
	Encryption string    `json:"encryption,omitempty"`
	Obfuscate  string    `json:"obfuscate,omitempty"`
	TLS        TLS       `json:"tls,omitzero"`
	Transport  Transport `json:"transport,omitzero"`
	Guard      *Guard    `json:"guard,omitempty"`
}

type TLS struct {
	Kind        string   `json:"kind,omitempty"` // empty, tls or reality
	Name        string   `json:"name,omitempty"`
	ALPN        []string `json:"alpn,omitempty"`
	Fingerprint string   `json:"fingerprint,omitempty"`
	PublicKey   string   `json:"public_key,omitempty"`
	ShortID     string   `json:"short_id,omitempty"`
	Spider      string   `json:"spider,omitempty"`
	// The server is not checked. Anybody on the way can then read along, and fnq says so.
	Insecure bool `json:"insecure,omitempty"`
}

type Transport struct {
	Kind    string `json:"kind,omitempty"` // empty, ws, grpc, httpupgrade, http or xhttp
	Path    string `json:"path,omitempty"`
	Host    string `json:"host,omitempty"`
	Service string `json:"service,omitempty"`
	Mode    string `json:"mode,omitempty"`
}

// Guard is WireGuard, and AmneziaWG if Amnezia has something in it.
type Guard struct {
	Address      []netip.Prefix    `json:"address"`
	DNS          []netip.Addr      `json:"dns,omitempty"`
	MTU          int               `json:"mtu,omitempty"`
	PrivateKey   string            `json:"private_key"`
	PublicKey    string            `json:"public_key"`
	PresharedKey string            `json:"preshared_key,omitempty"`
	Keepalive    uint16            `json:"keepalive,omitempty"`
	Amnezia      map[string]string `json:"amnezia,omitempty"`
}

var (
	kinds      = []string{"vless", "vmess", "trojan", "shadowsocks", "hysteria2", "tuic", "anytls", "socks", "http", "wireguard"}
	secrets    = []string{"", "tls", "reality"}
	transports = []string{"", "ws", "grpc", "httpupgrade", "http", "xhttp"}
	rays       = []string{"vless", "vmess", "trojan"}
	hosts      = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,253}$`)
	names      = regexp.MustCompile(`^[A-Za-z0-9._-]{0,253}$`)
)

func read(line []byte) (*Server, error) {
	var s Server
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&s); err != nil {
		// Without the text, because it may hold a key.
		return nil, errors.New("the server cannot be read")
	}
	return &s, s.check()
}

func (s *Server) check() error {
	switch {
	case !slices.Contains(kinds, s.Kind):
		return errors.New("unknown kind of server")
	case !hosts.MatchString(s.Host) || s.Port == 0:
		return errors.New("the address of the server is wrong")
	case !slices.Contains(secrets, s.TLS.Kind) || !names.MatchString(s.TLS.Name):
		return errors.New("unknown encryption of the connection")
	case !slices.Contains(transports, s.Transport.Kind):
		return errors.New("unknown transport")
	case s.Transport.Kind != "" && !slices.Contains(rays, s.Kind):
		return fmt.Errorf("%s has no transports", s.Kind)
	case s.TLS.Kind == "reality" && s.TLS.PublicKey == "":
		return errors.New("the key of the server is missing")
	case (s.Kind == "wireguard") != (s.Guard != nil):
		return errors.New("the keys of WireGuard are missing")
	}
	return nil
}

// name is what the certificate of the server has to say.
func (s *Server) name() string {
	if s.TLS.Name != "" {
		return s.TLS.Name
	}
	return s.Host
}
