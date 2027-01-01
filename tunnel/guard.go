package main

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"regexp"
	"slices"
	"strings"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun/netstack"
)

type guardWay struct {
	device *device.Device
	net    *netstack.Net
}

var (
	// What AmneziaWG has beyond WireGuard. Each goes into a line of its own, so none may hold a line break.
	disguises = []string{"jc", "jmin", "jmax", "s1", "s2", "s3", "s4", "h1", "h2", "h3", "h4", "i1", "i2", "i3", "i4", "i5"}
	oneLine   = regexp.MustCompile(`^[\x20-\x7e]+$`)
)

func key(text string) (string, error) {
	bytes, err := base64.StdEncoding.DecodeString(text)
	if err != nil || len(bytes) != 32 {
		return "", errors.New("a key is wrong")
	}
	return hex.EncodeToString(bytes), nil
}

func guardLines(s *Server) (string, error) {
	g := s.Guard
	var lines strings.Builder
	private, err := key(g.PrivateKey)
	if err != nil {
		return "", err
	}
	fmt.Fprintf(&lines, "private_key=%s\n", private)
	for _, name := range disguises {
		if value, ok := g.Amnezia[name]; ok {
			if len(value) > 8192 || !oneLine.MatchString(value) {
				return "", errors.New("a setting of AmneziaWG is wrong")
			}
			fmt.Fprintf(&lines, "%s=%s\n", name, value)
		}
	}
	for name := range g.Amnezia {
		if !slices.Contains(disguises, name) {
			return "", errors.New("an unknown setting of AmneziaWG")
		}
	}
	public, err := key(g.PublicKey)
	if err != nil {
		return "", err
	}
	// Only the name of the server itself is looked up here.
	found, err := net.ResolveUDPAddr("udp", net.JoinHostPort(s.Host, fmt.Sprint(s.Port)))
	if err != nil {
		return "", errors.New("the server was not found")
	}
	fmt.Fprintf(&lines, "public_key=%s\nendpoint=%s\n", public, found)
	if g.PresharedKey != "" {
		shared, err := key(g.PresharedKey)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&lines, "preshared_key=%s\n", shared)
	}
	// Everything goes through the tunnel, whatever the file says: there is no other way out for a mask.
	fmt.Fprintf(&lines, "persistent_keepalive_interval=%d\nallowed_ip=0.0.0.0/0\nallowed_ip=::/0\n", g.Keepalive)
	return lines.String(), nil
}

func openGuard(s *Server) (Way, error) {
	g := s.Guard
	lines, err := guardLines(s)
	if err != nil {
		return nil, err
	}
	addresses := make([]netip.Addr, 0, len(g.Address))
	for _, prefix := range g.Address {
		addresses = append(addresses, prefix.Addr())
	}
	if len(addresses) == 0 {
		return nil, errors.New("the address inside the tunnel is missing")
	}
	// Names are asked through the tunnel, at a server that answers there.
	names := g.DNS
	if len(names) == 0 {
		names = []netip.Addr{netip.AddrFrom4([4]byte{1, 1, 1, 1})}
	}
	size := g.MTU
	if size < 576 || size > 1500 {
		size = 1280
	}
	tunnel, inside, err := netstack.CreateNetTUN(addresses, names, size)
	if err != nil {
		return nil, err
	}
	guard := device.NewDevice(tunnel, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	if err := guard.IpcSet(lines); err != nil {
		guard.Close()
		return nil, errors.New("WireGuard does not take these settings")
	}
	if err := guard.Up(); err != nil {
		guard.Close()
		return nil, err
	}
	return &guardWay{guard, inside}, nil
}

func (w *guardWay) Dial(ctx context.Context, host string, port uint16) (net.Conn, error) {
	return w.net.DialContext(ctx, "tcp", net.JoinHostPort(host, fmt.Sprint(port)))
}
func (w *guardWay) Close() error {
	w.device.Close()
	return nil
}
