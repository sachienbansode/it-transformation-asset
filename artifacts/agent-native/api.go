// NIYTRI Agent (native) — talks to IT Hub with the same signed protocol as the PowerShell agent 1.2+:
// HMAC-SHA256 with key = hex(SHA-256(token)) over "time\nnonce\nMETHOD\n/agent/v1/...\nhex(SHA-256(body))".
package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Client struct {
	Base  string // https://ithub.example.com
	Token string
	HTTP  *http.Client
}

func newClient(base, token string) *Client {
	return &Client{Base: strings.TrimRight(base, "/"), Token: token, HTTP: &http.Client{Timeout: 60 * time.Second, Transport: &http.Transport{Proxy: http.ProxyFromEnvironment}}}
}

func hexSha(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func nonce() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// sign returns the headers for one request (exported for tests)
func sign(token, method, fullURL string, body []byte, now time.Time) map[string]string {
	u, _ := url.Parse(fullURL)
	path := strings.TrimPrefix(u.Path, "/api")
	key := hexSha([]byte(token))
	t := now.UTC().Format("2006-01-02T15:04:05Z")
	n := nonce()
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte(t + "\n" + n + "\n" + strings.ToUpper(method) + "\n" + path + "\n" + hexSha(body)))
	return map[string]string{"Authorization": "Bearer " + token, "X-ITHub-Time": t, "X-ITHub-Nonce": n, "X-ITHub-Signature": hex.EncodeToString(m.Sum(nil))}
}

type HTTPError struct {
	Status int
	Body   string
}

func (e *HTTPError) Error() string { return fmt.Sprintf("HTTP %d: %s", e.Status, e.Body) }

// call sends a JSON request; signed=false only for enrolment (no token yet)
func (c *Client) call(method, path string, in any, out any, signed bool) error {
	var body []byte
	if in != nil {
		var err error
		if body, err = json.Marshal(in); err != nil {
			return err
		}
	}
	full := c.Base + "/api" + path
	req, err := http.NewRequest(method, full, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	req.Header.Set("User-Agent", "NIYTRI-Agent/"+Version)
	if signed {
		for k, v := range sign(c.Token, method, full, body, time.Now()) {
			req.Header.Set(k, v)
		}
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if res.StatusCode >= 300 {
		msg := string(data)
		var e struct{ Error string }
		if json.Unmarshal(data, &e) == nil && e.Error != "" {
			msg = e.Error
		}
		return &HTTPError{Status: res.StatusCode, Body: msg}
	}
	if out != nil && len(data) > 0 {
		return json.Unmarshal(data, out)
	}
	return nil
}

// download fetches a file (signed) into memory, at most max bytes
func (c *Client) download(path string, max int64) ([]byte, error) {
	full := c.Base + "/api" + path
	req, _ := http.NewRequest("GET", full, nil)
	for k, v := range sign(c.Token, "GET", full, nil, time.Now()) {
		req.Header.Set(k, v)
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		return nil, &HTTPError{Status: res.StatusCode, Body: string(b)}
	}
	return io.ReadAll(io.LimitReader(res.Body, max))
}
