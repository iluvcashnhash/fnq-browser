package main

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/netip"
	"time"
)

const patience = 20 * time.Second

// serve speaks as much SOCKS5 as the browser needs: connections by name or address, without a password.
func serve(ctx context.Context, listener net.Listener, way Way) {
	for {
		client, err := listener.Accept()
		if err != nil {
			return
		}
		go func() {
			defer client.Close()
			_ = carry(ctx, client, way)
		}()
	}
}

func carry(ctx context.Context, client net.Conn, way Way) error {
	_ = client.SetDeadline(time.Now().Add(patience))
	host, port, err := greet(client)
	if err != nil {
		return err
	}
	dialing, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	server, err := way.Dial(dialing, host, port)
	if err != nil {
		_, _ = client.Write([]byte{5, 1, 0, 1, 0, 0, 0, 0, 0, 0})
		return err
	}
	defer server.Close()
	if _, err := client.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		return err
	}
	_ = client.SetDeadline(time.Time{})
	done := make(chan struct{}, 2)
	pass := func(to, from net.Conn) {
		_, _ = io.Copy(to, from)
		// One side may have said everything while the other still answers.
		if half, ok := to.(interface{ CloseWrite() error }); ok {
			_ = half.CloseWrite()
		} else {
			_ = to.SetReadDeadline(time.Now().Add(patience))
		}
		done <- struct{}{}
	}
	go pass(server, client)
	go pass(client, server)
	<-done
	select {
	case <-done:
	case <-time.After(5 * time.Minute):
	}
	return nil
}

var errSocks = errors.New("not a request that is understood")

func greet(client net.Conn) (string, uint16, error) {
	head := make([]byte, 2)
	if _, err := io.ReadFull(client, head); err != nil {
		return "", 0, err
	}
	methods := make([]byte, head[1])
	if _, err := io.ReadFull(client, methods); err != nil {
		return "", 0, err
	}
	if head[0] != 5 {
		return "", 0, errSocks
	}
	if _, err := client.Write([]byte{5, 0}); err != nil {
		return "", 0, err
	}
	ask := make([]byte, 4)
	if _, err := io.ReadFull(client, ask); err != nil {
		return "", 0, err
	}
	if ask[0] != 5 || ask[1] != 1 {
		_, _ = client.Write([]byte{5, 7, 0, 1, 0, 0, 0, 0, 0, 0})
		return "", 0, errSocks
	}
	size := map[byte]int{1: 4, 4: 16}[ask[3]]
	if ask[3] == 3 {
		length := make([]byte, 1)
		if _, err := io.ReadFull(client, length); err != nil {
			return "", 0, err
		}
		size = int(length[0])
	}
	if size == 0 {
		return "", 0, errSocks
	}
	rest := make([]byte, size+2)
	if _, err := io.ReadFull(client, rest); err != nil {
		return "", 0, err
	}
	host := string(rest[:size])
	if ask[3] != 3 {
		address, _ := netip.AddrFromSlice(rest[:size])
		host = address.String()
	}
	return host, binary.BigEndian.Uint16(rest[size:]), nil
}
