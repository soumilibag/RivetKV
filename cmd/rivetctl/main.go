// rivetctl is the HTTP shell for a running RivetKV server.
package main

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"rivetkv/internal/api"
	"strings"
	"time"
)

var client = http.Client{Timeout: 35 * time.Second}
var encoding = base64.RawURLEncoding
var usage = errors.New("PUT key value [ttl] | GET key | DELETE key | SCAN [start [end [limit]]] | STATUS | HEALTH | QUIT")

func main() {
	host := flag.String("url", "http://127.0.0.1:8080", "server URL or comma-separated replicas of the same cluster")
	flag.Parse()
	if flag.NArg() > 0 {
		if err := execute(*host, flag.Args()); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	fmt.Println(usage)
	s := bufio.NewScanner(os.Stdin)
	for {
		fmt.Print("rivetctl> ")
		if !s.Scan() {
			break
		}
		args := strings.Fields(s.Text())
		if len(args) == 0 {
			continue
		}
		if strings.EqualFold(args[0], "quit") {
			return
		}
		if err := execute(*host, args); err != nil {
			fmt.Fprintln(os.Stderr, err)
		}
	}
	if err := s.Err(); err != nil {
		fmt.Fprintln(os.Stderr, err)
	}
}

func execute(host string, args []string) error {
	method := strings.ToUpper(args[0])
	path := "/v1/"
	var value string
	enc := func(k string) string { return encoding.EncodeToString([]byte(k)) }
	scan := method == "SCAN"
	if method == "STATUS" {
		method = "GET"
		path = "/v1/cluster"
	} else if method == "HEALTH" {
		method = "GET"
		path = "/health"
	} else if scan {
		if len(args) > 4 {
			return usage
		}
		q := url.Values{}
		if len(args) > 1 {
			q.Set("start", enc(args[1]))
		}
		if len(args) > 2 {
			q.Set("end", enc(args[2]))
		}
		if len(args) > 3 {
			q.Set("limit", args[3])
		}
		path += "scan?" + q.Encode()
		method = "GET"
	} else {
		if len(args) < 2 {
			return usage
		}
		path += "kv/" + enc(args[1])
		switch method {
		case "PUT":
			if len(args) != 3 && len(args) != 4 {
				return usage
			}
			value = args[2]
			if len(args) == 4 {
				path += "?ttl=" + url.QueryEscape(args[3])
			}
		case "DELETE", "GET":
			if len(args) != 2 {
				return usage
			}
		default:
			return usage
		}
	}
	res, err := send(host, method, path, value)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return fmt.Errorf("%s (request %s)", res.Status, res.Header.Get("X-Request-ID"))
	}
	if scan {
		var items []api.Item
		if err = json.NewDecoder(res.Body).Decode(&items); err != nil {
			return err
		}
		for _, item := range items {
			k, err := encoding.DecodeString(item.Key)
			if err != nil {
				return err
			}
			v, err := encoding.DecodeString(item.Value)
			if err != nil {
				return err
			}
			fmt.Printf("%q\t%q\n", k, v)
		}
	} else if method == "GET" {
		if _, err = io.Copy(os.Stdout, res.Body); err != nil {
			return err
		}
		fmt.Println()
	} else {
		fmt.Println("OK")
	}
	return nil
}

// Supplying several replicas opts into retries. Reuse a single mutation ID
// and reconstruct the body even after a transport error.
func send(host, method, path, value string) (*http.Response, error) {
	hosts := strings.Split(host, ",")
	var seed [16]byte
	rand.Read(seed[:])
	id := encoding.EncodeToString(seed[:])
	for i := 0; ; i++ {
		endpoint := strings.TrimRight(strings.TrimSpace(hosts[i%len(hosts)]), "/")
		req, err := http.NewRequest(method, endpoint+path, strings.NewReader(value))
		if err != nil {
			return nil, err
		}
		if len(hosts) > 1 && (method == "PUT" || method == "DELETE") {
			req.Header.Set("Idempotency-Key", id)
		}
		res, err := client.Do(req)
		if len(hosts) == 1 || i == 3 || err == nil && res.StatusCode != 503 {
			return res, err
		}
		if res != nil {
			res.Body.Close()
		}
		time.Sleep((50 * time.Millisecond) << i)
	}
}
