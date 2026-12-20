package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"testing"
	"time"
)

func TestSignMatchesServerFormula(t *testing.T) {
	tok := "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90"
	h := sign(tok, "post", "https://ithub.example.com/api/agent/v1/checkin", []byte(`{"x":1}`), time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC))
	if h["X-ITHub-Time"] != "2026-12-20T10:00:00Z" || h["Authorization"] != "Bearer "+tok {
		t.Fatal(h)
	}
	key := hexSha([]byte(tok))
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte("2026-12-20T10:00:00Z\n" + h["X-ITHub-Nonce"] + "\nPOST\n/agent/v1/checkin\n" + hexSha([]byte(`{"x":1}`))))
	if hex.EncodeToString(m.Sum(nil)) != h["X-ITHub-Signature"] {
		t.Fatal("signature mismatch")
	}
}
