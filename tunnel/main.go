// fnq-tunnel carries the connections of one mask through one server.
//
// It reads one line of JSON from standard input, the server, and answers with the port of a SOCKS5 proxy on this
// computer. It ends when standard input closes, so it never outlives the browser. It reads no files and starts no
// programs, and it says nothing about where people go.
package main

// The roots that come with the program. macOS would have its own only for a program that may ask other ones.
//go:debug x509usefallbackroots=1

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"time"

	_ "golang.org/x/crypto/x509roots/fallback"
)

// Longer than any server with its keys.
const longest = 64 * 1024

// Way opens connections on the other side of a tunnel. Names are resolved there and never here.
type Way interface {
	Dial(ctx context.Context, host string, port uint16) (net.Conn, error)
	Close() error
}

func open(ctx context.Context, s *Server) (Way, error) {
	switch {
	case s.Kind == "wireguard":
		return openGuard(s)
	case s.Kind == "vless" || s.Transport.Kind == "xhttp":
		return openRay(ctx, s)
	default:
		return openBox(ctx, s)
	}
}

func say(w io.Writer, answer any) {
	line, _ := json.Marshal(answer)
	fmt.Fprintf(w, "%s\n", line)
}

func run(in io.Reader, out io.Writer) error {
	reader := bufio.NewReaderSize(io.LimitReader(in, longest), 4096)
	line, err := reader.ReadBytes('\n')
	if err != nil {
		return fmt.Errorf("no server was given")
	}
	server, err := read(line)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	way, err := open(ctx, server)
	if err != nil {
		return err
	}
	defer way.Close()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	go serve(ctx, listener, way)
	say(out, map[string]int{"port": listener.Addr().(*net.TCPAddr).Port})
	_, _ = io.Copy(io.Discard, in)
	return nil
}

func main() {
	if err := run(os.Stdin, os.Stdout); err != nil {
		say(os.Stdout, map[string]string{"error": err.Error()})
		// The libraries may still be closing something, and nobody waits for that.
		time.Sleep(50 * time.Millisecond)
		os.Exit(1)
	}
	os.Exit(0)
}
